import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { arrancar } from "../src/arranque.js";
import { iniciarAsistente } from "../src/asistente/iniciar.js";
import { fetchJson, ApagadoError, registrarSenalApagado } from "../src/http.js";

// Cableado del apagado en arrancar(): la senal llega a la capa HTTP, a Claude y al asistente, y
// la salida no depende de que termine el sondeo largo de Telegram.
const falsos = vi.hoisted(() => ({
  pool: { on: vi.fn(), end: vi.fn(async () => undefined) },
  opciones: {} as { senal?: AbortSignal },
}));

vi.mock("@job-radar/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@job-radar/db")>()),
  createDb: vi.fn(() => ({ db: {}, pool: falsos.pool })),
  crearRepositorioPasada: vi.fn(() => ({})),
  crearRepositorioPuntuarPendientes: vi.fn(() => ({})),
  cerrarEjecucionesHuerfanas: vi.fn(async () => 0),
}));

vi.mock("../src/scheduler.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/scheduler.js")>()),
  iniciarPlanificador: vi.fn(() => ({ proximaEjecucion: () => new Date(), detener: vi.fn() })),
}));

vi.mock("../src/semillas.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/semillas.js")>()),
  leerSemillas: vi.fn(() => []),
  sembrarEmpresas: vi.fn(async () => ({ candidatasConAts: 0 })),
}));

vi.mock("../src/preparar-puntuacion.js", () => ({
  prepararPuntuacion: vi.fn(async () => ({ perfil: {}, opciones: falsos.opciones })),
}));

vi.mock("../src/pasada-a-demanda.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/pasada-a-demanda.js")>()),
  esPrimerArranque: vi.fn(async () => false),
}));

vi.mock("../src/asistente/iniciar.js", () => ({ iniciarAsistente: vi.fn(async () => null) }));
vi.mock("../src/applications/iniciar.js", () => ({
  iniciarCandidaturas: vi.fn(async () => null),
}));
vi.mock("../src/incidencias/avisos.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/incidencias/avisos.js")>()),
  iniciarVigilancia: vi.fn(() => ({ detener: vi.fn() })),
}));
vi.mock("../src/bot/avisar-error.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/bot/avisar-error.js")>()),
  crearAvisador: vi.fn(() => null),
}));
vi.mock("../src/scoring/perfil.js", () => ({ cargarPerfil: vi.fn(() => ({})) }));
vi.mock("../src/incidencias/emisor.js", () => ({
  crearAvisadorConIncidencias: vi.fn(() => ({ fallo: vi.fn(), recuperada: vi.fn() })),
}));
// Sondeo largo que no termina: detener() nunca resuelve.
vi.mock("../src/bot/escuchar.js", () => ({
  iniciarEscucha: vi.fn(() => ({ detener: () => new Promise<void>(() => undefined) })),
}));

const ENTORNO = {
  DATABASE_URL: "postgresql://prueba@localhost:5432/radar_apagado_prueba",
  JOB_RADAR_PERFIL: fileURLToPath(new URL("./fixtures/perfil-arranque.yaml", import.meta.url)),
  TELEGRAM_BOT_TOKEN: `1:${randomBytes(16).toString("hex")}`,
  TELEGRAM_CHAT_ID: "1",
  WEB_BASE_URL: "https://example.invalid",
};

describe("arrancar y el apagado", () => {
  afterEach(() => {
    registrarSenalApagado(undefined);
    vi.restoreAllMocks();
  });

  it("aborta HTTP y Claude y sale sin esperar al sondeo de Telegram", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const previos = new Set(process.listeners("SIGTERM"));
    const previosInt = new Set(process.listeners("SIGINT"));
    const salir = vi.spyOn(process, "exit").mockImplementation(() => undefined as never);

    await arrancar(ENTORNO);
    const senalAsistente = vi.mocked(iniciarAsistente).mock.calls[0]?.[0].senal;
    expect(senalAsistente?.aborted).toBe(false);
    expect(falsos.opciones.senal).toBe(senalAsistente);

    const inicio = Date.now();
    for (const listener of process.listeners("SIGTERM")) {
      if (!previos.has(listener)) {
        listener("SIGTERM");
        process.removeListener("SIGTERM", listener);
      }
    }
    for (const listener of process.listeners("SIGINT")) {
      if (!previosInt.has(listener)) {
        process.removeListener("SIGINT", listener);
      }
    }

    expect(senalAsistente?.aborted).toBe(true);
    const fetchImpl = vi.fn<typeof fetch>();
    await expect(fetchJson("https://example.invalid/x", { fetchImpl })).rejects.toBeInstanceOf(
      ApagadoError,
    );
    expect(fetchImpl).not.toHaveBeenCalled();

    // El sondeo colgado se abandona al vencer el plazo de paradas, antes de los 10 s de Docker.
    await vi.waitFor(() => expect(salir).toHaveBeenCalled(), { timeout: 8500, interval: 50 });
    expect(falsos.pool.end).toHaveBeenCalledTimes(1);
    expect(Date.now() - inicio).toBeLessThan(9000);
  }, 15_000);
});
