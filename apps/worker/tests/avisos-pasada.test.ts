import { describe, it, expect, vi } from "vitest";
import { avisarResultadoPasada, causaDeErrorPasada } from "../src/avisos-pasada.js";
import type { Avisador } from "../src/bot/avisar-error.js";
import type { ResumenPasada } from "../src/run.js";

function avisadorFalso() {
  return {
    fallo: vi.fn<Avisador["fallo"]>(async () => undefined),
    recuperada: vi.fn<Avisador["recuperada"]>(async () => undefined),
  };
}

function resumen(parcial: Partial<ResumenPasada> = {}): ResumenPasada {
  return {
    ejecucionId: 1,
    resultado: "ok",
    empresas: 2,
    ofertasNuevas: 0,
    ofertasDesaparecidas: 0,
    ofertasPuntuadas: 0,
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

describe("avisarResultadoPasada", () => {
  it("avisa de pasada_error con detalle fijo sin mensajes de empresas", async () => {
    const avisador = avisadorFalso();
    await avisarResultadoPasada(
      avisador,
      resumen({
        resultado: "error",
        errores: [{ empresaId: 1, mensaje: "secreto-en-el-mensaje" }],
      }),
    );
    expect(avisador.fallo).toHaveBeenCalledWith(
      "pasada_error",
      "Fallaron todas las empresas de la pasada",
    );
    expect(JSON.stringify(avisador.fallo.mock.calls)).not.toContain("secreto-en-el-mensaje");
  });

  it("marca pasada_error como recuperada si el resultado no es error", async () => {
    const avisador = avisadorFalso();
    await avisarResultadoPasada(avisador, resumen({ resultado: "parcial" }));
    expect(avisador.recuperada).toHaveBeenCalledWith("pasada_error");
    expect(avisador.fallo).not.toHaveBeenCalledWith("pasada_error", expect.anything());
  });

  it("avisa del tope diario y lo recupera cuando se puntua sin tope", async () => {
    const alcanzado = avisadorFalso();
    await avisarResultadoPasada(alcanzado, resumen({ claude: { topeAlcanzado: 4, fallos: 0 } }));
    expect(alcanzado.fallo).toHaveBeenCalledWith("tope_diario", expect.any(String));

    const recuperado = avisadorFalso();
    await avisarResultadoPasada(recuperado, resumen({ ofertasPuntuadas: 2 }));
    expect(recuperado.recuperada).toHaveBeenCalledWith("tope_diario");
  });

  it("no recupera el tope si no se puntuo nada", async () => {
    const avisador = avisadorFalso();
    await avisarResultadoPasada(avisador, resumen());
    expect(avisador.recuperada).not.toHaveBeenCalledWith("tope_diario");
  });

  it("avisa de claude_fallos con 3 o mas fallos y ninguna puntuada", async () => {
    const avisador = avisadorFalso();
    await avisarResultadoPasada(avisador, resumen({ claude: { topeAlcanzado: 0, fallos: 3 } }));
    expect(avisador.fallo).toHaveBeenCalledWith("claude_fallos", expect.stringContaining("3"));
  });

  it("no avisa de claude_fallos con menos de 3 fallos o con puntuadas", async () => {
    const pocos = avisadorFalso();
    await avisarResultadoPasada(pocos, resumen({ claude: { topeAlcanzado: 0, fallos: 2 } }));
    expect(pocos.fallo).not.toHaveBeenCalledWith("claude_fallos", expect.anything());

    const conPuntuadas = avisadorFalso();
    await avisarResultadoPasada(
      conPuntuadas,
      resumen({ ofertasPuntuadas: 1, claude: { topeAlcanzado: 0, fallos: 5 } }),
    );
    expect(conPuntuadas.fallo).not.toHaveBeenCalledWith("claude_fallos", expect.anything());
    expect(conPuntuadas.recuperada).toHaveBeenCalledWith("claude_fallos");
  });
});

describe("causaDeErrorPasada", () => {
  it.each(["ECONNREFUSED", "ENOTFOUND", "ETIMEDOUT", "ECONNRESET", "08006", "57P01", "57P03"])(
    "clasifica el codigo %s como bd_inaccesible",
    (code) => {
      expect(causaDeErrorPasada(Object.assign(new Error("x"), { code }))).toBe("bd_inaccesible");
    },
  );

  it("mira tambien la causa del error", () => {
    const error = new Error("envoltorio", { cause: Object.assign(new Error("x"), { code: "ECONNREFUSED" }) });
    expect(causaDeErrorPasada(error)).toBe("bd_inaccesible");
  });

  it("devuelve pasada_error en otros casos", () => {
    expect(causaDeErrorPasada(new Error("otro"))).toBe("pasada_error");
    expect(causaDeErrorPasada(Object.assign(new Error("x"), { code: "23505" }))).toBe("pasada_error");
    expect(causaDeErrorPasada("texto")).toBe("pasada_error");
  });
});
