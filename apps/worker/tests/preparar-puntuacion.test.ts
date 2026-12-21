import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  contarLlamadasExtraccionDesde,
  registrarConsumo,
  resumirConsumoDesde,
  type Db,
} from "@job-radar/db";
import { parse, stringify } from "yaml";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prepararPuntuacion } from "../src/preparar-puntuacion";
import { PerfilInvalidoError } from "../src/scoring/perfil";

vi.mock("@job-radar/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@job-radar/db")>()),
  contarLlamadasExtraccionDesde: vi.fn(),
  // El tope diario tambien suma las llamadas del asistente (ADR-0006); aqui no hay ninguna.
  contarLlamadasAsistenteDesde: vi.fn(async () => 0),
  // Y los recalculos de puntuacion desde el asistente (issue 146); aqui no hay ninguno.
  contarRecalculosDesde: vi.fn(async () => 0),
  resumirConsumoDesde: vi.fn(async () => ({ tokensTotales: 0 })),
  registrarConsumo: vi.fn(async () => undefined),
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

let dirTemporal = "";

beforeAll(() => {
  dirTemporal = mkdtempSync(join(tmpdir(), "preparar-puntuacion-"));
});

afterAll(() => {
  rmSync(dirTemporal, { recursive: true, force: true });
});

// Copia del perfil real con los pesos de la prioridad aprender sin sumar 100 (95).
function rutaPerfilInvalido(): string {
  const crudo = structuredClone(
    parse(readFileSync(PERFIL, "utf8")) as { baremo: { pesos: { aprender: { puesto: number } } } },
  );
  crudo.baremo.pesos.aprender.puesto = 20;
  const ruta = join(dirTemporal, `perfil-${randomUUID()}.yaml`);
  writeFileSync(ruta, stringify(crudo), "utf8");
  return ruta;
}

beforeEach(() => {
  persistidas = 0;
  vi.mocked(contarLlamadasExtraccionDesde).mockReset();
  vi.mocked(contarLlamadasExtraccionDesde).mockImplementation(async () => persistidas);
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("prepararPuntuacion y consumo de tokens", () => {
  beforeEach(() => {
    vi.mocked(resumirConsumoDesde).mockReset();
    vi.mocked(resumirConsumoDesde).mockImplementation(async () => ({ tokensTotales: 0 }) as never);
    vi.mocked(registrarConsumo).mockReset();
    vi.mocked(registrarConsumo).mockImplementation(async () => undefined);
  });

  it("CLAUDE_MAX_TOKENS_DIA limita los tokens del dia del tope", async () => {
    const dependencias = await prepararPuntuacion(
      entorno({ CLAUDE_MAX_TOKENS_DIA: "5000" }),
      db,
      () => AHORA,
    );
    const tope = dependencias!.opciones.tope;

    tope.registrarTokens(5000);

    expect(tope.consumir()).toBe(false);
  });

  it("sin CLAUDE_MAX_TOKENS_DIA el tope no limita por tokens", async () => {
    const dependencias = await prepararPuntuacion(entorno(), db, () => AHORA);
    const tope = dependencias!.opciones.tope;

    tope.registrarTokens(9_000_000);

    expect(tope.consumir()).toBe(true);
  });

  it("los tokens ya persistidos hoy parten del consumo del dia UTC", async () => {
    vi.mocked(resumirConsumoDesde).mockImplementation(async () => ({ tokensTotales: 4000 }) as never);

    const dependencias = await prepararPuntuacion(
      entorno({ CLAUDE_MAX_TOKENS_DIA: "5000" }),
      db,
      () => AHORA,
    );

    expect(resumirConsumoDesde).toHaveBeenCalledWith(db, new Date("2026-03-15T00:00:00.000Z"));
    expect(dependencias!.opciones.tope.tokensUsados()).toBe(4000);
  });

  it("registrarConsumo persiste la finalidad junto al consumo con la base de datos", async () => {
    const dependencias = await prepararPuntuacion(entorno(), db, () => AHORA);

    await dependencias!.opciones.registrarConsumo!("cribado", {
      tokensEntrada: 10,
      tokensSalida: 2,
      costeUsd: "0.5",
    });

    expect(registrarConsumo).toHaveBeenCalledWith(db, {
      finalidad: "cribado",
      tokensEntrada: 10,
      tokensSalida: 2,
      costeUsd: "0.5",
    });
  });

  it("CLAUDE_MAX_TOKENS_DIA invalido desactiva la puntuacion sin lanzar", async () => {
    await expect(
      prepararPuntuacion(entorno({ CLAUDE_MAX_TOKENS_DIA: "0" }), db, () => AHORA),
    ).resolves.toBeNull();
  });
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

    expect(contarLlamadasExtraccionDesde).toHaveBeenCalledTimes(1);
    expect(contarLlamadasExtraccionDesde).toHaveBeenCalledWith(
      db,
      new Date("2026-03-15T00:00:00.000Z"),
    );
  });

  it("devuelve null sin token y no consulta la base de datos", async () => {
    const env = entorno({ CLAUDE_CODE_OAUTH_TOKEN: undefined });

    const resultado = await prepararPuntuacion(env, db, () => AHORA);

    expect(resultado).toBeNull();
    expect(contarLlamadasExtraccionDesde).not.toHaveBeenCalled();
  });

  it("devuelve null si la configuracion es invalida y no lanza", async () => {
    const env = entorno({ CLAUDE_MAX_LLAMADAS_DIA: "abc" });

    await expect(prepararPuntuacion(env, db, () => AHORA)).resolves.toBeNull();
  });

  describe("con un perfil invalido", () => {
    it("rechaza con PerfilInvalidoError aunque haya token, sin consultar la base de datos", async () => {
      const env = entorno({ JOB_RADAR_PERFIL: rutaPerfilInvalido() });

      await expect(prepararPuntuacion(env, db, () => AHORA)).rejects.toThrow(PerfilInvalidoError);
      expect(contarLlamadasExtraccionDesde).not.toHaveBeenCalled();
    });

    it("rechaza con PerfilInvalidoError tambien sin token", async () => {
      const env = entorno({
        CLAUDE_CODE_OAUTH_TOKEN: undefined,
        JOB_RADAR_PERFIL: rutaPerfilInvalido(),
      });

      await expect(prepararPuntuacion(env, db, () => AHORA)).rejects.toThrow(PerfilInvalidoError);
    });

    it("el mensaje del error indica que los pesos no suman 100", async () => {
      const env = entorno({ JOB_RADAR_PERFIL: rutaPerfilInvalido() });

      await expect(prepararPuntuacion(env, db, () => AHORA)).rejects.toThrow(/suman/);
    });
  });
});
