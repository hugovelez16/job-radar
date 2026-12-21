import { describe, it, expect, vi } from "vitest";
import { avisadorConContexto, contextoDeResumen } from "../src/incidencias/contexto.js";
import type { AvisadorIncidencias } from "../src/incidencias/emisor.js";
import type { ResumenPasada } from "../src/run.js";

function resumen(parcial: Partial<ResumenPasada> = {}): ResumenPasada {
  return {
    ejecucionId: 9,
    resultado: "parcial",
    empresas: 3,
    ofertasNuevas: 0,
    ofertasDesaparecidas: 0,
    ofertasPuntuadas: 0,
    ofertasRechazadas: 0,
    ofertasDescartadas: 0,
    ofertasDescartadasPrevio: 0,
    ofertasExtraidas: 0,
    ofertasFallidas: 0,
    ofertasSinPuntuar: 0,
    ofertasPendientes: 0,
    errores: [],
    claude: { topeAlcanzado: 0, fallos: 0 },
    ...parcial,
  };
}

describe("contextoDeResumen", () => {
  it("cuenta ejecucion, ofertas tratadas y empresas con fallo", () => {
    const contexto = contextoDeResumen(
      resumen({
        ofertasExtraidas: 10,
        ofertasDescartadas: 4,
        ofertasSinPuntuar: 2,
        errores: [
          { empresaId: 1, mensaje: "fallo de red" },
          { empresaId: 1, mensaje: "otro fallo de la misma empresa" },
          { empresaId: 2, mensaje: "fallo de la empresa dos" },
        ],
      }),
    );

    expect(contexto).toEqual({
      ejecucionId: 9,
      contadores: { empresasConError: 2, ofertasProcesadas: 16 },
    });
  });

  it("no cuenta como fallo de empresa los avisos [WARNING] ni los errores globales", () => {
    const contexto = contextoDeResumen(
      resumen({
        errores: [
          { empresaId: 5, mensaje: "[WARNING] Sin ofertas desde hace 40 dias" },
          { empresaId: 0, mensaje: "error global de la pasada" },
        ],
      }),
    );

    expect(contexto.contadores).toEqual({ empresasConError: 0, ofertasProcesadas: 0 });
  });
});

describe("avisadorConContexto", () => {
  it("anade el contexto a cada fallo y deja la recuperacion sin cambios", async () => {
    const base = {
      fallo: vi.fn(async () => undefined),
      recuperada: vi.fn(async () => undefined),
    };
    const contexto = { ejecucionId: 9 };
    const avisador = avisadorConContexto(base as unknown as AvisadorIncidencias, contexto);

    await avisador.fallo("pasada_error", "Fallaron todas las empresas de la pasada");
    await avisador.recuperada("tope_diario");

    expect(base.fallo).toHaveBeenCalledWith(
      "pasada_error",
      "Fallaron todas las empresas de la pasada",
      contexto,
    );
    expect(base.recuperada).toHaveBeenCalledWith("tope_diario");
  });
});
