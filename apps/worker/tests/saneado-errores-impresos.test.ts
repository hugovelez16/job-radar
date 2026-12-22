import { randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { DrizzleQueryError } from "drizzle-orm/errors";
import { contarLlamadasExtraccionDesde, type Db } from "@job-radar/db";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ConfigBot } from "../src/bot/config.js";
import type { ClienteTelegram } from "../src/bot/telegram.js";
import type { OfertaResumen } from "../src/bot/resumen.js";
import { descubrirEmpresas, type RepositorioDescubrimiento } from "../src/discovery/descubrir.js";
import type { ResultadoBusqueda } from "../src/discovery/himalayas.js";
import { prepararPuntuacion } from "../src/preparar-puntuacion.js";
import { enviarResumenDiario } from "../src/resumen-diario.js";
import { sembrarEmpresas, type RepositorioSemillas, type SemillaPerfil } from "../src/semillas.js";
import { secretoGenerado } from "./helpers/secretos-generados.js";

// Errores impresos en el arranque y en las pasadas: ni la consulta, ni sus parametros, ni secretos
// llegan a los logs (regla 8). Los textos de oferta y los secretos se generan en cada ejecucion.

vi.mock("@job-radar/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@job-radar/db")>()),
  contarLlamadasExtraccionDesde: vi.fn(async () => 0),
  contarLlamadasAsistenteDesde: vi.fn(async () => 0),
  contarRecalculosDesde: vi.fn(async () => 0),
  resumirConsumoDesde: vi.fn(async () => ({ tokensTotales: 0 })),
  registrarConsumo: vi.fn(async () => undefined),
}));

const SQL = "insert into ofertas (titulo, descripcion) values ($1, $2)";
const PERFIL = fileURLToPath(new URL("../../../config/perfil.yaml", import.meta.url));
const db = {} as Db;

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

function loggerFalso() {
  return {
    info: vi.fn<(mensaje: string) => void>(),
    warn: vi.fn<(mensaje: string) => void>(),
    error: vi.fn<(mensaje: string) => void>(),
  };
}

function salidaDe(log: ReturnType<typeof loggerFalso>): string {
  return [...log.info.mock.calls, ...log.warn.mock.calls, ...log.error.mock.calls]
    .map((llamada) => String(llamada[0]))
    .join("\n");
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("sembrarEmpresas: errores impresos sin consulta ni secretos", () => {
  const CON_CONECTOR = new Set(["lever", "greenhouse", "ashby"]);

  function semilla(nombre: string, extra: Partial<SemillaPerfil> = {}): SemillaPerfil {
    return { nombre, ats: null, atsSlug: null, urlEmpleo: null, ...extra };
  }

  function repositorioFalso(parcial: Partial<RepositorioSemillas>): RepositorioSemillas {
    return {
      listarNombresEmpresas: async () => [],
      listarEmpresasSinAts: async () => [],
      completarAts: async () => true,
      insertarEmpresa: async () => true,
      ...parcial,
    };
  }

  it("un fallo al completar el ATS con error de base de datos no imprime la consulta", async () => {
    const texto = textoOferta();
    const log = loggerFalso();

    const resumen = await sembrarEmpresas({
      semillas: [semilla("Falla", { ats: "lever", atsSlug: "falla" })],
      repositorio: repositorioFalso({
        listarNombresEmpresas: async () => ["Falla"],
        listarEmpresasSinAts: async () => [{ id: 1, nombre: "Falla", estado: "candidata" }],
        completarAts: async () => {
          throw errorDeConsulta(texto);
        },
      }),
      atsConConector: CON_CONECTOR,
      sondear: async () => null,
      log,
    });

    expect(resumen.errores).toBe(1);
    expectSinConsulta(salidaDe(log), texto);
  });

  it("un fallo al insertar con error de base de datos no imprime la consulta", async () => {
    const texto = textoOferta();
    const log = loggerFalso();

    const resumen = await sembrarEmpresas({
      semillas: [semilla("Beta", { ats: "lever", atsSlug: "beta" })],
      repositorio: repositorioFalso({
        insertarEmpresa: async () => {
          throw errorDeConsulta(texto);
        },
      }),
      atsConConector: CON_CONECTOR,
      sondear: async () => null,
      log,
    });

    expect(resumen.errores).toBe(1);
    expectSinConsulta(salidaDe(log), texto);
  });

  it("un error de sondeo que cita un secreto recibido no lo imprime", async () => {
    const secreto = secretoGenerado();
    const log = loggerFalso();

    await sembrarEmpresas({
      semillas: [semilla("Acme")],
      repositorio: repositorioFalso({}),
      atsConConector: CON_CONECTOR,
      sondear: async () => {
        throw new Error(`respuesta rechazada con ${secreto}`);
      },
      log,
      secretos: [secreto],
    });

    expect(log.error).toHaveBeenCalledTimes(1);
    expect(salidaDe(log)).not.toContain(secreto);
  });
});

describe("descubrirEmpresas: errores impresos sin consulta ni secretos", () => {
  const RESULTADO: ResultadoBusqueda = {
    empresas: [{ nombre: "Acme", slugFuente: "acme", urlFuente: "https://fuente.invalid/acme" }],
    errores: [],
  };

  it("un fallo al insertar la candidata con error de base de datos no imprime la consulta", async () => {
    const texto = textoOferta();
    const logger = loggerFalso();
    const repositorio: RepositorioDescubrimiento = {
      listarNombresEmpresas: async () => [],
      insertarCandidata: async () => {
        throw errorDeConsulta(texto);
      },
    };

    const resumen = await descubrirEmpresas({
      terminos: ["ingenieria"],
      buscar: async () => RESULTADO,
      sondear: async () => null,
      repositorio,
      logger,
    });

    expect(resumen.errores).toBe(1);
    expect(logger.error).toHaveBeenCalledTimes(1);
    expectSinConsulta(salidaDe(logger), texto);
  });

  it("un error de sondeo que cita un secreto recibido no lo imprime", async () => {
    const secreto = secretoGenerado();
    const logger = loggerFalso();

    await descubrirEmpresas({
      terminos: ["ingenieria"],
      buscar: async () => RESULTADO,
      sondear: async () => {
        throw new Error(`fallo con ${secreto}`);
      },
      repositorio: { listarNombresEmpresas: async () => [], insertarCandidata: async () => true },
      logger,
      secretos: [secreto],
    });

    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(salidaDe(logger)).not.toContain(secreto);
  });
});

describe("enviarResumenDiario: errores impresos sin consulta ni secretos", () => {
  function configBot(token: string): ConfigBot {
    return {
      token,
      chatId: "123456789",
      webBaseUrl: "https://web.invalid",
      sinOfertas: "mensaje",
      umbralDestacada: 80,
    };
  }

  function clienteFalso(error?: Error) {
    return {
      enviarMensaje: vi.fn<ClienteTelegram["enviarMensaje"]>(async () => {
        if (error) throw error;
        return undefined;
      }),
    };
  }

  it("un fallo al listar ofertas con error de base de datos no imprime la consulta", async () => {
    const texto = textoOferta();
    const log = loggerFalso();

    await expect(
      enviarResumenDiario(
        {
          configBot: configBot(randomUUID()),
          listarOfertasNuevasDesde: async (): Promise<OfertaResumen[]> => {
            throw errorDeConsulta(texto);
          },
          crearCliente: () => clienteFalso() as unknown as ClienteTelegram,
          log,
        },
        new Date("2026-12-17T23:00:00Z"),
      ),
    ).resolves.toBeUndefined();

    expect(log.error).toHaveBeenCalledTimes(1);
    expectSinConsulta(salidaDe(log), texto);
  });

  it("un error del cliente que cita el secreto interno del asistente no lo imprime", async () => {
    const secreto = randomBytes(24).toString("hex");
    vi.stubEnv("ASISTENTE_SECRETO_INTERNO", secreto);
    const log = loggerFalso();

    await enviarResumenDiario(
      {
        configBot: configBot(randomUUID()),
        listarOfertasNuevasDesde: async () => [],
        crearCliente: () =>
          clienteFalso(new Error(`fallo con cabecera ${secreto}`)) as unknown as ClienteTelegram,
        log,
      },
      new Date("2026-12-17T23:00:00Z"),
    );

    expect(log.error).toHaveBeenCalledTimes(1);
    expect(salidaDe(log)).not.toContain(secreto);
  });
});

describe("prepararPuntuacion: errores impresos sin consulta ni secretos", () => {
  function entorno(): NodeJS.ProcessEnv {
    return {
      CLAUDE_CODE_OAUTH_TOKEN: `tok-${randomUUID()}`,
      JOB_RADAR_PERFIL: PERFIL,
      CLAUDE_MAX_LLAMADAS_DIA: "3",
    };
  }

  it("un fallo al contar puntuaciones con error de base de datos no imprime la consulta", async () => {
    const texto = textoOferta();
    vi.mocked(contarLlamadasExtraccionDesde).mockRejectedValueOnce(errorDeConsulta(texto));
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const resultado = await prepararPuntuacion(entorno(), db, () => new Date("2026-03-15T10:00:00Z"));

    expect(resultado).toBeNull();
    expect(aviso).toHaveBeenCalledTimes(1);
    expectSinConsulta(String(aviso.mock.calls[0]?.[0]), texto);
  });

  it("un error de base de datos que cita el token de Claude no lo imprime", async () => {
    const env = entorno();
    const token = env.CLAUDE_CODE_OAUTH_TOKEN ?? "";
    vi.mocked(contarLlamadasExtraccionDesde).mockRejectedValueOnce(
      new Error(`consulta con cabecera ${token}`),
    );
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    await prepararPuntuacion(env, db, () => new Date("2026-03-15T10:00:00Z"));

    expect(aviso).toHaveBeenCalledTimes(1);
    expect(String(aviso.mock.calls[0]?.[0])).not.toContain(token);
  });
});
