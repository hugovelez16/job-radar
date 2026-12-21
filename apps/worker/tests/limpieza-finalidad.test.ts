import type { Db } from "@job-radar/db";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { valorarConClaude } from "../src/limpieza-ofertas.js";
import { ejecutarPasada } from "../src/run.js";

vi.mock("@job-radar/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@job-radar/db")>()),
  listarOfertasParaValorar: vi.fn(async () => []),
  crearRepositorioPasada: vi.fn(() => ({})),
  contarLlamadasExtraccionDesde: vi.fn(async () => 0),
  contarLlamadasAsistenteDesde: vi.fn(async () => 0),
}));

vi.mock("../src/preparar-puntuacion.js", () => ({
  prepararPuntuacion: vi.fn(async () => ({
    perfil: {},
    opciones: { config: { maxLlamadasDia: 10 }, tope: {}, entorno: {} },
  })),
}));

vi.mock("../src/run.js", () => ({
  ejecutarPasada: vi.fn(async () => ({
    ofertasPuntuadas: 0,
    ofertasRechazadas: 0,
    ofertasSinPuntuar: 0,
  })),
}));

beforeEach(() => {
  vi.mocked(ejecutarPasada).mockClear();
});

describe("valorarConClaude (limpieza) y la finalidad del consumo", () => {
  it("la puntuacion que recibe la pasada lleva finalidad limpieza", async () => {
    await valorarConClaude({ db: {} as Db, env: {}, max: 2, aplicar: true });

    const argumentos = vi.mocked(ejecutarPasada).mock.calls[0]?.[0] as
      | { puntuacion?: { opciones: { finalidad?: string } } }
      | undefined;
    expect(ejecutarPasada).toHaveBeenCalledTimes(1);
    expect(argumentos?.puntuacion?.opciones.finalidad).toBe("limpieza");
  });
});
