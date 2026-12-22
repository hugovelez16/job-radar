import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { randomInt, randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buscarEmpresasHimalayas } from "../src/discovery/himalayas.js";
import { crearClienteTelegram } from "../src/bot/telegram.js";
import { secretosDeEntorno, sanearTexto } from "../src/incidencias/sanear.js";
import type { OfertaNormalizada } from "../src/connectors/types.js";
import { cargarPerfil } from "../src/scoring/perfil.js";
import { puntuarOferta, TopeDiario, type ConfigClaude } from "../src/scoring/claude.js";
import { secretoGenerado } from "./helpers/secretos-generados.js";

// Fugas menores que quedan en el saneado (regla 8): cuerpos de respuesta en errores de
// Himalayas, secretos en errores de Telegram, reglas de longitud de secretosDeEntorno y
// detalle de puntuarOferta limitado a motivos cerrados. Todo valor sensible se genera
// en cada ejecucion; ningun literal.

const RUTA_PERFIL_REAL = fileURLToPath(new URL("../../../config/perfil.yaml", import.meta.url));
const TOKEN_BOT = `${randomInt(100_000_000, 999_999_999)}:${secretoGenerado(27).slice(0, 35)}`;

// Marcador sin digitos ni las letras de las palabras clave de clasificacion (p. ej. "max turns"
// o "invalid api key"), para que no cambie el motivo por accidente.
function marcador(): string {
  return `marca${randomUUID().replace(/[^a-f]/g, "")}`;
}

const sleepInmediato = async (): Promise<void> => {};

let dirTemporal = "";

beforeAll(() => {
  dirTemporal = mkdtempSync(join(tmpdir(), "saneado-fugas-"));
});

afterAll(() => {
  rmSync(dirTemporal, { recursive: true, force: true });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function mensajeDeRechazo(promesa: Promise<unknown>): Promise<string> {
  try {
    await promesa;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("la promesa no rechazo");
}

describe("buscarEmpresasHimalayas: errores sin cuerpo de respuesta ni secretos", () => {
  it("un cuerpo 200 que no es JSON no aparece en el error, que nombra SyntaxError", async () => {
    const marca = marcador();
    const fetchImpl = vi.fn<typeof fetch>(
      async () =>
        new Response(`${marca}<html>pagina de mantenimiento</html>`, {
          status: 200,
          headers: { "content-type": "text/html" },
        }),
    );

    const resultado = await buscarEmpresasHimalayas(["devops"], {
      fetchImpl,
      sleep: sleepInmediato,
    });

    expect(resultado.errores).toHaveLength(1);
    const mensaje = resultado.errores[0]?.mensaje ?? "";
    expect(mensaje).toContain("SyntaxError");
    expect(mensaje).not.toContain(marca);
    expect(mensaje).not.toContain("pagina de mantenimiento");
  });

  it("un error de red que cita un secreto del entorno no lo copia al mensaje", async () => {
    const secreto = secretoGenerado();
    vi.stubEnv("JOB_RADAR_SMTP_PASS", secreto);
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      throw new Error(`conexion rechazada al usar ${secreto}`);
    });

    const resultado = await buscarEmpresasHimalayas(["devops"], {
      fetchImpl,
      sleep: sleepInmediato,
    });

    expect(resultado.errores).toHaveLength(1);
    expect(resultado.errores[0]?.mensaje).not.toContain(secreto);
  });
});

describe("crearClienteTelegram: errores sin secretos de otras variables", () => {
  it("un error de fetch que cita un secreto de process.env no lo propaga", async () => {
    const secreto = secretoGenerado();
    vi.stubEnv("INCIDENCIAS_API_TOKEN", secreto);
    const cliente = crearClienteTelegram({
      token: TOKEN_BOT,
      fetch: async () => {
        throw new Error(`fallo de red con la clave ${secreto}`);
      },
    });

    const mensaje = await mensajeDeRechazo(cliente.enviarMensaje("1", "hola"));

    expect(mensaje).toContain("[ERROR] Telegram sendMessage fallo");
    expect(mensaje).not.toContain(secreto);
    expect(mensaje).not.toContain(TOKEN_BOT);
  });

  it("un fallo al leer el cuerpo con un secreto de process.env no lo propaga", async () => {
    const secreto = secretoGenerado();
    vi.stubEnv("DATABASE_URL", `postgres://job_radar:${secreto}@db.invalid:5432/prueba`);
    const cliente = crearClienteTelegram({
      token: TOKEN_BOT,
      fetch: async () => ({
        ok: true,
        status: 200,
        text: async () => {
          throw new Error(`cuerpo truncado con ${secreto}`);
        },
      }),
    });

    const mensaje = await mensajeDeRechazo(cliente.enviarMensaje("1", "hola"));

    expect(mensaje).toContain("[ERROR] Telegram sendMessage fallo");
    expect(mensaje).not.toContain(secreto);
  });

  it("una respuesta HTTP de error no incluye su cuerpo, aunque cite un secreto", async () => {
    const secreto = secretoGenerado();
    const cliente = crearClienteTelegram({
      token: TOKEN_BOT,
      fetch: async () => ({
        ok: false,
        status: 500,
        text: async () => `{"description":"${secreto}"}`,
      }),
    });

    const mensaje = await mensajeDeRechazo(cliente.enviarMensaje("1", "hola"));

    expect(mensaje).toBe("[ERROR] Telegram sendMessage fallo: HTTP 500");
    expect(mensaje).not.toContain(secreto);
  });
});

describe("secretosDeEntorno y sanearTexto: longitud minima de las variables sensibles", () => {
  // Variables sensibles sin minimo de longitud: un valor corto tambien se oculta.
  const VARIABLES_SIN_MINIMO = [
    "JOB_RADAR_SMTP_HOST",
    "JOB_RADAR_SMTP_USER",
    "JOB_RADAR_SMTP_PASS",
    "JOB_RADAR_SMTP_PASSWORD",
    "JOB_RADAR_SMTP_FROM",
    "JOB_RADAR_CV_PATH",
    "JOB_RADAR_CV_TEXTO_PATH",
  ];

  it.each(VARIABLES_SIN_MINIMO)("%s de 3 caracteres se oculta en el texto", (variable) => {
    // base64url de 2 bytes: 3 caracteres.
    const corto = secretoGenerado(2);
    expect(corto).toHaveLength(3);

    const secretos = secretosDeEntorno({ [variable]: corto });
    const limpio = sanearTexto(`valor ${corto} fin`, secretos);

    expect(limpio).not.toContain(corto);
  });

  it("un valor con espacios alrededor se oculta cuando el texto trae el valor recortado", () => {
    const nucleo = secretoGenerado(12);
    const secretos = secretosDeEntorno({ JOB_RADAR_SMTP_PASS: `  ${nucleo}  ` });

    const limpio = sanearTexto(`clave: ${nucleo} fin`, secretos);

    expect(limpio).not.toContain(nucleo);
  });

  it("un valor con espacios internos se oculta en el texto", () => {
    const nucleo = secretoGenerado(12);
    const valor = `alfa ${nucleo} omega`;
    const secretos = secretosDeEntorno({ JOB_RADAR_SMTP_PASS: valor });

    const limpio = sanearTexto(`clave ${valor} fin`, secretos);

    expect(limpio).not.toContain(valor);
    expect(limpio).not.toContain(nucleo);
  });

  it("un secreto corto solo sustituye su forma literal, no su hexadecimal ni su base64", () => {
    const corto = secretoGenerado(2);
    const hex = Buffer.from(corto).toString("hex");
    const base64 = Buffer.from(corto).toString("base64");
    const secretos = secretosDeEntorno({ JOB_RADAR_SMTP_PASS: corto });

    // El prefijo "x" evita que una "/" inicial del base64 se tome por una ruta absoluta.
    const limpio = sanearTexto(`literal ${corto} hex ${hex} base64 x${base64}`, secretos);

    expect(limpio).not.toContain(corto);
    expect(limpio).toContain(hex);
    expect(limpio).toContain(base64);
  });

  it("JOB_RADAR_SMTP_PORT y JOB_RADAR_HORAS de menos de 4 caracteres no se sustituyen", () => {
    const puerto = String(randomInt(100, 999));
    const horas = String(randomInt(1, 99));
    const secretos = secretosDeEntorno({
      JOB_RADAR_SMTP_PORT: puerto,
      JOB_RADAR_HORAS: horas,
    });

    const limpio = sanearTexto(`puerto ${puerto} horas ${horas}`, secretos);

    expect(limpio).toContain(puerto);
    expect(limpio).toContain(horas);
  });

  it.each(["JOB_RADAR_SMTP_PASS", "JOB_RADAR_SMTP_HOST"])(
    "un valor de solo espacios en %s no sustituye nada",
    (variable) => {
      const soloEspacios = " ".repeat(5);
      const secretos = secretosDeEntorno({ [variable]: soloEspacios });

      expect(secretos.every((secreto) => secreto.trim() !== "")).toBe(true);
      expect(sanearTexto(`uno${soloEspacios}dos`, secretos)).toBe("uno dos");
    },
  );
});

describe("puntuarOferta: el detalle solo lleva un motivo cerrado", () => {
  // Frase que el CLI podria imprimir y motivo esperado. Cada frase tiene una sola categoria.
  const CASOS_MOTIVO: [frase: string, motivo: string][] = [
    ["rate limit exceeded", "limite de uso"],
    ["usage limit reached", "limite de uso"],
    ["HTTP 429 Too Many Requests", "limite de uso"],
    ["quota agotada", "limite de uso"],
    ["Authentication failed", "autenticacion"],
    ["Unauthorized request", "autenticacion"],
    ["error 401 en la cabecera", "autenticacion"],
    ["invalid api key provided", "autenticacion"],
    ["OAuth token expirado", "autenticacion"],
    ["Overloaded", "servicio sobrecargado"],
    ["HTTP 529", "servicio sobrecargado"],
    ["max turns reached", "limite de turnos"],
    ["max_turns exceeded", "limite de turnos"],
    ["fallo inesperado del proceso", "error no clasificado"],
  ];

  // Ejecutable falso: imprime el texto por stderr con codigo 1, o como error de la API.
  function ejecutableFalso(modo: "stderr" | "resultado", texto: string): string {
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
      url: "https://boards.greenhouse.io/acme-ejemplo/jobs/0003",
    };
  }

  async function puntuar(ejecutable: string, entorno: NodeJS.ProcessEnv) {
    return puntuarOferta(ofertaNeutra(), cargarPerfil(RUTA_PERFIL_REAL), {
      config: configFalsa(ejecutable),
      tope: new TopeDiario(30),
      entorno,
    });
  }

  function detalleDe(resultado: Awaited<ReturnType<typeof puntuar>>): string {
    expect(resultado).toMatchObject({ estado: "sin_puntuar" });
    return resultado.estado === "sin_puntuar" ? resultado.detalle : "";
  }

  beforeEach(() => {
    // El consumo de una salida sin usage avisa por consola; no es objeto de estas pruebas.
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  it.each(CASOS_MOTIVO)(
    "salida con codigo 1 y stderr \"%s\" clasifica el motivo como %s",
    async (frase, motivo) => {
      const marca = marcador();
      const ejecutable = ejecutableFalso("stderr", `${frase} ${marca}`);

      const detalle = detalleDe(await puntuar(ejecutable, { PATH: process.env.PATH }));

      expect(detalle).toBe(`Codigo de salida 1 (${motivo})`);
      expect(detalle).not.toContain(marca);
    },
  );

  it.each(CASOS_MOTIVO)(
    "is_error con result \"%s\" clasifica el motivo como %s",
    async (frase, motivo) => {
      const marca = marcador();
      const ejecutable = ejecutableFalso("resultado", `${frase} ${marca}`);

      const detalle = detalleDe(await puntuar(ejecutable, { PATH: process.env.PATH }));

      expect(detalle).toBe(motivo);
      expect(detalle).not.toContain(marca);
    },
  );

  it("un ejecutable inexistente informa de que no se pudo lanzar el CLI", async () => {
    const inexistente = join(dirTemporal, `${randomUUID()}-no-existe`);

    const detalle = detalleDe(await puntuar(inexistente, { PATH: process.env.PATH }));

    expect(detalle).toBe("No se pudo lanzar el CLI (ENOENT)");
  });

  it("un secreto del entorno que el CLI imprime por stderr no aparece en el detalle", async () => {
    const secreto = secretoGenerado();
    const ejecutable = ejecutableFalso("stderr", `fallo con ${secreto} al autenticar`);

    const detalle = detalleDe(
      await puntuar(ejecutable, {
        PATH: process.env.PATH,
        JOB_RADAR_CORREO_CONTRASENA: secreto,
      }),
    );

    expect(detalle).not.toContain(secreto);
  });
});
