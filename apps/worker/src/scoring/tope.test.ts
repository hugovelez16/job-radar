import {
  contarLlamadasAsistenteDesde,
  contarLlamadasExtraccionDesde,
  contarRecalculosDesde,
  resumirConsumoDesde,
  type Db,
} from "@job-radar/db";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TopeDiario } from "./claude.js";
import { crearTopeDiario, inicioDiaUtc } from "./tope.js";

vi.mock("@job-radar/db", async (importOriginal) => {
  const original = await importOriginal<typeof import("@job-radar/db")>();
  return {
    ...original,
    contarLlamadasExtraccionDesde: vi.fn(),
    contarLlamadasAsistenteDesde: vi.fn(),
    contarRecalculosDesde: vi.fn(),
    resumirConsumoDesde: vi.fn(),
  };
});

const AHORA = new Date("2026-12-20T15:30:00.000Z");
const INICIO_DIA = new Date("2026-12-20T00:00:00.000Z");

const dbFalsa = {} as Db;

describe("TopeDiario.disponible", () => {
  it("es true mientras queda una llamada y no gasta ninguna", () => {
    const tope = new TopeDiario(2, () => AHORA, 0);

    expect(tope.disponible()).toBe(true);
    expect(tope.disponible()).toBe(true);
    expect(tope.restantes()).toBe(2);
  });

  it("es false cuando se agotan las llamadas y coincide con consumir()", () => {
    const tope = new TopeDiario(1, () => AHORA, 1);

    expect(tope.disponible()).toBe(false);
    expect(tope.consumir()).toBe(false);
  });

  it("es false cuando se agotan los tokens del dia aunque queden llamadas", () => {
    const tope = new TopeDiario(10, () => AHORA, 0, { maximo: 1000, usadosHoy: 1000 });

    expect(tope.disponible()).toBe(false);
    expect(tope.consumir()).toBe(false);
    expect(tope.restantes()).toBe(10);
  });

  it("no cambia el contador de llamadas ni de tokens", () => {
    const tope = new TopeDiario(3, () => AHORA, 1, { maximo: 5000, usadosHoy: 200 });

    tope.disponible();
    tope.disponible();

    expect(tope.restantes()).toBe(2);
    expect(tope.tokensUsados()).toBe(200);
  });

  it("vuelve a estar disponible al cambiar de dia UTC", () => {
    let ahora = new Date("2026-12-20T23:59:00.000Z");
    const tope = new TopeDiario(1, () => ahora, 1);
    expect(tope.disponible()).toBe(false);

    ahora = new Date("2026-12-21T00:01:00.000Z");

    expect(tope.disponible()).toBe(true);
  });
});

describe("crearTopeDiario", () => {
  beforeEach(() => {
    vi.mocked(contarLlamadasExtraccionDesde).mockReset().mockResolvedValue(0);
    vi.mocked(contarLlamadasAsistenteDesde).mockReset().mockResolvedValue(0);
    vi.mocked(contarRecalculosDesde).mockReset().mockResolvedValue(0);
    vi.mocked(resumirConsumoDesde).mockReset().mockResolvedValue({ tokensTotales: 0 } as never);
  });

  it("consulta los recalculos desde el inicio del dia UTC con la base recibida", async () => {
    await crearTopeDiario({ db: dbFalsa, maximo: 60, ahora: () => AHORA });

    expect(contarRecalculosDesde).toHaveBeenCalledWith(dbFalsa, INICIO_DIA);
    expect(inicioDiaUtc(AHORA)).toEqual(INICIO_DIA);
  });

  it("suma los recalculos a las extracciones y a las llamadas del asistente", async () => {
    vi.mocked(contarLlamadasExtraccionDesde).mockResolvedValue(4);
    vi.mocked(contarLlamadasAsistenteDesde).mockResolvedValue(3);
    vi.mocked(contarRecalculosDesde).mockResolvedValue(2);

    const tope = await crearTopeDiario({ db: dbFalsa, maximo: 9, ahora: () => AHORA });

    expect(tope.restantes()).toBe(0);
    expect(tope.consumir()).toBe(false);
  });

  it("con recalculos previos al reinicio deja solo el hueco restante", async () => {
    vi.mocked(contarRecalculosDesde).mockResolvedValue(5);

    const tope = await crearTopeDiario({ db: dbFalsa, maximo: 60, ahora: () => AHORA });

    expect(tope.restantes()).toBe(55);
  });

  it("con el tope agotado solo por recalculos, disponible() es false", async () => {
    vi.mocked(contarRecalculosDesde).mockResolvedValue(60);

    const tope = await crearTopeDiario({ db: dbFalsa, maximo: 60, ahora: () => AHORA });

    expect(tope.disponible()).toBe(false);
  });

  it("un recalculo en memoria consume una llamada igual que las demas", () => {
    const tope = new TopeDiario(2, () => AHORA, 0);

    expect(tope.consumir()).toBe(true);
    expect(tope.consumir()).toBe(true);
    expect(tope.disponible()).toBe(false);
  });
});
