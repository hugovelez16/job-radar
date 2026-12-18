import { fileURLToPath } from "node:url";
import { contarPuntuacionesDesde, type Db } from "@job-radar/db";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prepararPuntuacion } from "../src/preparar-puntuacion";

vi.mock("@job-radar/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@job-radar/db")>()),
  contarPuntuacionesDesde: vi.fn(),
}));

const PERFIL = fileURLToPath(new URL("../../../config/perfil.yaml", import.meta.url));
const AHORA = new Date("2026-03-15T10:00:00Z");
const db = {} as Db;

// Puntuaciones ya persistidas en la base de datos del dia (dia UTC).
let persistidas = 0;

function entorno(extra: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  return {
    CLAUDE_CODE_OAUTH_TOKEN: `tok-${crypto.randomUUID()}`,
    JOB_RADAR_PERFIL: PERFIL,
    CLAUDE_MAX_LLAMADAS_DIA: "3",
    ...extra,
  };
}

beforeEach(() => {
  persistidas = 0;
  vi.mocked(contarPuntuacionesDesde).mockReset();
  vi.mocked(contarPuntuacionesDesde).mockImplementation(async () => persistidas);
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("prepararPuntuacion", () => {
  it("parte el tope de las puntuaciones persistidas hoy, tras un reinicio", async () => {
    const ahora = () => AHORA;

    // Primer arranque: nada persistido todavia.
    const primera = await prepararPuntuacion(entorno(), db, ahora);
    expect(primera).not.toBeNull();
    const topePrimero = primera!.opciones.tope;
    expect(topePrimero.restantes()).toBe(3);
    expect(topePrimero.consumir()).toBe(true);
    expect(topePrimero.consumir()).toBe(true);
    expect(topePrimero.consumir()).toBe(true);
    expect(topePrimero.consumir()).toBe(false);

    // Lo consumido se habria persistido como filas de puntuaciones.
    persistidas = 3;

    // Reinicio: el tope nuevo debe partir de lo persistido.
    const segunda = await prepararPuntuacion(entorno(), db, ahora);
    expect(segunda).not.toBeNull();
    const topeReiniciado = segunda!.opciones.tope;
    expect(topeReiniciado.restantes()).toBe(0);
    expect(topeReiniciado.consumir()).toBe(false);
  });

  it("consulta las puntuaciones desde el inicio del dia UTC de ahora", async () => {
    await prepararPuntuacion(entorno(), db, () => AHORA);

    expect(contarPuntuacionesDesde).toHaveBeenCalledTimes(1);
    expect(contarPuntuacionesDesde).toHaveBeenCalledWith(
      db,
      new Date("2026-03-15T00:00:00.000Z"),
    );
  });

  it("devuelve null sin token y no consulta la base de datos", async () => {
    const env = entorno({ CLAUDE_CODE_OAUTH_TOKEN: undefined });

    const resultado = await prepararPuntuacion(env, db, () => AHORA);

    expect(resultado).toBeNull();
    expect(contarPuntuacionesDesde).not.toHaveBeenCalled();
  });

  it("devuelve null si la configuracion es invalida y no lanza", async () => {
    const env = entorno({ CLAUDE_MAX_LLAMADAS_DIA: "abc" });

    await expect(prepararPuntuacion(env, db, () => AHORA)).resolves.toBeNull();
  });
});
