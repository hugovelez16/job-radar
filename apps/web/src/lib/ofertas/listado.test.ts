import { describe, expect, it } from "vitest";
import {
  clasificarPuntuacion,
  construirUrlOfertas,
  etiquetaEstado,
  parsearFiltrosOfertas,
} from "./listado";

describe("parsearFiltrosOfertas", () => {
  it("devuelve valores por defecto cuando no hay parametros", () => {
    expect(parsearFiltrosOfertas({})).toEqual({
      estado: undefined,
      q: "",
      pagina: 1,
    });
  });

  it("valida estado, recorta q y parsea pagina positiva", () => {
    expect(
      parsearFiltrosOfertas({
        estado: "interesa",
        q: "  DevOps  ",
        pagina: "3",
      }),
    ).toEqual({
      estado: "interesa",
      q: "DevOps",
      pagina: 3,
    });
  });

  it("ignora estados no validos, arrays y paginas no validas", () => {
    expect(
      parsearFiltrosOfertas({
        estado: "inexistente",
        q: ["uno", "dos"],
        pagina: "-4",
      }),
    ).toEqual({
      estado: undefined,
      q: "",
      pagina: 1,
    });

    expect(parsearFiltrosOfertas({ pagina: "0" }).pagina).toBe(1);
    expect(parsearFiltrosOfertas({ pagina: "abc" }).pagina).toBe(1);
    expect(parsearFiltrosOfertas({ pagina: "2.5" }).pagina).toBe(1);
  });

  it("limita la longitud maxima de q", () => {
    const largo = "a".repeat(200);
    expect(parsearFiltrosOfertas({ q: largo }).q).toHaveLength(120);
  });
});

describe("construirUrlOfertas", () => {
  it("devuelve /ofertas sin query cuando no hay filtros ni pagina > 1", () => {
    expect(construirUrlOfertas({})).toBe("/ofertas");
    expect(construirUrlOfertas({ pagina: 1, q: "   " })).toBe("/ofertas");
  });

  it("mantiene estado, q y pagina en la URL", () => {
    expect(
      construirUrlOfertas({ estado: "aplicada", q: "cloud aws", pagina: 2 }),
    ).toBe("/ofertas?estado=aplicada&q=cloud+aws&pagina=2");
  });

  it("omite pagina cuando es 1", () => {
    expect(construirUrlOfertas({ estado: "interesa", q: "sre", pagina: 1 })).toBe(
      "/ofertas?estado=interesa&q=sre",
    );
  });
});

describe("clasificarPuntuacion", () => {
  it("clasifica por umbrales y gestiona nulos", () => {
    expect(clasificarPuntuacion(null)).toEqual({
      nivel: "ninguna",
      texto: "Sin puntuar",
    });
    expect(clasificarPuntuacion(80)).toEqual({ nivel: "alta", texto: "80" });
    expect(clasificarPuntuacion(95)).toEqual({ nivel: "alta", texto: "95" });
    expect(clasificarPuntuacion(79)).toEqual({ nivel: "media", texto: "79" });
    expect(clasificarPuntuacion(50)).toEqual({ nivel: "media", texto: "50" });
    expect(clasificarPuntuacion(49)).toEqual({ nivel: "baja", texto: "49" });
    expect(clasificarPuntuacion(0)).toEqual({ nivel: "baja", texto: "0" });
  });
});

describe("etiquetaEstado", () => {
  it("devuelve etiquetas legibles en espanol para todos los estados", () => {
    expect(etiquetaEstado("nueva")).toBe("Nueva");
    expect(etiquetaEstado("interesa")).toBe("Interesa");
    expect(etiquetaEstado("aplicada")).toBe("Aplicada");
    expect(etiquetaEstado("entrevista")).toBe("Entrevista");
    expect(etiquetaEstado("descartada")).toBe("Descartada");
  });
});
