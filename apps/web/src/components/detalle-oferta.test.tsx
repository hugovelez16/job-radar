// @vitest-environment jsdom
import type {
  DesglosePuntuacion,
  DetalleOferta as DatosDetalleOferta,
} from "@job-radar/db";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DetalleOferta } from "./detalle-oferta";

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

// Devuelve todas las etiquetas de apertura <option ...> del HTML.
function etiquetasOption(html: string): string[] {
  return html.match(/<option\b[^>]*>/g) ?? [];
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

  it("pinta un select 'estado' con los 5 estados manuales (sin rechazada_por_agente) y marca el actual", () => {
    const html = render({ oferta: ofertaDePrueba({ estado: "aplicada" }) });

    expect(html).toMatch(/<select\b[^>]*name="estado"/);
    const opciones = etiquetasOption(html);
    expect(opciones).toHaveLength(5);
    for (const valor of ["nueva", "interesa", "aplicada", "entrevista", "descartada"]) {
      expect(opciones.some((opcion) => opcion.includes(`value="${valor}"`))).toBe(true);
    }
    expect(opciones.some((opcion) => opcion.includes('value="rechazada_por_agente"'))).toBe(false);
    const seleccionada = opciones.filter((opcion) => /\bselected\b/.test(opcion));
    expect(seleccionada).toHaveLength(1);
    expect(seleccionada[0]).toContain('value="aplicada"');
  });

  it("si la oferta esta rechazada_por_agente mantiene la insignia y el boton Pasar a nueva sin ofrecerla en el select", () => {
    const html = render({ oferta: ofertaDePrueba({ estado: "rechazada_por_agente" }) });

    expect(html).toContain('data-estado="rechazada_por_agente"');
    expect(html).toContain("Rechazada por el agente");
    expect(html).toContain("Pasar a nueva");
    const opciones = etiquetasOption(html);
    expect(opciones.some((opcion) => opcion.includes('value="rechazada_por_agente"'))).toBe(false);
    const seleccionada = opciones.filter((opcion) => /\bselected\b/.test(opcion));
    expect(seleccionada).toHaveLength(1);
    expect(seleccionada[0]).toContain('value="nueva"');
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
