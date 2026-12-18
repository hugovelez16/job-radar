import type { DetalleOferta as DatosDetalleOferta } from "@job-radar/db";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DetalleOferta } from "./detalle-oferta";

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
    ...sobrescribe,
  };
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

describe("DetalleOferta", () => {
  it("escapa el texto de la oferta y no deja etiquetas script en el HTML", () => {
    const html = render({
      oferta: ofertaDePrueba({ texto: "<script>alert(1)</script>" }),
    });

    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<script");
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

  it("pinta un select 'estado' con las 5 opciones y marca la actual como seleccionada", () => {
    const html = render({ oferta: ofertaDePrueba({ estado: "aplicada" }) });

    expect(html).toMatch(/<select\b[^>]*name="estado"/);
    const opciones = etiquetasOption(html);
    expect(opciones).toHaveLength(5);
    for (const valor of ["nueva", "interesa", "aplicada", "entrevista", "descartada"]) {
      expect(opciones.some((opcion) => opcion.includes(`value="${valor}"`))).toBe(true);
    }
    const seleccionada = opciones.filter((opcion) => /\bselected\b/.test(opcion));
    expect(seleccionada).toHaveLength(1);
    expect(seleccionada[0]).toContain('value="aplicada"');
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

  it("muestra el mensaje de error cuando se recibe", () => {
    const html = render({
      oferta: ofertaDePrueba(),
      error: "El estado no es valido",
    });

    expect(html).toContain("El estado no es valido");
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
