import { describe, expect, it } from "vitest";
import {
  clasificarPuntuacion,
  construirFiltroConsultaOfertas,
  construirUrlOfertas,
  ESTADO_FILTRO_TODAS,
  etiquetaEstado,
  etiquetaFiltroEstado,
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

  it("valida estado concreto, 'todas' y 'descartada', recorta q y parsea pagina positiva", () => {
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

    expect(parsearFiltrosOfertas({ estado: ESTADO_FILTRO_TODAS })).toEqual({
      estado: "todas",
      q: "",
      pagina: 1,
    });

    expect(parsearFiltrosOfertas({ estado: "descartada" })).toEqual({
      estado: "descartada",
      q: "",
      pagina: 1,
    });
  });

  it("ignora estados no validos, vacios, arrays y paginas no validas", () => {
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

    expect(parsearFiltrosOfertas({ estado: "" }).estado).toBeUndefined();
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
    expect(construirUrlOfertas({ estado: undefined, pagina: 1, q: "   " })).toBe("/ofertas");
  });

  it("no anade estado por defecto a la URL al paginar o buscar", () => {
    expect(construirUrlOfertas({ q: "devops", pagina: 2 })).toBe("/ofertas?q=devops&pagina=2");
    expect(construirUrlOfertas({ pagina: 3 })).toBe("/ofertas?pagina=3");
  });

  it("mantiene estado concreto, 'todas', q y pagina en la URL", () => {
    expect(
      construirUrlOfertas({ estado: "aplicada", q: "cloud aws", pagina: 2 }),
    ).toBe("/ofertas?estado=aplicada&q=cloud+aws&pagina=2");
    expect(
      construirUrlOfertas({ estado: "todas", q: "sre", pagina: 2 }),
    ).toBe("/ofertas?estado=todas&q=sre&pagina=2");
    expect(construirUrlOfertas({ estado: "descartada" })).toBe("/ofertas?estado=descartada");
  });

  it("omite pagina cuando es 1", () => {
    expect(construirUrlOfertas({ estado: "interesa", q: "sre", pagina: 1 })).toBe(
      "/ofertas?estado=interesa&q=sre",
    );
    expect(construirUrlOfertas({ estado: "todas", pagina: 1 })).toBe("/ofertas?estado=todas");
  });
});

describe("construirFiltroConsultaOfertas", () => {
  it("traduce el valor por defecto, estados concretos y 'todas' para la consulta de BD", () => {
    expect(construirFiltroConsultaOfertas({ estado: undefined, q: "" })).toEqual({
      estado: undefined,
      busqueda: undefined,
    });
    expect(construirFiltroConsultaOfertas({ estado: "descartada", q: "devops" })).toEqual({
      estado: "descartada",
      busqueda: "devops",
    });
    expect(construirFiltroConsultaOfertas({ estado: "todas", q: "cloud" })).toEqual({
      incluirDescartadas: true,
      busqueda: "cloud",
    });
    expect(construirFiltroConsultaOfertas({ estado: "todas", q: "" })).toEqual({
      incluirDescartadas: true,
      busqueda: undefined,
    });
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

describe("etiquetaEstado y etiquetaFiltroEstado", () => {
  it("devuelve etiquetas legibles en espanol para todos los estados y el filtro 'todas'", () => {
    expect(etiquetaEstado("nueva")).toBe("Nueva");
    expect(etiquetaEstado("interesa")).toBe("Interesa");
    expect(etiquetaEstado("aplicada")).toBe("Aplicada");
    expect(etiquetaEstado("entrevista")).toBe("Entrevista");
    expect(etiquetaEstado("descartada")).toBe("Descartada");
    expect(etiquetaFiltroEstado("descartada")).toBe("Descartada");
    expect(etiquetaFiltroEstado("todas")).toBe("Todas incluidas descartadas");
  });
});
