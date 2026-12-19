import type { FilaListaEmpresas } from "@job-radar/db";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ResultadoDecisionEmpresa } from "../app/empresas/acciones";
import { ListaEmpresas } from "./lista-empresas";

const accionPrueba = async (): Promise<ResultadoDecisionEmpresa> => ({
  ok: true,
  empresaId: 1,
  estado: "aprobada",
});

function empresaDePrueba(sobrescribe: Partial<FilaListaEmpresas> = {}): FilaListaEmpresas {
  return {
    id: 1,
    nombre: "NubeSur Sistemas",
    ats: "greenhouse",
    atsSlug: "nubesur",
    estado: "aprobada",
    ofertasActivas: 4,
    ultimaPasadaFecha: new Date("2026-12-10T07:00:00Z"),
    ultimaPasadaResultado: "ok",
    ...sobrescribe,
  };
}

describe("ListaEmpresas", () => {
  it("pinta la tabla accesible con nombre, ATS, estado, ofertas activas, ultima pasada y acciones solo para candidatas", () => {
    const filas: FilaListaEmpresas[] = [
      empresaDePrueba({
        id: 1,
        nombre: "Vega Redes",
        ats: "lever",
        atsSlug: "vega",
        estado: "candidata",
        ofertasActivas: 0,
        ultimaPasadaFecha: null,
        ultimaPasadaResultado: null,
      }),
      empresaDePrueba({
        id: 2,
        nombre: "NubeSur Sistemas",
        ats: "greenhouse",
        atsSlug: "nubesur",
        estado: "aprobada",
        ofertasActivas: 5,
        ultimaPasadaFecha: new Date("2026-12-10T07:00:00Z"),
        ultimaPasadaResultado: "ok",
      }),
      empresaDePrueba({
        id: 3,
        nombre: "Descartada SL",
        ats: null,
        atsSlug: null,
        estado: "descartada",
        ofertasActivas: 0,
        ultimaPasadaFecha: null,
        ultimaPasadaResultado: null,
      }),
    ];

    const html = renderToStaticMarkup(
      <ListaEmpresas
        filas={filas}
        total={3}
        pagina={1}
        porPagina={50}
        accionDecidir={accionPrueba}
      />,
    );

    const cabeceras = html.match(/<th\b[^>]*>/g) ?? [];
    expect(cabeceras.length).toBeGreaterThanOrEqual(6);
    for (const th of cabeceras) {
      expect(th).toContain('scope="col"');
    }

    expect(html).toContain("Vega Redes");
    expect(html).toContain("NubeSur Sistemas");
    expect(html).toContain("Descartada SL");
    expect(html).toContain("Greenhouse");
    expect(html).toContain("Lever");
    expect(html).toContain("Sin detectar");
    expect(html).toContain("Candidata");
    expect(html).toContain("Aprobada");
    expect(html).toContain("Descartada");
    expect(html).toContain("OK");
    expect(html).toContain("Sin pasadas");
    // Solo la candidata tiene botones Aprobar y Descartar.
    expect(html.match(/<button\b[^>]*value="aprobada"[^>]*>Aprobar<\/button>/g)).toHaveLength(1);
    expect(html.match(/<button\b[^>]*value="descartada"[^>]*>Descartar<\/button>/g)).toHaveLength(
      1,
    );
  });

  it("muestra un aviso claro cuando una empresa aprobada tiene un ATS sin conector o sin slug", () => {
    const filas: FilaListaEmpresas[] = [
      empresaDePrueba({
        id: 10,
        nombre: "Empresa Workable",
        ats: "workable",
        atsSlug: "empresa-workable",
        estado: "aprobada",
        ofertasActivas: 0,
        ultimaPasadaFecha: new Date("2026-12-10T07:00:00Z"),
        ultimaPasadaResultado: "error",
      }),
      empresaDePrueba({
        id: 11,
        nombre: "Empresa Sin Ats",
        ats: null,
        atsSlug: null,
        estado: "aprobada",
        ofertasActivas: 0,
        ultimaPasadaFecha: new Date("2026-12-10T07:00:00Z"),
        ultimaPasadaResultado: "ok",
      }),
    ];

    const html = renderToStaticMarkup(
      <ListaEmpresas
        filas={filas}
        total={2}
        pagina={1}
        porPagina={50}
        accionDecidir={accionPrueba}
      />,
    );

    expect(html).toContain("Sin conector");
    expect(html).toContain("No se recogen ofertas");
    expect(html).toContain('data-aviso-conector="true"');
    // Nunca se muestra como OK una empresa aprobada sin conector.
    expect(html).not.toContain('data-resultado="ok"');
    expect(html).toContain("No operativa");

    const htmlOperativa = renderToStaticMarkup(
      <ListaEmpresas
        filas={[empresaDePrueba({ estado: "aprobada", ats: "greenhouse", atsSlug: "nubesur" })]}
        total={1}
        pagina={1}
        porPagina={50}
        accionDecidir={accionPrueba}
      />,
    );
    expect(htmlOperativa).not.toContain('data-aviso-conector="true"');
  });

  it("pinta el formulario GET de filtro por estado y paginacion preservando el estado", () => {
    const html = renderToStaticMarkup(
      <ListaEmpresas
        filas={[empresaDePrueba({ id: 51, estado: "aprobada" })]}
        total={120}
        pagina={2}
        porPagina={50}
        estado="aprobada"
        accionDecidir={accionPrueba}
      />,
    );

    const form = html.match(/<form\b[^>]*role="search"[^>]*>/)?.[0] ?? "";
    expect(form).toContain('method="GET"');
    expect(form).toContain('action="/empresas"');
    expect(html).toContain('value="aprobada" selected=""');
    expect(html).toContain('aria-label="Paginacion de empresas"');
    expect(html).toContain("Pagina 2 de 3");
    expect(html).toContain('href="/empresas?estado=aprobada"');
    expect(html).toContain('href="/empresas?estado=aprobada&amp;pagina=3"');
  });

  it("muestra estados vacios diferenciados con explicacion", () => {
    const htmlInicial = renderToStaticMarkup(
      <ListaEmpresas
        filas={[]}
        total={0}
        pagina={1}
        porPagina={50}
        accionDecidir={accionPrueba}
      />,
    );
    expect(htmlInicial).toContain("Todavia no hay empresas");
    expect(htmlInicial).not.toContain("<table");

    const htmlFiltrado = renderToStaticMarkup(
      <ListaEmpresas
        filas={[]}
        total={0}
        pagina={1}
        porPagina={50}
        estado="descartada"
        accionDecidir={accionPrueba}
      />,
    );
    expect(htmlFiltrado).toContain("No hay empresas en este estado");
    expect(htmlFiltrado).toContain('href="/empresas"');
  });
});
