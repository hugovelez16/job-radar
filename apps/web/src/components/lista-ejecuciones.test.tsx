import type { FilaListaEjecuciones } from "@job-radar/db";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ListaEjecuciones } from "./lista-ejecuciones";

function ejecucionDePrueba(
  sobrescribe: Partial<FilaListaEjecuciones> = {},
): FilaListaEjecuciones {
  return {
    id: 1,
    inicio: new Date("2026-12-10T07:00:00Z"),
    fin: new Date("2026-12-10T07:01:25Z"),
    duracionMs: 85_000,
    resultado: "ok",
    ofertasNuevas: 3,
    tipo: "pasada",
    errores: [],
    ...sobrescribe,
  };
}

describe("ListaEjecuciones", () => {
  it("pinta la tabla accesible con inicio, duracion, resultado, ofertas nuevas y errores por empresa", () => {
    const filas: FilaListaEjecuciones[] = [
      ejecucionDePrueba({
        id: 2,
        resultado: "parcial",
        duracionMs: 42_000,
        ofertasNuevas: 5,
        errores: [
          {
            empresaId: 8,
            empresaNombre: "Empresa Workable",
            codigo: "sin_conector",
            esAviso: false,
            ocurrencias: 1,
          },
          {
            empresaId: 9,
            empresaNombre: "NubeSur",
            codigo: "error_puntuacion",
            esAviso: true,
            ocurrencias: 3,
          },
          {
            empresaId: 0,
            empresaNombre: null,
            codigo: "tope_diario",
            esAviso: true,
            ocurrencias: 1,
          },
        ],
      }),
      ejecucionDePrueba({
        id: 1,
        resultado: "ok",
        duracionMs: 85_000,
        ofertasNuevas: 0,
        errores: [],
      }),
      ejecucionDePrueba({
        id: 3,
        fin: null,
        duracionMs: null,
        resultado: null,
        ofertasNuevas: 1,
        errores: [],
      }),
    ];

    const html = renderToStaticMarkup(
      <ListaEjecuciones filas={filas} total={3} pagina={1} porPagina={50} />,
    );

    const cabeceras = html.match(/<th\b[^>]*>/g) ?? [];
    expect(cabeceras.length).toBeGreaterThanOrEqual(5);
    for (const th of cabeceras) {
      expect(th).toContain('scope="col"');
    }

    expect(html).toContain("42 s");
    expect(html).toContain("1 min 25 s");
    expect(html).toContain("En curso");
    expect(html).toContain("Parcial");
    expect(html).toContain("OK");
    expect(html).toContain('data-resultado="parcial"');
    expect(html).toContain('data-resultado="ok"');
    expect(html).toContain("Empresa Workable");
    expect(html).toContain("ATS sin conector disponible");
    expect(html).toContain("NubeSur");
    expect(html).toContain("Error al puntuar ofertas (3)");
    expect(html).toContain("General");
    expect(html).toContain("Tope diario de puntuacion alcanzado");
    expect(html).toContain("Sin errores");
    expect(html).toContain('href="/ejecuciones/2"');
    expect(html).toContain('href="/ejecuciones/1"');
    expect(html).toContain('href="/ejecuciones/3"');
  });

  it("muestra paginacion cuando hay varias paginas", () => {
    const html = renderToStaticMarkup(
      <ListaEjecuciones filas={[ejecucionDePrueba()]} total={110} pagina={2} porPagina={50} />,
    );

    expect(html).toContain('aria-label="Paginacion de ejecuciones"');
    expect(html).toContain("Pagina 2 de 3");
    expect(html).toContain('href="/ejecuciones"');
    expect(html).toContain('href="/ejecuciones?pagina=3"');
  });

  it("muestra estado vacio con explicacion cuando todavia no hay ejecuciones", () => {
    const html = renderToStaticMarkup(
      <ListaEjecuciones filas={[]} total={0} pagina={1} porPagina={50} />,
    );

    expect(html).toContain("Todavia no hay ejecuciones");
    expect(html).toMatch(/pasada/i);
    expect(html).not.toContain("<table");
  });
});
