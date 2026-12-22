import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DrizzleQueryError } from "drizzle-orm/errors";
import type { createDb, Db, OfertaLimpieza } from "@job-radar/db";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { crearAvisador } from "../src/bot/avisar-error.js";
import { iniciarCandidaturas } from "../src/applications/iniciar.js";
import type { OfertaNormalizada } from "../src/connectors/types.js";
import { sanearDetalle } from "../src/incidencias/paquete.js";
import { limpiarPorReglas, limpiezaCli, type RepositorioLimpieza } from "../src/limpieza-ofertas.js";
import { cargarLimitesCandidaturas } from "../src/mail/limites.js";
import { iniciarServicioCorreo } from "../src/mail/servicio.js";
import { parsearIdsReextraccion, reextraerADemanda } from "../src/reextraccion-cli.js";
import { reextraerLote } from "../src/reextraccion.js";
import { prepararPuntuacion } from "../src/preparar-puntuacion.js";
import { PerfilInvalidoError, cargarPerfil, type Perfil } from "../src/scoring/perfil.js";
import { puntuarOferta, TopeDiario, type ConfigClaude } from "../src/scoring/claude.js";
import { iniciarPlanificador } from "../src/scheduler.js";
import { secretoGenerado } from "./helpers/secretos-generados.js";

// Errores impresos o persistidos fuera del arranque (regla 8): ni secretos del entorno ni texto
// SQL. Los secretos y los textos de oferta se generan en cada ejecucion; ningun literal.

vi.mock("@job-radar/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@job-radar/db")>();
  return {
    ...actual,
    createDb: vi.fn(actual.createDb),
    crearRepositorioPasada: vi.fn(actual.crearRepositorioPasada),
    listarOfertasNuevasParaLimpieza: vi.fn(actual.listarOfertasNuevasParaLimpieza),
  };
});

vi.mock("../src/reextraccion.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/reextraccion.js")>();
  return { ...actual, reextraerLote: vi.fn(actual.reextraerLote) };
});

vi.mock("../src/preparar-puntuacion.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/preparar-puntuacion.js")>();
  return { ...actual, prepararPuntuacion: vi.fn(actual.prepararPuntuacion) };
});

vi.mock("../src/mail/servicio.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/mail/servicio.js")>();
  return { ...actual, iniciarServicioCorreo: vi.fn(actual.iniciarServicioCorreo) };
});

const SQL = "insert into ofertas (titulo, descripcion) values ($1, $2)";
const RUTA_PERFIL_REAL = fileURLToPath(new URL("../../../config/perfil.yaml", import.meta.url));
const CHAT_ID = "123456789";
const WEB = "https://web.invalid";
const VENTANA_MS = 6 * 3600_000;

let dirTemporal = "";

beforeAll(() => {
  dirTemporal = mkdtempSync(join(tmpdir(), "saneado-restantes-"));
});

afterAll(() => {
  rmSync(dirTemporal, { recursive: true, force: true });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  process.exitCode = undefined;
});

// Error con la forma de drizzle: el mensaje lleva la consulta y sus parametros.
function errorDeConsulta(texto: string): DrizzleQueryError {
  const causa = Object.assign(new Error(`duplicate key: ${texto}`), { code: "23505" });
  return new DrizzleQueryError(SQL, [texto, "https://portal.invalid/oferta/1"], causa);
}

function textoOferta(): string {
  return `Oferta ${randomUUID()} - Ingeniero de datos`;
}

function expectSinConsulta(salida: string, texto: string): void {
  expect(salida).not.toContain("Failed query");
  expect(salida).not.toContain(SQL);
  expect(salida).not.toContain(texto);
}

// URL de PostgreSQL con contrasena generada: cada ejecucion usa una distinta.
function urlDeBaseDePrueba(contrasena: string): string {
  return `postgres://job_radar:${contrasena}@db.invalid:5432/job_radar_prueba`;
}

// Conexion falsa: createDb devuelve esto sin abrir ningun socket.
function dbFalsa(): ReturnType<typeof createDb> {
  return {
    db: {} as Db,
    pool: { end: vi.fn(async () => undefined) },
  } as unknown as ReturnType<typeof createDb>;
}

function loggerFalso() {
  return {
    info: vi.fn<(mensaje: string) => void>(),
    warn: vi.fn<(mensaje: string) => void>(),
    error: vi.fn<(mensaje: string) => void>(),
  };
}

function textos(espia: { mock: { calls: unknown[][] } }): string {
  return espia.mock.calls.map((llamada) => String(llamada[0])).join("\n");
}

function capturarError(funcion: () => unknown): unknown {
  try {
    funcion();
  } catch (error) {
    return error;
  }
  throw new Error("la funcion no lanzo");
}

describe("parsearIdsReextraccion: el argumento no valido no se repite en el error", () => {
  it("el mensaje de un id no valido empieza por [ERROR] y no duplica la marca", () => {
    const error = capturarError(() => parsearIdsReextraccion(["abc"]));

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toMatch(/^\[ERROR\] /);
    expect((error as Error).message).not.toContain("[ERROR] [ERROR]");
  });

  it("un argumento que es un secreto corto (<40 caracteres) no aparece en el error", () => {
    const secreto = secretoGenerado(20);
    expect(secreto.length).toBeLessThan(40);

    const error = capturarError(() => parsearIdsReextraccion([secreto]));

    expect((error as Error).message).not.toContain(secreto);
  });
});

describe("reextraerADemanda: salida sin secretos ni consulta", () => {
  function errorSpy() {
    return vi.spyOn(console, "error").mockImplementation(() => undefined);
  }

  it("un argumento que es un secreto corto no se imprime al rechazar el id", async () => {
    const secreto = secretoGenerado(20);
    const error = errorSpy();

    await reextraerADemanda([secreto], { DATABASE_URL: urlDeBaseDePrueba(secretoGenerado()) });

    expect(error).toHaveBeenCalledTimes(1);
    const salida = textos(error);
    expect(salida).toMatch(/^\[ERROR\] /);
    expect(salida).not.toContain("[ERROR] [ERROR]");
    expect(salida).not.toContain(secreto);
    expect(process.exitCode).toBe(1);
  });

  it("el aviso de oferta sin reextraer muestra el detalle saneado", async () => {
    const secreto = secretoGenerado();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.mocked(prepararPuntuacion).mockResolvedValueOnce({} as never);
    vi.mocked(reextraerLote).mockResolvedValueOnce([
      {
        estado: "sin_reextraer",
        ofertaId: 3,
        razon: "error_api",
        detalle: `respuesta rechazada con ${secreto}`,
      },
    ]);

    await reextraerADemanda(["3"], {
      DATABASE_URL: urlDeBaseDePrueba(secretoGenerado()),
      TELEGRAM_BOT_TOKEN: secreto,
    });

    const salida = textos(warn);
    expect(salida).toContain("[WARNING] Oferta 3: sin reextraer (error_api): ");
    expect(salida).not.toContain(secreto);
  });

  it("un error con un secreto del entorno en el catch final no lo imprime", async () => {
    const secreto = secretoGenerado();
    const error = errorSpy();
    vi.mocked(prepararPuntuacion).mockResolvedValueOnce({} as never);
    vi.mocked(reextraerLote).mockRejectedValueOnce(new Error(`fallo con ${secreto}`));

    await reextraerADemanda(["3"], {
      DATABASE_URL: urlDeBaseDePrueba(secretoGenerado()),
      TELEGRAM_BOT_TOKEN: secreto,
    });

    expect(textos(error)).toContain("[ERROR] Fallo en la reextraccion");
    expect(textos(error)).not.toContain(secreto);
  });

  it("un error de base de datos en el catch final no imprime la consulta ni sus parametros", async () => {
    const texto = textoOferta();
    const error = errorSpy();
    vi.mocked(prepararPuntuacion).mockResolvedValueOnce({} as never);
    vi.mocked(reextraerLote).mockRejectedValueOnce(errorDeConsulta(texto));

    await reextraerADemanda(["3"], { DATABASE_URL: urlDeBaseDePrueba(secretoGenerado()) });

    expect(textos(error)).toContain("[ERROR] Fallo en la reextraccion");
    expectSinConsulta(textos(error), texto);
  });
});

describe("pasadaADemanda: errores del catch sin secretos del entorno ni consulta", () => {
  // Importacion dinamica: pasada-cli solo se carga al invocarlo.
  async function ejecutarPasada(env: NodeJS.ProcessEnv): Promise<void> {
    const { pasadaADemanda } = await import("../src/pasada-cli.js");
    await pasadaADemanda(env);
  }

  it("un error con un secreto del entorno (no solo el token del bot) no lo imprime", async () => {
    const secreto = secretoGenerado();
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { createDb, crearRepositorioPasada: crear } = await import("@job-radar/db");
    vi.mocked(createDb).mockReturnValueOnce(dbFalsa());
    vi.mocked(prepararPuntuacion).mockResolvedValueOnce(null);
    vi.mocked(crear).mockImplementationOnce(() => {
      throw new Error(`fallo al preparar con ${secreto}`);
    });

    await ejecutarPasada({
      DATABASE_URL: urlDeBaseDePrueba(secretoGenerado()),
      JOB_RADAR_CORREO_CONTRASENA: secreto,
    });

    expect(textos(error)).toContain("[ERROR] Fallo en la pasada a demanda");
    expect(textos(error)).not.toContain(secreto);
  });

  it("un error de base de datos no imprime la consulta ni sus parametros", async () => {
    const texto = textoOferta();
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { createDb, crearRepositorioPasada: crear } = await import("@job-radar/db");
    vi.mocked(createDb).mockReturnValueOnce(dbFalsa());
    vi.mocked(prepararPuntuacion).mockResolvedValueOnce(null);
    vi.mocked(crear).mockImplementationOnce(() => {
      throw errorDeConsulta(texto);
    });

    await ejecutarPasada({ DATABASE_URL: urlDeBaseDePrueba(secretoGenerado()) });

    expect(textos(error)).toContain("[ERROR] Fallo en la pasada a demanda");
    expectSinConsulta(textos(error), texto);
  });
});

describe("iniciarPlanificador: onError por defecto", () => {
  // Reloj y temporizador manuales: disparar() lanza la pasada como si llegara la hora.
  function planificadorManual(ejecutar: () => Promise<void>) {
    let instante = new Date("2026-12-22T06:00:00Z");
    let disparo: (() => void) | undefined;
    const planificador = iniciarPlanificador({
      horas: ["08:00"],
      zona: "Europe/Madrid",
      ahora: () => new Date(instante),
      temporizador: {
        set: (fn: () => void) => {
          disparo = fn;
          return 1;
        },
        clear: () => undefined,
      },
      ejecutar,
    });
    return {
      planificador,
      disparar: () => {
        instante = new Date("2026-12-22T07:00:01Z");
        disparo?.();
      },
    };
  }

  it("un error de la pasada con un secreto del entorno no se imprime", async () => {
    const secreto = secretoGenerado();
    vi.stubEnv("JOB_RADAR_CORREO_CONTRASENA", secreto);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { planificador, disparar } = planificadorManual(async () => {
      throw new Error(`fallo con ${secreto}`);
    });

    disparar();
    await vi.waitFor(() => expect(error).toHaveBeenCalled());
    planificador.detener();

    expect(textos(error)).toContain("[ERROR] Fallo en la pasada programada");
    expect(textos(error)).not.toContain(secreto);
  });

  it("un error de base de datos de la pasada no imprime la consulta", async () => {
    const texto = textoOferta();
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { planificador, disparar } = planificadorManual(async () => {
      throw errorDeConsulta(texto);
    });

    disparar();
    await vi.waitFor(() => expect(error).toHaveBeenCalled());
    planificador.detener();

    expectSinConsulta(textos(error), texto);
  });
});

describe("limpieza de ofertas: aviso sin rechazar y error final", () => {
  // Oferta que las reglas del perfil rechazan por ubicacion.
  function ofertaFueraDeZona(id: number): OfertaLimpieza {
    return {
      id,
      empresaId: 1,
      ats: "greenhouse",
      atsSlug: "acme-ejemplo",
      idExterno: `ext-${id}`,
      titulo: "Platform Engineer",
      texto: "Equipo de plataforma.",
      ubicacion: "New York, NY",
      sueldo: null,
      url: `https://boards.greenhouse.io/acme-ejemplo/jobs/${id}`,
      estadoExtraccion: null,
      experienciaAnosMin: null,
      nivelPuesto: null,
    };
  }

  it("el aviso sin rechazar usa la descripcion comun del error y no imprime la consulta", async () => {
    const texto = textoOferta();
    const log = loggerFalso();
    const perfil: Perfil = cargarPerfil(RUTA_PERFIL_REAL);
    const repositorio: RepositorioLimpieza = {
      listarNuevas: async () => [ofertaFueraDeZona(2)],
      rechazar: async () => {
        throw errorDeConsulta(texto);
      },
    };

    const informe = await limpiarPorReglas({ repositorio, perfil, aplicar: true, log });

    expect(informe.rechazadas).toBe(0);
    expect(log.warn).toHaveBeenCalledWith("[WARNING] Oferta 2 sin rechazar: DrizzleQueryError 23505");
    expectSinConsulta(textos(log.warn), texto);
  });

  it("el fallo final de limpiezaCli no imprime la consulta ni sus parametros", async () => {
    const texto = textoOferta();
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { createDb, listarOfertasNuevasParaLimpieza } = await import("@job-radar/db");
    vi.mocked(createDb).mockReturnValueOnce(dbFalsa());
    vi.mocked(listarOfertasNuevasParaLimpieza).mockRejectedValueOnce(errorDeConsulta(texto));

    await limpiezaCli(
      {
        DATABASE_URL: urlDeBaseDePrueba(secretoGenerado()),
        JOB_RADAR_PERFIL: RUTA_PERFIL_REAL,
      },
      [],
    );

    expect(error).toHaveBeenCalledWith(
      "[ERROR] Fallo en la limpieza de ofertas: DrizzleQueryError 23505",
    );
    expectSinConsulta(textos(error), texto);
    expect(process.exitCode).toBe(1);
  });
});

describe("crearAvisador: fallo al enviar el aviso con consulta de base de datos", () => {
  it("el log del fallo de envio no imprime la consulta ni sus parametros", async () => {
    const texto = textoOferta();
    const cliente = {
      enviarMensaje: vi.fn(async () => {
        throw errorDeConsulta(texto);
      }),
    };
    const log = { error: vi.fn<(mensaje: string) => void>() };
    const avisador = crearAvisador({
      cliente,
      chatId: CHAT_ID,
      webBaseUrl: WEB,
      secretos: [],
      ventanaMs: VENTANA_MS,
      log,
    });

    await avisador.fallo("bot", "detalle");

    expect(log.error).toHaveBeenCalledTimes(1);
    expect(textos(log.error)).toBe("[ERROR] No se pudo enviar el aviso (bot): DrizzleQueryError 23505");
    expectSinConsulta(textos(log.error), texto);
  });
});

describe("cargarLimitesCandidaturas: YAML no valido con un secreto en la linea rota", () => {
  it("el PerfilInvalidoError no contiene el secreto del entorno", () => {
    const secreto = secretoGenerado();
    vi.stubEnv("JOB_RADAR_CORREO_CONTRASENA", secreto);
    const ruta = join(dirTemporal, `${randomUUID()}.yaml`);
    writeFileSync(
      ruta,
      `candidaturas:\n  max_envios_dia: 3\n clave: ${secreto}\n   pausa_minima_minutos: 10\n`,
      "utf8",
    );

    const error = capturarError(() => cargarLimitesCandidaturas(ruta));

    expect(error).toBeInstanceOf(PerfilInvalidoError);
    expect((error as Error).message).toContain("YAML no valido");
    expect((error as Error).message).not.toContain(secreto);
  });
});

describe("iniciarCandidaturas: error de arranque con un secreto JOB_RADAR_", () => {
  it("el mensaje [ERROR] de desactivacion no imprime el secreto del correo", async () => {
    const secreto = secretoGenerado();
    const ruta = join(dirTemporal, `${randomUUID()}.txt`);
    writeFileSync(ruta, "Texto de CV de prueba.", "utf8");
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.mocked(iniciarServicioCorreo).mockRejectedValueOnce(
      new Error(`[ERROR] autenticacion rechazada con ${secreto}`),
    );

    const resultado = await iniciarCandidaturas({
      env: {
        JOB_RADAR_SMTP_HOST: "smtp.invalid",
        JOB_RADAR_CV_TEXTO_PATH: ruta,
        JOB_RADAR_PERFIL: RUTA_PERFIL_REAL,
        JOB_RADAR_CORREO_CONTRASENA: secreto,
      },
      db: {} as Db,
      cliente: { enviarMensaje: vi.fn(async () => undefined) } as never,
      chatId: CHAT_ID,
      puntuacion: {} as never,
    });

    expect(resultado).toBeNull();
    expect(textos(error)).toContain("[ERROR] Envio de candidaturas desactivado");
    expect(textos(error)).not.toContain(secreto);
  });
});

describe("puntuarOferta: detalle saneado antes de recortarlo a 300 caracteres", () => {
  const LONGITUD_SECRETO_RECORTE = 8;

  // Ejecutable falso que imprime el texto recibido por stderr o como error de la API.
  function ejecutableFalso(modo: "stderr" | "error_api", texto: string): string {
    const ruta = join(dirTemporal, `${randomUUID()}.mjs`);
    const salida =
      modo === "stderr"
        ? `process.stderr.write(${JSON.stringify(texto)});\nprocess.exitCode = 1;`
        : `process.stdout.write(JSON.stringify({ type: "result", is_error: true, result: ${JSON.stringify(texto)} }) + "\\n");`;
    writeFileSync(
      ruta,
      `#!/usr/bin/env node\nfor await (const _ of process.stdin) {}\n${salida}\n`,
      "utf8",
    );
    chmodSync(ruta, 0o755);
    return ruta;
  }

  function configFalsa(ejecutable: string): ConfigClaude {
    return { ejecutable, modelo: "sonnet", maxLlamadasDia: 30, timeoutMs: 5000, maxTurnos: 3 };
  }

  function ofertaNeutra(): OfertaNormalizada {
    return {
      ats: "greenhouse",
      slug: "acme-ejemplo",
      idExterno: randomUUID(),
      titulo: "Platform Engineer",
      texto: "Equipo de plataforma. Pipelines de CI/CD.",
      ubicacion: "Remote - Spain",
      url: "https://boards.greenhouse.io/acme-ejemplo/jobs/0002",
    };
  }

  async function puntuar(ejecutable: string, entorno: NodeJS.ProcessEnv) {
    const perfil = cargarPerfil(RUTA_PERFIL_REAL);
    return puntuarOferta(ofertaNeutra(), perfil, {
      config: configFalsa(ejecutable),
      tope: new TopeDiario(30),
      entorno,
    });
  }

  function detalleDe(resultado: Awaited<ReturnType<typeof puntuar>>): string {
    expect(resultado).toMatchObject({ estado: "sin_puntuar" });
    return resultado.estado === "sin_puntuar" ? resultado.detalle : "";
  }

  it.each(["stderr", "error_api"] as const)(
    "un secreto del entorno del hijo no aparece en el detalle (%s)",
    async (modo) => {
      const secreto = secretoGenerado();
      const texto = `error de la API con ${secreto} al procesar`;
      const ejecutable = ejecutableFalso(modo, texto);

      const detalle = detalleDe(
        await puntuar(ejecutable, {
          PATH: process.env.PATH,
          JOB_RADAR_CORREO_CONTRASENA: secreto,
        }),
      );

      expect(detalle).not.toContain(secreto);
    },
  );

  it.each(["stderr", "error_api"] as const)(
    "un secreto de process.env no aparece en el detalle (%s)",
    async (modo) => {
      const secreto = secretoGenerado();
      vi.stubEnv("INCIDENCIAS_API_TOKEN", secreto);
      const ejecutable = ejecutableFalso(modo, `motivo ${secreto}`);

      const detalle = detalleDe(await puntuar(ejecutable, { PATH: process.env.PATH }));

      expect(detalle).not.toContain(secreto);
    },
  );

  it.each(["stderr", "error_api"] as const)(
    "un secreto que cruza el limite de 300 caracteres no deja fragmento (%s)",
    async (modo) => {
      // El secreto empieza hacia el caracter 285 del detalle y el corte lo parte.
      const secreto = secretoGenerado();
      const prefijo = modo === "stderr" ? "x".repeat(265) : "x".repeat(285);
      const ejecutable = ejecutableFalso(modo, `${prefijo}${secreto}`);

      const detalle = detalleDe(
        await puntuar(ejecutable, {
          PATH: process.env.PATH,
          JOB_RADAR_CORREO_CONTRASENA: secreto,
        }),
      );

      expect(detalle.length).toBeLessThanOrEqual(300);
      expect(detalle).not.toContain(secreto.slice(0, LONGITUD_SECRETO_RECORTE));
      expect(detalle).not.toContain(secreto);
    },
  );
});

describe("sanearDetalle", () => {
  it("un texto con una consulta fallida se reduce a Error", () => {
    const texto = textoOferta();

    expect(
      sanearDetalle(`Failed query: ${SQL}\nparams: ${texto}, https://portal.invalid/oferta/1`, []),
    ).toBe("Error");
  });

  it("un texto con un secreto recibido lo oculta", () => {
    const secreto = secretoGenerado();

    const saneado = sanearDetalle(`respuesta rechazada con ${secreto}`, [secreto]);

    expect(saneado).not.toContain(secreto);
  });
});
