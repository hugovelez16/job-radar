// @vitest-environment jsdom
import type {
  DesglosePuntuacion,
  DetalleOferta as DatosDetalleOferta,
  FichaExtraccion,
} from "@job-radar/db";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DetalleOferta } from "./detalle-oferta";
import estilos from "./detalle-oferta.module.css";

// Desglose de ejemplo: los pesos suman 100 y el total cuadra con puntos menos penalizaciones.
const DESGLOSE_PRUEBA: DesglosePuntuacion = {
  version: 1,
  prioridad: "sueldo",
  variables: [
    { variable: "puesto", peso: 25, factor: 0.53, puntos: 13.25, detalle: "aceptable" },
    { variable: "aprendizaje", peso: 15, factor: 1, puntos: 15, detalle: "alto" },
    { variable: "ubicacion", peso: 20, factor: 1, puntos: 20, detalle: "granada" },
    { variable: "ambitos", peso: 5, factor: 0, puntos: 0, detalle: "ninguno" },
    { variable: "sueldo", peso: 15, factor: 0.5, puntos: 7.5, detalle: "medio 42500 EUR" },
    { variable: "tipo_empresa", peso: 10, factor: 1, puntos: 10, detalle: "preferida" },
    { variable: "contrato", peso: 5, factor: 0.5, puntos: 2.5, detalle: "temporal" },
    { variable: "experiencia", peso: 5, factor: 1, puntos: 5, detalle: "no indica" },
  ],
  penalizaciones: [{ variable: "huso_no_compatible", puntos: 20, detalle: "no_compatible" }],
  total: 53,
};

function ofertaDePrueba(
  sobrescribe: Partial<DatosDetalleOferta> = {},
): DatosDetalleOferta {
  return {
    id: 42,
    titulo: "Ingeniero backend",
    empresa: "Acme",
    ubicacion: "Madrid",
    sueldo: "45.000 EUR",
    url: "https://example.com/ofertas/42",
    texto: "Descripcion de prueba",
    primeraVez: new Date("2026-01-10T09:00:00Z"),
    ultimaVez: new Date("2026-02-10T09:00:00Z"),
    desaparecida: false,
    estado: "nueva",
    notas: null,
    puntuacion: 72,
    motivo: "Encaja con el perfil",
    modelo: null,
    desglose: null,
    modalidad: "desconocida",
    resumen: null,
    estadoExtraccion: null,
    ficha: null,
    motivoDescarte: null,
    ...sobrescribe,
  };
}

// Ficha completa de ejemplo; los tests sobrescriben solo los campos que necesitan.
function fichaDePrueba(sobrescribe: Partial<FichaExtraccion> = {}): FichaExtraccion {
  return {
    extraidaEn: new Date("2026-02-11T10:00:00Z"),
    modelo: "modelo-prueba",
    zonaUbicacion: "granada",
    ubicacionNormalizada: "Granada, Andalucia, Espana",
    modalidad: "hibrido",
    sueldoMin: 40000,
    sueldoMax: 50000,
    sueldoMoneda: "EUR",
    sueldoPeriodo: "ano",
    experienciaAnosMin: 2,
    experienciaAnosMax: 4,
    contrato: "indefinido",
    idiomas: [{ idioma: "en", nivel: "avanzado", obligatorio: true }],
    requisitosObligatorios: ["Node.js"],
    requisitosDeseables: ["Kubernetes"],
    evidencias: {
      ubicacion: "Oficinas en Granada",
      modalidad: "hibrido dos dias por semana",
      sueldo: "40.000-50.000 EUR brutos",
      experiencia: "entre 2 y 4 anos",
      idiomas: "ingles avanzado",
      contrato: "contrato indefinido",
      requisitos: "Node.js imprescindible",
    },
    ...sobrescribe,
  };
}

// Devuelve las filas <tr> del HTML que contienen el texto indicado.
function filasCon(html: string, texto: string): string[] {
  return (html.match(/<tr\b[\s\S]*?<\/tr>/g) ?? []).filter((fila) => fila.includes(texto));
}

function render(props: { oferta: DatosDetalleOferta; error?: string }): string {
  return renderToStaticMarkup(<DetalleOferta {...props} />);
}

// Devuelve todas las etiquetas de apertura <a ...> del HTML.
function etiquetasA(html: string): string[] {
  return html.match(/<a\b[^>]*>/g) ?? [];
}

interface OpcionRadio {
  valor: string;
  etiqueta: string;
  marcado: boolean;
}

// Opciones del selector con nombre `name` en el markup de servidor (un radio por opcion dentro de su label).
function opcionesRadio(html: string, name: string): OpcionRadio[] {
  return (html.match(/<label\b[^>]*>[\s\S]*?<\/label>/g) ?? []).flatMap((bloque) => {
    const entrada = bloque.match(/<input\b[^>]*>/)?.[0] ?? "";
    if (!/\btype="radio"/.test(entrada) || !new RegExp(`\\bname="${name}"`).test(entrada)) {
      return [];
    }
    return [
      {
        valor: entrada.match(/\bvalue="([^"]*)"/)?.[1] ?? "",
        etiqueta: bloque.replace(/<input\b[^>]*>/, "").replace(/<[^>]+>/g, "").trim(),
        marcado: /\schecked(?:=""|[\s/>])/.test(entrada),
      },
    ];
  });
}

describe("DetalleOferta modalidad", () => {
  it("muestra la modalidad junto a la ubicacion y nada si es desconocida", () => {
    expect(render({ oferta: ofertaDePrueba({ modalidad: "remoto" }) })).toContain("Remoto");
    expect(render({ oferta: ofertaDePrueba({ modalidad: "hibrido" }) })).toContain("Hibrido");
    expect(render({ oferta: ofertaDePrueba({ modalidad: "presencial" }) })).toContain(
      "Presencial",
    );
    const html = render({ oferta: ofertaDePrueba({ modalidad: "desconocida" }) });
    expect(html).not.toMatch(/Remoto|Hibrido|Presencial|desconocida/);
  });
});

describe("DetalleOferta", () => {
  it("escapa el texto de la oferta y no deja etiquetas script en el HTML", () => {
    const html = render({
      oferta: ofertaDePrueba({ texto: "<script>alert(1)</script>" }),
    });

    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<script");
  });

  it("estructura la descripcion con h3, ul y li y sin pre", () => {
    const html = render({
      oferta: ofertaDePrueba({
        texto: "Somos un equipo.\nRequisitos:\n- Python\n  - SQL\n- Docker",
      }),
    });

    expect(html).toMatch(/<h3\b[^>]*>Requisitos<\/h3>/);
    expect(html).toContain("<ul>");
    expect(html).toMatch(/<li>Python<ul><li>SQL<\/li><\/ul><\/li>/);
    expect(html).toContain("<li>Docker</li>");
    expect(html).not.toContain("<pre");
  });

  it("muestra 'Sin descripcion.' si el texto esta vacio", () => {
    const html = render({ oferta: ofertaDePrueba({ texto: "  " }) });

    expect(html).toContain("<p>Sin descripcion.</p>");
  });

  it("muestra titulo, empresa, puntuacion y motivo", () => {
    const html = render({
      oferta: ofertaDePrueba({
        titulo: "Ingeniero de datos",
        empresa: "Globex",
        puntuacion: 88,
        motivo: "Buen encaje con el stack",
      }),
    });

    expect(html).toContain("Ingeniero de datos");
    expect(html).toContain("Globex");
    expect(html).toContain("88");
    expect(html).toContain("Buen encaje con el stack");
  });

  it("enlaza el original con rel seguro cuando la url es https", () => {
    const html = render({
      oferta: ofertaDePrueba({ url: "https://example.com/ofertas/42" }),
    });

    const enlace = etiquetasA(html).find((etiqueta) =>
      etiqueta.includes('href="https://example.com/ofertas/42"'),
    );
    expect(enlace).toBeDefined();
    expect(enlace).toContain('rel="noopener noreferrer"');
  });

  it("enlaza el original cuando la url es http", () => {
    const html = render({
      oferta: ofertaDePrueba({ url: "http://example.com/ofertas/42" }),
    });

    expect(html).toContain('href="http://example.com/ofertas/42"');
  });

  it("no pinta ningun enlace si la url no empieza por http:// o https://", () => {
    const html = render({
      oferta: ofertaDePrueba({ url: "javascript:alert(1)" }),
    });

    expect(etiquetasA(html)).toEqual([]);
    expect(html).not.toContain("javascript:");
  });

  it("pinta un formulario POST a /api/ofertas/<id>", () => {
    const html = render({ oferta: ofertaDePrueba({ id: 42 }) });

    const formulario = html.match(/<form\b[^>]*>/)?.[0] ?? "";
    expect(formulario).toContain('method="POST"');
    expect(formulario).toContain('action="/api/ofertas/42"');
  });

  it("pinta un selector 'estado' con los 5 estados manuales (sin rechazada_por_agente) y marca el actual", () => {
    const html = render({ oferta: ofertaDePrueba({ estado: "aplicada" }) });

    expect(html).not.toMatch(/<select\b/);
    const opciones = opcionesRadio(html, "estado");
    expect(opciones).toHaveLength(5);
    for (const valor of ["nueva", "interesa", "aplicada", "entrevista", "descartada"]) {
      expect(opciones.some((opcion) => opcion.valor === valor)).toBe(true);
    }
    expect(opciones.some((opcion) => opcion.valor === "rechazada_por_agente")).toBe(false);
    const seleccionada = opciones.filter((opcion) => opcion.marcado);
    expect(seleccionada).toHaveLength(1);
    expect(seleccionada[0]?.valor).toBe("aplicada");
    expect(html).toMatch(/<summary\b[^>]*id="estado"[^>]*>Aplicada<\/summary>/);
  });

  it("si la oferta esta rechazada_por_agente mantiene la insignia y el boton Pasar a nueva sin ofrecerla en el select", () => {
    const html = render({ oferta: ofertaDePrueba({ estado: "rechazada_por_agente" }) });

    expect(html).toContain('data-estado="rechazada_por_agente"');
    expect(html).toContain("Rechazada por el agente");
    expect(html).toContain("Pasar a nueva");
    const opciones = opcionesRadio(html, "estado");
    expect(opciones.some((opcion) => opcion.valor === "rechazada_por_agente")).toBe(false);
    const seleccionada = opciones.filter((opcion) => opcion.marcado);
    expect(seleccionada).toHaveLength(1);
    expect(seleccionada[0]?.valor).toBe("nueva");
  });

  it("pinta un textarea 'nota' sin la linea de CV y un input de fecha 'cvEnviado' con sus valores", () => {
    const html = render({
      oferta: ofertaDePrueba({ notas: "CV enviado: 2026-03-05\nHablado con RRHH" }),
    });

    expect(html).toMatch(/<textarea\b[^>]*name="nota"/);
    expect(html).toContain("Hablado con RRHH");
    expect(html).not.toContain("CV enviado: 2026-03-05");

    const entradaFecha = html.match(/<input\b[^>]*id="cvEnviado"[^>]*>/)?.[0] ?? "";
    expect(entradaFecha).toContain('type="date"');
    expect(entradaFecha).toContain('value="2026-03-05"');
  });

  it("muestra el mensaje de error en un p[role=alert] y lo escapa como texto de React", () => {
    const html = render({
      oferta: ofertaDePrueba(),
      error: "El estado no es valido <script>alert(1)</script>",
    });

    expect(html).toMatch(/<p\b[^>]*role="alert"[^>]*>El estado no es valido &lt;script&gt;alert\(1\)&lt;\/script&gt;<\/p>/);
    expect(html).not.toContain("<script>");
  });

  it("pinta botones rapidos para interesa, aplicada y descartada usando POST /api/ofertas/<id> y preservando notas", () => {
    const html = render({
      oferta: ofertaDePrueba({
        id: 42,
        estado: "interesa",
        notas: "CV enviado: 2026-03-05\nNota existente",
      }),
    });

    for (const estadoRapido of ["interesa", "aplicada", "descartada"]) {
      expect(html).toContain(`name="estado" value="${estadoRapido}"`);
    }

    const formularios = html.match(/<form\b[^>]*>[\s\S]*?<\/form>/g) ?? [];
    expect(formularios.length).toBeGreaterThanOrEqual(4);

    const formAplicada = formularios.find((f) => f.includes('value="aplicada"'));
    expect(formAplicada).toBeDefined();
    expect(formAplicada).toContain('method="POST"');
    expect(formAplicada).toContain('action="/api/ofertas/42"');
    expect(formAplicada).toContain('name="cvEnviado" value="2026-03-05"');
    expect(formAplicada).toContain('name="nota" value="Nota existente"');

    const formInteresa = formularios.find((f) => f.includes('value="interesa"'));
    expect(formInteresa).toContain('aria-pressed="true"');
  });
});

describe("DetalleOferta - resumen", () => {
  it("con resumen muestra un h2 'Resumen' enlazado con aria-labelledby y el texto del resumen", () => {
    const html = render({
      oferta: ofertaDePrueba({ resumen: "Backend en Node.js para una fintech en Madrid." }),
    });

    expect(html).toMatch(/<section[^>]*aria-labelledby="resumen-titulo"/);
    expect(html).toMatch(/<h2 id="resumen-titulo"[^>]*>Resumen<\/h2>/);
    expect(html).toContain("Backend en Node.js para una fintech en Madrid.");
  });

  it("muestra el resumen antes de la seccion de descripcion", () => {
    const html = render({
      oferta: ofertaDePrueba({ resumen: "Resumen de prueba." }),
    });

    const posicionResumen = html.indexOf('id="resumen-titulo"');
    const posicionDescripcion = html.indexOf('id="descripcion-titulo"');
    expect(posicionResumen).toBeGreaterThan(-1);
    expect(posicionDescripcion).toBeGreaterThan(-1);
    expect(posicionResumen).toBeLessThan(posicionDescripcion);
  });

  it("escapa el resumen: una etiqueta o un atributo se ven como texto y no crean elementos", () => {
    const html = render({
      oferta: ofertaDePrueba({
        resumen: "<b>negrita</b> y <img src=x onerror=alert(1)>",
      }),
    });

    expect(html).toContain("&lt;b&gt;negrita&lt;/b&gt;");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(html).not.toMatch(/<b>|<img/);
  });

  it("con resumen null no muestra ninguna seccion de resumen y sigue mostrando la descripcion", () => {
    const html = render({ oferta: ofertaDePrueba({ resumen: null }) });

    expect(html).not.toContain("resumen-titulo");
    expect(html).not.toMatch(/<h2[^>]*>Resumen<\/h2>/);
    expect(html).toContain('id="descripcion-titulo"');
  });
});

describe("DetalleOferta - desglose de la puntuacion", () => {
  it("con desglose muestra el encabezado 'Desglose de la puntuacion'", () => {
    const html = render({ oferta: ofertaDePrueba({ desglose: DESGLOSE_PRUEBA }) });

    expect(html).toMatch(/<h2\b[^>]*>Desglose de la puntuacion<\/h2>/);
  });

  it("pinta una fila por variable con su etiqueta legible", () => {
    const html = render({ oferta: ofertaDePrueba({ desglose: DESGLOSE_PRUEBA }) });

    for (const etiqueta of [
      "Puesto",
      "Aprendizaje",
      "Ubicacion",
      "Ambitos",
      "Sueldo",
      "Tipo de empresa",
      "Contrato",
      "Experiencia",
    ]) {
      expect(filasCon(html, etiqueta), etiqueta).toHaveLength(1);
    }
    expect(html).not.toContain(">tipo_empresa<");
  });

  it("muestra el factor como porcentaje entero", () => {
    const html = render({ oferta: ofertaDePrueba({ desglose: DESGLOSE_PRUEBA }) });

    const filaPuesto = filasCon(html, "Puesto");
    expect(filaPuesto[0]).toContain("53 %");
    const filaSueldo = filasCon(html, "Sueldo");
    expect(filaSueldo[0]).toContain("50 %");
  });

  it("pinta la penalizacion 'Huso no compatible' con -20", () => {
    const html = render({ oferta: ofertaDePrueba({ desglose: DESGLOSE_PRUEBA }) });

    const filas = filasCon(html, "Huso no compatible");
    expect(filas).toHaveLength(1);
    expect(filas[0]).toContain("-20");
    expect(html).not.toContain("--20");
  });

  it("pinta una fila Total con el total del desglose", () => {
    const html = render({ oferta: ofertaDePrueba({ desglose: DESGLOSE_PRUEBA }) });

    const filas = filasCon(html, "Total");
    expect(filas).toHaveLength(1);
    expect(filas[0]).toContain(">53<");
  });

  it("muestra la clave tal cual cuando la penalizacion no tiene etiqueta conocida", () => {
    const html = render({
      oferta: ofertaDePrueba({
        desglose: {
          ...DESGLOSE_PRUEBA,
          penalizaciones: [{ variable: "otra_penalizacion", puntos: 5, detalle: "x" }],
        },
      }),
    });

    expect(filasCon(html, "otra_penalizacion")).toHaveLength(1);
  });

  it("con desglose null no muestra la seccion y sigue mostrando el motivo", () => {
    const html = render({ oferta: ofertaDePrueba({ desglose: null }) });

    expect(html).not.toContain("Desglose de la puntuacion");
    expect(filasCon(html, "Total")).toHaveLength(0);
    expect(html).toContain("Encaja con el perfil");
  });

  it("no muestra la seccion si las variables del desglose no son una lista", () => {
    const html = render({
      oferta: ofertaDePrueba({
        desglose: { ...DESGLOSE_PRUEBA, variables: null } as unknown as DesglosePuntuacion,
      }),
    });

    expect(html).not.toContain("Desglose de la puntuacion");
  });
});

// Monta el HTML estatico en un contenedor del DOM de jsdom para comprobar la estructura real.
function montarDom(oferta: DatosDetalleOferta): HTMLDivElement {
  const contenedor = document.createElement("div");
  contenedor.innerHTML = renderToStaticMarkup(<DetalleOferta oferta={oferta} />);
  return contenedor;
}

describe("DetalleOferta - maquetacion en columnas", () => {
  it("las tres tarjetas principales son hijos directos de columna-principal, en orden, y el aside no", () => {
    const contenedor = montarDom(
      ofertaDePrueba({ resumen: "Resumen de prueba.", desglose: DESGLOSE_PRUEBA }),
    );

    const columna = contenedor.querySelector('[data-testid="columna-principal"]');
    expect(columna).not.toBeNull();
    const hijos = Array.from(columna?.children ?? []);
    expect(hijos.map((hijo) => hijo.getAttribute("aria-labelledby"))).toEqual([
      "resumen-titulo",
      "descripcion-titulo",
      "desglose-titulo",
    ]);
    expect(hijos.every((hijo) => hijo.tagName === "SECTION")).toBe(true);

    const aside = contenedor.querySelector('aside[aria-labelledby="seguimiento-titulo"]');
    expect(aside).not.toBeNull();
    expect(columna?.contains(aside)).toBe(false);
  });

  it("el aside de seguimiento va despues de columna-principal en el orden del documento", () => {
    const contenedor = montarDom(
      ofertaDePrueba({ resumen: "Resumen de prueba.", desglose: DESGLOSE_PRUEBA }),
    );

    const columna = contenedor.querySelector('[data-testid="columna-principal"]');
    const aside = contenedor.querySelector('aside[aria-labelledby="seguimiento-titulo"]');
    expect(columna).not.toBeNull();
    expect(aside).not.toBeNull();
    const posicion = columna?.compareDocumentPosition(aside as Node);
    expect(posicion! & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("el cuerpo de la descripcion es una region enfocable con nombre y contiene el texto completo", () => {
    const parrafos = Array.from(
      { length: 200 },
      (_, indice) => `Parrafo ${indice + 1} de la descripcion.`,
    );
    const contenedor = montarDom(ofertaDePrueba({ texto: parrafos.join("\n\n") }));

    const seccion = contenedor.querySelector('section[aria-labelledby="descripcion-titulo"]');
    const region = contenedor.querySelector('[data-testid="descripcion-scroll"]');
    expect(region).not.toBeNull();
    expect(seccion?.contains(region)).toBe(true);
    expect(region?.getAttribute("role")).toBe("region");
    expect(region?.getAttribute("aria-label")).toBe("Descripcion completa de la oferta");
    expect((region as HTMLElement).tabIndex).toBe(0);

    const textoRegion = region?.textContent ?? "";
    for (const parrafo of parrafos) {
      expect(textoRegion).toContain(parrafo);
    }
  });

  it("sin resumen, columna-principal empieza por la descripcion", () => {
    const contenedor = montarDom(ofertaDePrueba({ resumen: null, desglose: null }));

    const columna = contenedor.querySelector('[data-testid="columna-principal"]');
    expect(columna).not.toBeNull();
    expect(columna?.children[0]?.getAttribute("aria-labelledby")).toBe("descripcion-titulo");
    expect(contenedor.querySelector("#resumen-titulo")).toBeNull();
  });
});

// Localiza la seccion cuyo encabezado (referenciado por aria-labelledby) es "Ficha estructurada".
function seccionFicha(contenedor: HTMLElement): HTMLElement | null {
  const secciones = Array.from(contenedor.querySelectorAll("section"));
  return (
    secciones.find((seccion) => {
      const id = seccion.getAttribute("aria-labelledby");
      return (
        id !== null &&
        contenedor.querySelector(`[id="${id}"]`)?.textContent === "Ficha estructurada"
      );
    }) ?? null
  );
}

function seccionDeFicha(ficha: FichaExtraccion): HTMLElement {
  const seccion = seccionFicha(montarDom(ofertaDePrueba({ ficha, estadoExtraccion: "extraida" })));
  if (seccion === null) {
    throw new Error("No se pinta la seccion Ficha estructurada");
  }
  return seccion;
}

// Texto de un elemento sin las citas (blockquote) que cuelgan de el.
function textoPropio(elemento: Element): string {
  const clon = elemento.cloneNode(true) as Element;
  clon.querySelectorAll("blockquote").forEach((cita) => cita.remove());
  return (clon.textContent ?? "").trim();
}

function etiquetasDt(seccion: HTMLElement): string[] {
  return Array.from(seccion.querySelectorAll("dt")).map((dt) => dt.textContent ?? "");
}

// Valor (dd) de la fila con esa etiqueta; devuelve un marcador si la fila no existe.
function valorFichaTexto(seccion: HTMLElement, etiqueta: string): string {
  const dt = Array.from(seccion.querySelectorAll("dt")).find(
    (elemento) => elemento.textContent === etiqueta,
  );
  const dd = dt?.nextElementSibling;
  return dd ? textoPropio(dd) : `<fila "${etiqueta}" ausente>`;
}

function itemsFicha(seccion: HTMLElement, etiqueta: string): string[] {
  const dt = Array.from(seccion.querySelectorAll("dt")).find(
    (elemento) => elemento.textContent === etiqueta,
  );
  const dd = dt?.nextElementSibling;
  return Array.from(dd?.querySelectorAll("li") ?? []).map((li) => li.textContent ?? "");
}

// Fila (div que contiene el dt y el dd) de la etiqueta indicada.
function filaFicha(seccion: HTMLElement, etiqueta: string): HTMLElement {
  const dt = Array.from(seccion.querySelectorAll("dt")).find(
    (elemento) => elemento.textContent === etiqueta,
  );
  const fila = dt?.parentElement;
  if (!fila) {
    throw new Error(`Fila "${etiqueta}" ausente`);
  }
  return fila;
}

// Numero de citas de requisitos dentro de la fila indicada.
function citasDeRequisitos(seccion: HTMLElement, etiqueta: string): number {
  return filaFicha(seccion, etiqueta).querySelectorAll(
    'blockquote[data-evidencia="requisitos"]',
  ).length;
}

describe("DetalleOferta - ficha estructurada", () => {
  it("con ficha muestra la seccion 'Ficha estructurada' enlazada con aria-labelledby", () => {
    const seccion = seccionFicha(
      montarDom(ofertaDePrueba({ ficha: fichaDePrueba(), estadoExtraccion: "extraida" })),
    );

    expect(seccion).not.toBeNull();
    expect(seccion?.getAttribute("aria-labelledby")).toBeTruthy();
    expect(seccion?.tagName).toBe("SECTION");
  });

  it("con ficha null no muestra la seccion Ficha estructurada", () => {
    const html = render({ oferta: ofertaDePrueba({ ficha: null, estadoExtraccion: "extraida" }) });

    expect(html).not.toContain("Ficha estructurada");
  });

  it("muestra Zona con la etiqueta de la zona y la ubicacion normalizada en una fila propia", () => {
    const seccion = seccionDeFicha(fichaDePrueba());

    expect(valorFichaTexto(seccion, "Zona")).toBe("Granada");
    expect(valorFichaTexto(seccion, "Ubicacion normalizada")).toBe(
      "Granada, Andalucia, Espana",
    );
  });

  it("con zona remota muestra su etiqueta y sin ubicacion normalizada no pinta esa fila", () => {
    const seccion = seccionDeFicha(
      fichaDePrueba({ zonaUbicacion: "remoto_espana", ubicacionNormalizada: null }),
    );

    expect(valorFichaTexto(seccion, "Zona")).toBe("Remoto desde Espana");
    expect(etiquetasDt(seccion)).not.toContain("Ubicacion normalizada");
  });

  it("muestra modalidad, sueldo y contrato con etiquetas legibles", () => {
    const seccion = seccionDeFicha(fichaDePrueba());

    expect(valorFichaTexto(seccion, "Modalidad")).toBe("Hibrido");
    expect(valorFichaTexto(seccion, "Sueldo")).toBe("40.000-50.000 EUR/ano");
    expect(valorFichaTexto(seccion, "Contrato")).toBe("Indefinido");
  });

  it.each([
    ["indefinido", "Indefinido"],
    ["temporal_con_opcion_a_indefinido", "Temporal con opcion a indefinido"],
    ["temporal", "Temporal"],
    ["freelance", "Freelance"],
  ])("el contrato '%s' se muestra como '%s'", (contrato, etiqueta) => {
    const seccion = seccionDeFicha(fichaDePrueba({ contrato }));

    expect(valorFichaTexto(seccion, "Contrato")).toBe(etiqueta);
  });

  it.each([
    [2, 4, "2-4 anos"],
    [3, 3, "3 anos"],
    [2, null, "2+ anos"],
    [null, 4, "hasta 4 anos"],
    [null, null, "Sin indicar"],
  ])("experiencia min=%s max=%s se muestra como '%s'", (experienciaAnosMin, experienciaAnosMax, esperado) => {
    const seccion = seccionDeFicha(fichaDePrueba({ experienciaAnosMin, experienciaAnosMax }));

    expect(valorFichaTexto(seccion, "Experiencia")).toBe(esperado);
  });

  it.each([
    [[{ idioma: "en", nivel: "avanzado", obligatorio: true }], "Ingles (avanzado, obligatorio)"],
    [[{ idioma: "en", nivel: null, obligatorio: false }], "Ingles (deseable)"],
    [[{ idioma: "en", nivel: null, obligatorio: true }], "Ingles (obligatorio)"],
    [[{ idioma: "ca", nivel: null, obligatorio: true }], "CA (obligatorio)"],
    [[{ idioma: "es", nivel: null, obligatorio: false }], "Espanol (deseable)"],
    [[{ idioma: "fr", nivel: null, obligatorio: false }], "Frances (deseable)"],
    [[{ idioma: "de", nivel: null, obligatorio: false }], "Aleman (deseable)"],
    [[{ idioma: "it", nivel: null, obligatorio: false }], "Italiano (deseable)"],
    [[{ idioma: "pt", nivel: null, obligatorio: false }], "Portugues (deseable)"],
  ])("el idioma %j se muestra como '%s'", (idiomas, esperado) => {
    const seccion = seccionDeFicha(fichaDePrueba({ idiomas }));

    expect(valorFichaTexto(seccion, "Idiomas")).toContain(esperado);
  });

  it("lista varios idiomas con su nivel y obligatoriedad", () => {
    const seccion = seccionDeFicha(
      fichaDePrueba({
        idiomas: [
          { idioma: "en", nivel: "avanzado", obligatorio: true },
          { idioma: "fr", nivel: null, obligatorio: false },
        ],
      }),
    );

    const texto = valorFichaTexto(seccion, "Idiomas");
    expect(texto).toContain("Ingles (avanzado, obligatorio)");
    expect(texto).toContain("Frances (deseable)");
  });

  it("pinta los requisitos obligatorios y deseables como listas", () => {
    const seccion = seccionDeFicha(
      fichaDePrueba({
        requisitosObligatorios: ["Node.js", "PostgreSQL"],
        requisitosDeseables: ["Kubernetes"],
      }),
    );

    expect(itemsFicha(seccion, "Requisitos obligatorios")).toEqual(["Node.js", "PostgreSQL"]);
    expect(itemsFicha(seccion, "Requisitos deseables")).toEqual(["Kubernetes"]);
  });

  it("cada campo vacio o null muestra 'Sin indicar'", () => {
    const seccion = seccionDeFicha(
      fichaDePrueba({
        zonaUbicacion: null,
        ubicacionNormalizada: null,
        modalidad: null,
        sueldoMin: null,
        sueldoMax: null,
        sueldoMoneda: null,
        sueldoPeriodo: null,
        experienciaAnosMin: null,
        experienciaAnosMax: null,
        contrato: null,
        idiomas: [],
        requisitosObligatorios: [],
        requisitosDeseables: [],
        evidencias: {},
      }),
    );

    for (const etiqueta of [
      "Zona",
      "Modalidad",
      "Sueldo",
      "Experiencia",
      "Contrato",
      "Idiomas",
      "Requisitos obligatorios",
      "Requisitos deseables",
    ]) {
      expect(valorFichaTexto(seccion, etiqueta), etiqueta).toBe("Sin indicar");
    }
    expect(itemsFicha(seccion, "Requisitos obligatorios")).toEqual([]);
  });

  it.each([
    ["ubicacion", "Oficinas en Granada"],
    ["modalidad", "hibrido dos dias por semana"],
    ["sueldo", "40.000-50.000 EUR brutos"],
    ["experiencia", "entre 2 y 4 anos"],
    ["idiomas", "ingles avanzado"],
    ["contrato", "contrato indefinido"],
    ["requisitos", "Node.js imprescindible"],
  ])("muestra la cita de la clave '%s' como blockquote con su texto", (clave, cita) => {
    const seccion = seccionDeFicha(fichaDePrueba());

    const citas = Array.from(seccion.querySelectorAll(`blockquote[data-evidencia="${clave}"]`));
    expect(citas.length).toBeGreaterThanOrEqual(1);
    expect(citas[0]?.textContent).toBe(cita);
  });

  it("con obligatorios y deseables la cita de requisitos se muestra una sola vez, dentro de obligatorios", () => {
    const seccion = seccionDeFicha(
      fichaDePrueba({ requisitosObligatorios: ["Node.js"], requisitosDeseables: ["Kubernetes"] }),
    );

    expect(seccion.querySelectorAll('blockquote[data-evidencia="requisitos"]')).toHaveLength(1);
    expect(citasDeRequisitos(seccion, "Requisitos obligatorios")).toBe(1);
    expect(citasDeRequisitos(seccion, "Requisitos deseables")).toBe(0);
  });

  it("con solo requisitos deseables la cita se muestra una sola vez, dentro de deseables", () => {
    const seccion = seccionDeFicha(
      fichaDePrueba({ requisitosObligatorios: [], requisitosDeseables: ["Kubernetes"] }),
    );

    expect(seccion.querySelectorAll('blockquote[data-evidencia="requisitos"]')).toHaveLength(1);
    expect(citasDeRequisitos(seccion, "Requisitos obligatorios")).toBe(0);
    expect(citasDeRequisitos(seccion, "Requisitos deseables")).toBe(1);
  });

  it("con solo requisitos obligatorios la cita se muestra una sola vez, dentro de obligatorios", () => {
    const seccion = seccionDeFicha(
      fichaDePrueba({ requisitosObligatorios: ["Node.js"], requisitosDeseables: [] }),
    );

    expect(seccion.querySelectorAll('blockquote[data-evidencia="requisitos"]')).toHaveLength(1);
    expect(citasDeRequisitos(seccion, "Requisitos obligatorios")).toBe(1);
    expect(citasDeRequisitos(seccion, "Requisitos deseables")).toBe(0);
  });

  it("sin requisitos obligatorios ni deseables no muestra la cita aunque haya evidencia", () => {
    const seccion = seccionDeFicha(
      fichaDePrueba({
        requisitosObligatorios: [],
        requisitosDeseables: [],
        evidencias: { requisitos: "Node.js imprescindible" },
      }),
    );

    expect(seccion.querySelectorAll('blockquote[data-evidencia="requisitos"]')).toHaveLength(0);
  });

  it("el orden de las filas de la ficha no cambia", () => {
    const seccion = seccionDeFicha(fichaDePrueba());

    expect(etiquetasDt(seccion)).toEqual([
      "Zona",
      "Ubicacion normalizada",
      "Modalidad",
      "Sueldo",
      "Experiencia",
      "Contrato",
      "Idiomas",
      "Requisitos obligatorios",
      "Requisitos deseables",
    ]);
  });

  it("solo las filas de requisitos llevan la clase de ancho completo datoAncho", () => {
    const seccion = seccionDeFicha(fichaDePrueba());
    const filasRequisitos = ["Requisitos obligatorios", "Requisitos deseables"];

    // En vitest los CSS modules no se procesan: se comprueba la regla en el fichero fuente.
    const css = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), "detalle-oferta.module.css"),
      "utf8",
    );
    expect(css).toMatch(/\.datoAncho\s*\{[^}]*grid-column:\s*1\s*\/\s*-1/);
    const claseAncho = estilos.datoAncho ?? "";
    expect(claseAncho).not.toBe("");
    for (const etiqueta of filasRequisitos) {
      expect(filaFicha(seccion, etiqueta).classList.contains(claseAncho), etiqueta).toBe(true);
    }
    for (const etiqueta of etiquetasDt(seccion).filter((e) => !filasRequisitos.includes(e))) {
      expect(filaFicha(seccion, etiqueta).classList.contains(claseAncho), etiqueta).toBe(false);
    }
  });

  it("sin evidencias no pinta ningun blockquote y con una sola evidencia pinta solo esa", () => {
    expect(seccionDeFicha(fichaDePrueba({ evidencias: {} })).querySelectorAll("blockquote")).toHaveLength(0);

    const soloSueldo = seccionDeFicha(fichaDePrueba({ evidencias: { sueldo: "40.000 EUR" } }));
    const citas = Array.from(soloSueldo.querySelectorAll("blockquote"));
    expect(citas).toHaveLength(1);
    expect(citas[0]?.getAttribute("data-evidencia")).toBe("sueldo");
  });

  it("escapa la cita: una etiqueta script se ve como texto y no crea elemento", () => {
    const ficha = fichaDePrueba({
      evidencias: { requisitos: "<script>alert(1)</script>" },
    });

    const html = render({ oferta: ofertaDePrueba({ ficha, estadoExtraccion: "extraida" }) });
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<script");

    const seccion = seccionDeFicha(ficha);
    expect(seccion.querySelector("script")).toBeNull();
    const cita = seccion.querySelector('blockquote[data-evidencia="requisitos"]');
    expect(cita?.textContent).toBe("<script>alert(1)</script>");
  });

  it("el pie muestra el modelo y la fecha de extraccion cuando hay ambos", () => {
    const seccion = seccionDeFicha(
      fichaDePrueba({
        modelo: "modelo-prueba",
        extraidaEn: new Date("2026-02-11T10:00:00Z"),
      }),
    );

    expect(seccion.textContent).toContain("Extraido con modelo-prueba el 2026-02-11");
  });

  it("el pie no se muestra si falta el modelo o la fecha", () => {
    const sinModelo = seccionDeFicha(fichaDePrueba({ modelo: null }));
    expect(sinModelo.textContent).not.toContain("Extraido con");

    const sinFecha = seccionDeFicha(fichaDePrueba({ extraidaEn: null }));
    expect(sinFecha.textContent).not.toContain("Extraido con");
  });

  it("los datos crudos de cabecera siguen mostrandose junto a la ficha", () => {
    const html = render({
      oferta: ofertaDePrueba({
        ubicacion: "Madrid",
        sueldo: "45.000 EUR",
        ficha: fichaDePrueba(),
        estadoExtraccion: "extraida",
      }),
    });

    expect(html).toContain("Madrid");
    expect(html).toContain("45.000 EUR");
    expect(html).toContain("Ficha estructurada");
  });

  it("con extraccion pendiente y sin ficha muestra el aviso de pendiente en role=status y no la seccion", () => {
    const html = render({ oferta: ofertaDePrueba({ ficha: null, estadoExtraccion: "pendiente" }) });

    expect(html).toMatch(
      /<p\b[^>]*role="status"[^>]*>Extraccion estructurada pendiente: se muestran los datos originales de la oferta\.<\/p>/,
    );
    expect(html).not.toContain("Ficha estructurada");
  });

  it("con extraccion fallida y sin ficha muestra el aviso de fallo en role=status y no la seccion", () => {
    const html = render({ oferta: ofertaDePrueba({ ficha: null, estadoExtraccion: "fallida" }) });

    expect(html).toMatch(
      /<p\b[^>]*role="status"[^>]*>La extraccion estructurada ha fallado: se muestran los datos originales de la oferta\.<\/p>/,
    );
    expect(html).not.toContain("Ficha estructurada");
  });

  it("con estado de extraccion null o descartada_previo no muestra ningun aviso de extraccion", () => {
    const estados: Array<DatosDetalleOferta["estadoExtraccion"]> = [null, "descartada_previo"];
    for (const estadoExtraccion of estados) {
      const html = render({ oferta: ofertaDePrueba({ ficha: null, estadoExtraccion }) });

      expect(html, `estado ${estadoExtraccion}`).not.toContain("Extraccion estructurada pendiente");
      expect(html, `estado ${estadoExtraccion}`).not.toContain("ha fallado");
      expect(html, `estado ${estadoExtraccion}`).not.toContain("Ficha estructurada");
    }
  });

  it("con ficha presente no muestra el aviso de pendiente", () => {
    const html = render({
      oferta: ofertaDePrueba({ ficha: fichaDePrueba(), estadoExtraccion: "extraida" }),
    });

    expect(html).not.toContain("Extraccion estructurada pendiente");
  });
});

describe("DetalleOferta - motivo del descarte", () => {
  it("con motivo descartado muestra la etiqueta 'Motivo del descarte' y el motivo", () => {
    const html = render({
      oferta: ofertaDePrueba({
        estado: "descartada",
        motivoDescarte: "ubicacion: presencial fuera de Europa",
      }),
    });

    expect(html).toContain("Motivo del descarte");
    expect(html).toContain("ubicacion: presencial fuera de Europa");
  });

  it("escapa el motivo: una etiqueta se ve como texto y no crea elemento", () => {
    const html = render({
      oferta: ofertaDePrueba({ estado: "descartada", motivoDescarte: "<script>alert(1)</script>" }),
    });

    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("con motivo null no muestra la etiqueta 'Motivo del descarte'", () => {
    const html = render({ oferta: ofertaDePrueba({ motivoDescarte: null }) });

    expect(html).not.toContain("Motivo del descarte");
  });
});
