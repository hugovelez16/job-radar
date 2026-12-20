import { describe, expect, it } from "vitest";
import {
  acortarResumen,
  clasificarPuntuacion,
  construirFiltroConsultaOfertas,
  construirUrlOfertas,
  ESTADO_FILTRO_TODAS,
  etiquetaEstado,
  etiquetaFiltroEstado,
  etiquetaModalidad,
  parsearFiltrosOfertas,
} from "./listado";

describe("acortarResumen", () => {
  it.each([
    ["null", null],
    ["vacio", ""],
    ["solo espacios y saltos de linea", " \n\t  "],
  ])("con resumen %s devuelve null", (_nombre, resumen) => {
    expect(acortarResumen(resumen)).toBeNull();
  });

  it("devuelve el texto tal cual si cabe en el maximo", () => {
    expect(acortarResumen("Ingeniero backend en Madrid.")).toBe("Ingeniero backend en Madrid.");
  });

  it("colapsa espacios y saltos de linea en un solo espacio y recorta los extremos", () => {
    expect(acortarResumen("  Linea uno.\n\n  Linea   dos.\t Fin.  ")).toBe(
      "Linea uno. Linea dos. Fin.",
    );
  });

  it("acepta exactamente 140 caracteres sin cortar", () => {
    const texto = "a".repeat(140);

    expect(acortarResumen(texto)).toBe(texto);
  });

  it("con 141 caracteres corta en el ultimo espacio de la segunda mitad y anade '...'", () => {
    const texto = `${"a".repeat(130)} ${"b".repeat(10)}`;

    expect(acortarResumen(texto)).toBe(`${"a".repeat(130)}...`);
  });

  it("si el ultimo espacio cae en la primera mitad corta duro y el total no supera el maximo", () => {
    const texto = `${"a".repeat(10)} ${"b".repeat(200)}`;

    const resultado = acortarResumen(texto);

    expect(resultado).toBe(`${"a".repeat(10)} ${"b".repeat(126)}...`);
    expect(Array.from(resultado ?? "")).toHaveLength(140);
  });

  it("respeta un maximo explicito", () => {
    expect(acortarResumen("uno dos tres cuatro", 12)).toBe("uno dos...");
  });

  it("el resultado nunca supera el maximo y termina en '...' cuando corta", () => {
    const texto = "palabra ".repeat(80).trim();

    const resultado = acortarResumen(texto) ?? "";

    expect(Array.from(resultado).length).toBeLessThanOrEqual(140);
    expect(resultado.endsWith("...")).toBe(true);
  });

  it("no parte un par sustituto (emoji) al cortar", () => {
    const emoji = "\u{1F600}";
    const texto = `${"a".repeat(136)}${emoji}${"b".repeat(20)}`;

    const resultado = acortarResumen(texto);

    expect(resultado).toBe(`${"a".repeat(136)}${emoji}...`);
  });
});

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

describe("estado rechazada_por_agente en el listado", () => {
  it("parsearFiltrosOfertas acepta el estado y lo devuelve tal cual", () => {
    expect(parsearFiltrosOfertas({ estado: "rechazada_por_agente" })).toEqual({
      estado: "rechazada_por_agente",
      q: "",
      pagina: 1,
    });
  });

  it("construirFiltroConsultaOfertas pasa el estado a la consulta de BD sin incluir descartadas", () => {
    expect(construirFiltroConsultaOfertas({ estado: "rechazada_por_agente", q: "" })).toEqual({
      estado: "rechazada_por_agente",
      busqueda: undefined,
    });
  });

  it("construirUrlOfertas conserva el estado en la URL", () => {
    expect(construirUrlOfertas({ estado: "rechazada_por_agente" })).toContain(
      "estado=rechazada_por_agente",
    );
  });
});

describe("modalidad en el listado", () => {
  it("parsea modalidades validas y trata 'todas', vacio, arrays y desconocidas como sin filtro", () => {
    expect(parsearFiltrosOfertas({ modalidad: "remoto" }).modalidad).toBe("remoto");
    expect(parsearFiltrosOfertas({ modalidad: "hibrido" }).modalidad).toBe("hibrido");
    expect(parsearFiltrosOfertas({ modalidad: "presencial" }).modalidad).toBe("presencial");
    expect(parsearFiltrosOfertas({ modalidad: "todas" }).modalidad).toBeUndefined();
    expect(parsearFiltrosOfertas({ modalidad: "desconocida" }).modalidad).toBeUndefined();
    expect(parsearFiltrosOfertas({ modalidad: "otra" }).modalidad).toBeUndefined();
    expect(parsearFiltrosOfertas({ modalidad: "" }).modalidad).toBeUndefined();
    expect(parsearFiltrosOfertas({ modalidad: ["remoto"] }).modalidad).toBeUndefined();
    expect(parsearFiltrosOfertas({}).modalidad).toBeUndefined();
  });

  it("pasa la modalidad a la consulta", () => {
    expect(
      construirFiltroConsultaOfertas({ estado: undefined, q: "", modalidad: "remoto" }),
    ).toMatchObject({ modalidad: "remoto" });
    expect(
      construirFiltroConsultaOfertas({ estado: "todas", q: "sre", modalidad: "hibrido" }),
    ).toMatchObject({ incluirDescartadas: true, busqueda: "sre", modalidad: "hibrido" });
    expect(construirFiltroConsultaOfertas({ estado: undefined, q: "" }).modalidad).toBeUndefined();
  });

  it("emite modalidad en la URL conservando estado, q y pagina", () => {
    expect(construirUrlOfertas({ modalidad: "remoto" })).toBe("/ofertas?modalidad=remoto");
    expect(
      construirUrlOfertas({ estado: "interesa", q: "sre", modalidad: "presencial", pagina: 2 }),
    ).toBe("/ofertas?estado=interesa&q=sre&modalidad=presencial&pagina=2");
    expect(construirUrlOfertas({ estado: "interesa" })).toBe("/ofertas?estado=interesa");
  });

  it("etiquetaModalidad devuelve texto legible y null para desconocida", () => {
    expect(etiquetaModalidad("remoto")).toBe("Remoto");
    expect(etiquetaModalidad("hibrido")).toBe("Hibrido");
    expect(etiquetaModalidad("presencial")).toBe("Presencial");
    expect(etiquetaModalidad("desconocida")).toBeNull();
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
    expect(etiquetaFiltroEstado("todas")).toBe("Todas incluidas descartadas y rechazadas");
    expect(etiquetaEstado("rechazada_por_agente")).toBe("Rechazada por el agente");
    expect(etiquetaFiltroEstado("rechazada_por_agente")).toBe("Rechazada por el agente");
  });
});
