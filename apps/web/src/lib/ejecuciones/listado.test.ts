import { describe, expect, it } from "vitest";
import {
  construirUrlEjecuciones,
  etiquetaResultadoEjecucion,
  formatearDuracion,
  formatearFechaEjecucion,
  parsearFiltrosEjecuciones,
  textoErrorEjecucion,
} from "./listado";

describe("parsearFiltrosEjecuciones y construirUrlEjecuciones", () => {
  it("parsea pagina valida y vuelve a 1 ante valores invalidos", () => {
    expect(parsearFiltrosEjecuciones({ pagina: "4" })).toEqual({ pagina: 4 });
    expect(parsearFiltrosEjecuciones({ pagina: "0" })).toEqual({ pagina: 1 });
    expect(parsearFiltrosEjecuciones({ pagina: ["2"] })).toEqual({ pagina: 1 });
    expect(parsearFiltrosEjecuciones({})).toEqual({ pagina: 1 });
  });

  it("construye URL omitiendo pagina 1", () => {
    expect(construirUrlEjecuciones(1)).toBe("/ejecuciones");
    expect(construirUrlEjecuciones(3)).toBe("/ejecuciones?pagina=3");
  });
});

describe("formatearDuracion", () => {
  it("formatea en curso, menos de un segundo, segundos y minutos", () => {
    expect(formatearDuracion(null)).toBe("En curso");
    expect(formatearDuracion(400)).toBe("< 1 s");
    expect(formatearDuracion(12_000)).toBe("12 s");
    expect(formatearDuracion(60_000)).toBe("1 min");
    expect(formatearDuracion(135_000)).toBe("2 min 15 s");
    expect(formatearDuracion(3_725_000)).toBe("1 h 2 min");
  });
});

describe("etiquetas y mensajes de ejecuciones", () => {
  it("traduce resultados y codigos de error sin detalles internos", () => {
    expect(etiquetaResultadoEjecucion("ok")).toBe("OK");
    expect(etiquetaResultadoEjecucion("parcial")).toBe("Parcial");
    expect(etiquetaResultadoEjecucion("error")).toBe("Error");
    expect(etiquetaResultadoEjecucion(null)).toBe("En curso");

    expect(textoErrorEjecucion("sin_conector")).toBe("ATS sin conector disponible");
    expect(textoErrorEjecucion("error_conector")).toBe("Error al consultar el portal");
    expect(textoErrorEjecucion("sin_ofertas")).toBe("Sin ofertas recientes");
    expect(textoErrorEjecucion("error_puntuacion")).toBe("Error al puntuar ofertas");
    expect(textoErrorEjecucion("tope_diario")).toBe("Tope diario de puntuacion alcanzado");
    expect(textoErrorEjecucion("error_general")).toBe("Error general en la pasada");
  });

  it("formatea la fecha de inicio en zona Europe/Madrid", () => {
    const texto = formatearFechaEjecucion(new Date("2026-12-10T19:30:00Z"));
    expect(texto).toMatch(/10\/12\/2026.*20:30/);
  });
});
