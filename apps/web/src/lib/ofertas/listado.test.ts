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
  etiquetaOrden,
  etiquetaZona,
  formatearSueldoEstructurado,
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
      orden: "puntuacion",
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
      orden: "puntuacion",
      pagina: 3,
    });

    expect(parsearFiltrosOfertas({ estado: ESTADO_FILTRO_TODAS })).toEqual({
      estado: "todas",
      q: "",
      orden: "puntuacion",
      pagina: 1,
    });

    expect(parsearFiltrosOfertas({ estado: "descartada" })).toEqual({
      estado: "descartada",
      q: "",
      orden: "puntuacion",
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
      orden: "puntuacion",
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
      orden: "puntuacion",
    });
    expect(construirFiltroConsultaOfertas({ estado: "descartada", q: "devops" })).toEqual({
      estado: "descartada",
      busqueda: "devops",
      orden: "puntuacion",
    });
    expect(construirFiltroConsultaOfertas({ estado: "todas", q: "cloud" })).toEqual({
      incluirDescartadas: true,
      busqueda: "cloud",
      orden: "puntuacion",
    });
    expect(construirFiltroConsultaOfertas({ estado: "todas", q: "" })).toEqual({
      incluirDescartadas: true,
      busqueda: undefined,
      orden: "puntuacion",
    });
  });
});

describe("estado rechazada_por_agente en el listado", () => {
  it("parsearFiltrosOfertas acepta el estado y lo devuelve tal cual", () => {
    expect(parsearFiltrosOfertas({ estado: "rechazada_por_agente" })).toEqual({
      estado: "rechazada_por_agente",
      q: "",
      orden: "puntuacion",
      pagina: 1,
    });
  });

  it("construirFiltroConsultaOfertas pasa el estado a la consulta de BD sin incluir descartadas", () => {
    expect(construirFiltroConsultaOfertas({ estado: "rechazada_por_agente", q: "" })).toEqual({
      estado: "rechazada_por_agente",
      busqueda: undefined,
      orden: "puntuacion",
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

const ZONAS_ESPERADAS = [
  "granada",
  "andalucia",
  "espana",
  "europa",
  "remoto_espana",
  "remoto_europa",
  "remoto_global",
  "fuera_de_europa",
  "remoto_fuera_de_europa",
] as const;

describe("zona, sueldo minimo y orden en el listado", () => {
  it("parsea todas las zonas validas y trata desconocidas, vacias, arrays y ausencia como sin filtro", () => {
    for (const zona of ZONAS_ESPERADAS) {
      expect(parsearFiltrosOfertas({ zona }).zona).toBe(zona);
    }
    expect(parsearFiltrosOfertas({ zona: "madrid" }).zona).toBeUndefined();
    expect(parsearFiltrosOfertas({ zona: "" }).zona).toBeUndefined();
    expect(parsearFiltrosOfertas({ zona: ["granada"] }).zona).toBeUndefined();
    expect(parsearFiltrosOfertas({}).zona).toBeUndefined();
  });

  it("parsea sueldo minimo como entero entre 1 y 10000000 en los bordes", () => {
    expect(parsearFiltrosOfertas({ sueldo: "1" })).toMatchObject({ sueldoMinimo: 1 });
    expect(parsearFiltrosOfertas({ sueldo: "40000" })).toMatchObject({ sueldoMinimo: 40000 });
    expect(parsearFiltrosOfertas({ sueldo: "10000000" })).toMatchObject({
      sueldoMinimo: 10000000,
    });
  });

  it("descarta sueldo minimo no numerico, negativo, cero, decimal, fuera de rango, exponencial o array", () => {
    const invalidos = ["abc", "-5", "0", "1.5", "10000001", "1e4", "", "  "];
    for (const sueldo of invalidos) {
      expect(parsearFiltrosOfertas({ sueldo }).sueldoMinimo, `sueldo=${sueldo}`).toBeUndefined();
    }
    expect(parsearFiltrosOfertas({ sueldo: ["40000"] }).sueldoMinimo).toBeUndefined();
    expect(parsearFiltrosOfertas({}).sueldoMinimo).toBeUndefined();
  });

  it("parsea los ordenes validos y usa 'puntuacion' cuando falta, es desconocido o es array", () => {
    expect(parsearFiltrosOfertas({ orden: "sueldo" })).toMatchObject({ orden: "sueldo" });
    expect(parsearFiltrosOfertas({ orden: "zona" })).toMatchObject({ orden: "zona" });
    expect(parsearFiltrosOfertas({ orden: "modalidad" })).toMatchObject({ orden: "modalidad" });
    expect(parsearFiltrosOfertas({ orden: "puntuacion" })).toMatchObject({ orden: "puntuacion" });
    expect(parsearFiltrosOfertas({ orden: "inventado" })).toMatchObject({ orden: "puntuacion" });
    expect(parsearFiltrosOfertas({ orden: ["sueldo"] })).toMatchObject({ orden: "puntuacion" });
    expect(parsearFiltrosOfertas({})).toMatchObject({ orden: "puntuacion" });
  });

  it("construirFiltroConsultaOfertas pasa zona, sueldo minimo y orden, con o sin 'todas'", () => {
    expect(
      construirFiltroConsultaOfertas({
        estado: undefined,
        q: "",
        zona: "granada",
        sueldoMinimo: 40000,
        orden: "sueldo",
      }),
    ).toMatchObject({ zona: "granada", sueldoMinimo: 40000, orden: "sueldo" });
    expect(
      construirFiltroConsultaOfertas({
        estado: "todas",
        q: "",
        zona: "europa",
        sueldoMinimo: 30000,
        orden: "zona",
      }),
    ).toMatchObject({
      incluirDescartadas: true,
      zona: "europa",
      sueldoMinimo: 30000,
      orden: "zona",
    });
  });

  it("emite zona y sueldo en la URL y omite orden cuando es puntuacion", () => {
    expect(construirUrlOfertas({ zona: "granada" })).toBe("/ofertas?zona=granada");
    expect(construirUrlOfertas({ sueldoMinimo: 40000 })).toBe("/ofertas?sueldo=40000");
    expect(construirUrlOfertas({ orden: "sueldo" })).toBe("/ofertas?orden=sueldo");
    expect(construirUrlOfertas({ orden: "puntuacion" })).toBe("/ofertas");
    expect(construirUrlOfertas({ orden: "puntuacion", sueldoMinimo: 1 })).toBe(
      "/ofertas?sueldo=1",
    );
  });

  it("ordena las claves de la URL como estado, q, modalidad, zona, sueldo, orden, pagina", () => {
    expect(
      construirUrlOfertas({
        pagina: 2,
        orden: "modalidad",
        sueldoMinimo: 40000,
        zona: "granada",
        modalidad: "remoto",
        q: "sre",
        estado: "interesa",
      }),
    ).toBe("/ofertas?estado=interesa&q=sre&modalidad=remoto&zona=granada&sueldo=40000&orden=modalidad&pagina=2");
  });
});

describe("etiquetaZona, etiquetaOrden y formatearSueldoEstructurado", () => {
  it.each([
    ["granada", "Granada"],
    ["andalucia", "Andalucia"],
    ["espana", "Espana"],
    ["europa", "Europa"],
    ["remoto_espana", "Remoto desde Espana"],
    ["remoto_europa", "Remoto desde Europa"],
    ["remoto_global", "Remoto global"],
    ["fuera_de_europa", "Fuera de Europa"],
    ["remoto_fuera_de_europa", "Remoto fuera de Europa"],
  ])("etiquetaZona(%s) devuelve %s", (zona, etiqueta) => {
    expect(etiquetaZona(zona)).toBe(etiqueta);
  });

  it("etiquetaZona devuelve null para null y para valores desconocidos", () => {
    expect(etiquetaZona(null)).toBeNull();
    expect(etiquetaZona("madrid")).toBeNull();
    expect(etiquetaZona("")).toBeNull();
  });

  it("etiquetaOrden devuelve la etiqueta de cada orden", () => {
    expect(etiquetaOrden("puntuacion")).toBe("Puntuacion");
    expect(etiquetaOrden("sueldo")).toBe("Sueldo");
    expect(etiquetaOrden("zona")).toBe("Zona");
    expect(etiquetaOrden("modalidad")).toBe("Modalidad");
  });

  it("formatea un rango anual con separador de millar y moneda y periodo", () => {
    expect(
      formatearSueldoEstructurado({
        sueldoMin: 40000,
        sueldoMax: 50000,
        sueldoMoneda: "EUR",
        sueldoPeriodo: "ano",
      }),
    ).toBe("40.000-50.000 EUR/ano");
  });

  it("con minimo igual al maximo muestra una sola cifra", () => {
    expect(
      formatearSueldoEstructurado({
        sueldoMin: 45000,
        sueldoMax: 45000,
        sueldoMoneda: "EUR",
        sueldoPeriodo: "ano",
      }),
    ).toBe("45.000 EUR/ano");
  });

  it("con solo minimo o solo maximo muestra esa cifra", () => {
    expect(
      formatearSueldoEstructurado({
        sueldoMin: 40000,
        sueldoMax: null,
        sueldoMoneda: "EUR",
        sueldoPeriodo: "ano",
      }),
    ).toBe("40.000 EUR/ano");
    expect(
      formatearSueldoEstructurado({
        sueldoMin: null,
        sueldoMax: 50000,
        sueldoMoneda: "EUR",
        sueldoPeriodo: "ano",
      }),
    ).toBe("50.000 EUR/ano");
  });

  it("formatea cifras de siete digitos con separadores de millar", () => {
    expect(
      formatearSueldoEstructurado({
        sueldoMin: 1200000,
        sueldoMax: null,
        sueldoMoneda: "EUR",
        sueldoPeriodo: "ano",
      }),
    ).toBe("1.200.000 EUR/ano");
  });

  it("devuelve null cuando el minimo y el maximo son null, aunque haya moneda y periodo", () => {
    expect(
      formatearSueldoEstructurado({
        sueldoMin: null,
        sueldoMax: null,
        sueldoMoneda: "EUR",
        sueldoPeriodo: "ano",
      }),
    ).toBeNull();
  });

  it("sin moneda no muestra moneda y sin periodo no muestra el sufijo de periodo", () => {
    expect(
      formatearSueldoEstructurado({
        sueldoMin: 40000,
        sueldoMax: 50000,
        sueldoMoneda: null,
        sueldoPeriodo: "ano",
      }),
    ).toBe("40.000-50.000/ano");
    expect(
      formatearSueldoEstructurado({
        sueldoMin: 40000,
        sueldoMax: 50000,
        sueldoMoneda: "EUR",
        sueldoPeriodo: null,
      }),
    ).toBe("40.000-50.000 EUR");
  });

  it.each([
    ["ano", "EUR/ano"],
    ["mes", "EUR/mes"],
    ["dia", "EUR/dia"],
    ["hora", "EUR/hora"],
  ])("etiqueta el periodo '%s' como %s", (periodo, esperado) => {
    expect(
      formatearSueldoEstructurado({
        sueldoMin: 20,
        sueldoMax: 30,
        sueldoMoneda: "EUR",
        sueldoPeriodo: periodo,
      }),
    ).toBe(`20-30 ${esperado}`);
  });
});
