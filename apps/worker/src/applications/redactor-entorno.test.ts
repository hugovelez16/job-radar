import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";

interface LlamadaSpawn {
  ejecutable: string;
  argumentos: string[];
  opciones: { env?: NodeJS.ProcessEnv; shell?: boolean };
}

const llamadas: LlamadaSpawn[] = [];

vi.mock("node:child_process", () => ({
  spawn: (ejecutable: string, argumentos: string[], opciones: LlamadaSpawn["opciones"]) => {
    llamadas.push({ ejecutable, argumentos, opciones });
    const hijo = new EventEmitter() as EventEmitter & {
      stdin: PassThrough;
      stdout: PassThrough;
      stderr: PassThrough;
      kill: () => void;
    };
    hijo.stdin = new PassThrough();
    hijo.stdout = new PassThrough();
    hijo.stderr = new PassThrough();
    hijo.kill = () => undefined;
    setImmediate(() => {
      hijo.stdout.write(
        JSON.stringify({
          type: "result",
          is_error: false,
          result: "",
          structured_output: { asunto: "Candidatura", cuerpo: "Hola, adjunto mi CV." },
        }),
      );
      hijo.stdout.end();
      hijo.emit("close", 0);
    });
    return hijo;
  },
}));

const { redactarCarta } = await import("./redactor.js");
const { TopeDiario } = await import("../scoring/claude.js");

afterEach(() => {
  vi.unstubAllEnvs();
  llamadas.length = 0;
});

describe("redactarCarta: entorno por defecto", () => {
  it("el hijo recibe solo la lista blanca, sin secretos del worker", async () => {
    const token = randomUUID();
    vi.stubEnv("PATH", "/usr/bin");
    vi.stubEnv("HOME", "/tmp/home-prueba");
    vi.stubEnv("LANG", "C.UTF-8");
    vi.stubEnv("CLAUDE_CODE_OAUTH_TOKEN", token);
    vi.stubEnv("TELEGRAM_BOT_TOKEN", randomUUID());
    vi.stubEnv("TELEGRAM_CHAT_ID", randomUUID());
    vi.stubEnv("JOB_RADAR_SMTP_PASSWORD", randomUUID());
    vi.stubEnv("JOB_RADAR_SMTP_HOST", "smtp.invalid");
    vi.stubEnv("DATABASE_URL", `postgres://u:${randomUUID()}@db.invalid/x`);
    vi.stubEnv("ASISTENTE_SECRETO_INTERNO", randomUUID());

    const resultado = await redactarCarta(
      {
        titulo: "Platform Engineer",
        empresa: "Acme Ejemplo",
        texto: "Oferta de prueba.",
        perfilYaml: "nombre: prueba\n",
        cvTexto: "CV de prueba",
      },
      {
        config: {
          ejecutable: "claude",
          modelo: "sonnet",
          maxLlamadasDia: 30,
          timeoutMs: 5000,
          maxTurnos: 3,
        },
        tope: new TopeDiario(30),
      },
    );

    expect(resultado.estado).toBe("ok");
    expect(llamadas).toHaveLength(1);
    const { env, shell } = llamadas[0]!.opciones;
    expect(shell).toBe(false);
    expect(Object.keys(env ?? {}).sort()).toEqual(
      [
        "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC",
        "CLAUDE_CODE_OAUTH_TOKEN",
        "DISABLE_AUTOUPDATER",
        "HOME",
        "LANG",
        "PATH",
      ].sort(),
    );
    expect(env?.CLAUDE_CODE_OAUTH_TOKEN).toBe(token);
  });
});
