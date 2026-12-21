import type { Db } from "@job-radar/db";
import { resumirConsumoDesde } from "@job-radar/db";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { crearTopeDiario } from "../src/scoring/tope";

vi.mock("@job-radar/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@job-radar/db")>()),
  contarLlamadasExtraccionDesde: vi.fn(async () => 0),
  contarLlamadasAsistenteDesde: vi.fn(async () => 0),
  contarRecalculosDesde: vi.fn(async () => 0),
  resumirConsumoDesde: vi.fn(async () => ({ tokensTotales: 0 })),
}));

const AHORA = new Date("2026-03-15T10:00:00Z");
const db = {} as Db;

// Tokens ya persistidos hoy (dia UTC) en la tabla de consumo.
function tokensPersistidos(tokensTotales: number): void {
  vi.mocked(resumirConsumoDesde).mockResolvedValue({ tokensTotales } as never);
}

beforeEach(() => {
  vi.mocked(resumirConsumoDesde).mockClear();
  tokensPersistidos(0);
});

describe("crearTopeDiario con tokens", () => {
  it("consulta el consumo desde el inicio del dia UTC de ahora", async () => {
    await crearTopeDiario({ db, maximo: 10, maximoTokens: 5000, ahora: () => AHORA });

    expect(resumirConsumoDesde).toHaveBeenCalledWith(db, new Date("2026-03-15T00:00:00.000Z"));
  });

  it("parte los tokens del dia de los ya persistidos", async () => {
    tokensPersistidos(4000);

    const tope = await crearTopeDiario({ db, maximo: 10, maximoTokens: 5000, ahora: () => AHORA });

    expect(tope.tokensUsados()).toBe(4000);
  });

  it("con los tokens persistidos cerca del maximo, el tope rechaza tras registrar el resto", async () => {
    tokensPersistidos(4000);

    const tope = await crearTopeDiario({ db, maximo: 10, maximoTokens: 5000, ahora: () => AHORA });

    tope.registrarTokens(999);
    expect(tope.consumir()).toBe(true);

    tope.registrarTokens(1);
    expect(tope.consumir()).toBe(false);
  });

  it("con los tokens persistidos ya por encima del maximo, rechaza la primera llamada", async () => {
    tokensPersistidos(6000);

    const tope = await crearTopeDiario({ db, maximo: 10, maximoTokens: 5000, ahora: () => AHORA });

    expect(tope.consumir()).toBe(false);
  });

  it("sin maximoTokens no limita por tokens aunque el consumo del dia sea alto", async () => {
    tokensPersistidos(9_000_000);

    const tope = await crearTopeDiario({ db, maximo: 10, ahora: () => AHORA });

    expect(tope.consumir()).toBe(true);
  });

  it("mantiene el conteo de llamadas de extraccion y asistente", async () => {
    const { contarLlamadasExtraccionDesde, contarLlamadasAsistenteDesde } = await import(
      "@job-radar/db"
    );
    vi.mocked(contarLlamadasExtraccionDesde).mockResolvedValueOnce(2);
    vi.mocked(contarLlamadasAsistenteDesde).mockResolvedValueOnce(1);

    const tope = await crearTopeDiario({ db, maximo: 4, maximoTokens: 5000, ahora: () => AHORA });

    expect(tope.restantes()).toBe(1);
  });
});
