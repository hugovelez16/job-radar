// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { FilaListaEmpresas } from "@job-radar/db";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ResultadoDecisionEmpresa } from "../app/empresas/acciones";
import { ListaEmpresas } from "./lista-empresas";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

// Texto del summary del selector con el id dado (la etiqueta de la opcion inicial).
function resumenSelector(html: string, id: string): string {
  return html.match(new RegExp(`<summary\\b[^>]*id="${id}"[^>]*>([^<]*)<\\/summary>`))?.[1] ?? "";
}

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

  it("cuando el ATS tiene conector pero falta ats_slug avisa de falta de slug y no de falta de conector", () => {
    const filas: FilaListaEmpresas[] = [
      empresaDePrueba({
        id: 12,
        nombre: "Empresa Sin Slug",
        ats: "greenhouse",
        atsSlug: null,
        estado: "aprobada",
      }),
      empresaDePrueba({
        id: 13,
        nombre: "Empresa Slug Blanco",
        ats: "greenhouse",
        atsSlug: "   ",
        estado: "aprobada",
      }),
    ];

    for (const fila of filas) {
      const html = renderToStaticMarkup(
        <ListaEmpresas
          filas={[fila]}
          total={1}
          pagina={1}
          porPagina={50}
          accionDecidir={accionPrueba}
        />,
      );

      expect(html).toContain("Falta slug");
      expect(html).toContain("No se recogen ofertas: falta configurar el slug de Greenhouse.");
      expect(html).not.toContain("no tiene conector todavia");
      expect(html).not.toContain("Sin conector");
    }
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
    expect(html).not.toMatch(/<select\b/);
    expect(opcionesRadio(html, "estado").find((o) => o.marcado)).toEqual({
      valor: "aprobada",
      etiqueta: expect.any(String),
      marcado: true,
    });
    expect(resumenSelector(html, "estado")).toBe(
      opcionesRadio(html, "estado").find((o) => o.marcado)?.etiqueta,
    );
    expect(opcionesRadio(html, "estado")[0]).toEqual({ valor: "", etiqueta: "Todas", marcado: false });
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

  it("enlaza cada fila a /empresas/<id> sin anidar los botones de aprobar y descartar", () => {
    const filas: FilaListaEmpresas[] = [
      empresaDePrueba({ id: 7, nombre: "Vega Redes", estado: "candidata" }),
      empresaDePrueba({ id: 8, nombre: "NubeSur Sistemas", estado: "aprobada" }),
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

    expect(html).toContain('href="/empresas/7"');
    expect(html).toContain('href="/empresas/8"');
    const enlace = html.match(/<a\b[^>]*href="\/empresas\/7"[^>]*>[\s\S]*?<\/a>/)?.[0] ?? "";
    expect(enlace).toContain("Vega Redes");
    expect(enlace).not.toContain("<button");
  });
});

describe("ListaEmpresas - filas clicables y botones independientes", () => {
  let contenedor: HTMLDivElement;
  let raiz: Root;

  beforeEach(() => {
    contenedor = document.createElement("div");
    document.body.appendChild(contenedor);
    raiz = createRoot(contenedor);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    contenedor.remove();
    vi.restoreAllMocks();
  });

  it("pulsar Aprobar o Descartar ejecuta accionDecidir sin activar el enlace de la fila", async () => {
    const accion = vi.fn<
      (estado: ResultadoDecisionEmpresa | null, fd: FormData) => Promise<ResultadoDecisionEmpresa>
    >(async () => ({ ok: true, empresaId: 7, estado: "aprobada" }));

    act(() => {
      raiz.render(
        <ListaEmpresas
          filas={[empresaDePrueba({ id: 7, nombre: "Vega Redes", estado: "candidata" })]}
          total={1}
          pagina={1}
          porPagina={50}
          accionDecidir={accion}
        />,
      );
    });

    const enlace = contenedor.querySelector<HTMLAnchorElement>('a[href="/empresas/7"]');
    const botonAprobar = contenedor.querySelector<HTMLButtonElement>('button[value="aprobada"]');
    const botonDescartar = contenedor.querySelector<HTMLButtonElement>('button[value="descartada"]');
    expect(enlace).not.toBeNull();
    expect(botonAprobar).not.toBeNull();
    expect(botonDescartar).not.toBeNull();
    if (!enlace || !botonAprobar || !botonDescartar) return;

    const alClicEnlace = vi.fn((e: MouseEvent) => e.preventDefault());
    enlace.addEventListener("click", alClicEnlace);

    await act(async () => {
      botonAprobar.click();
    });
    await act(async () => {
      botonDescartar.click();
    });

    expect(accion).toHaveBeenCalledTimes(2);
    expect(alClicEnlace).not.toHaveBeenCalled();
  });
});

describe("lista-empresas.module.css (filas clicables)", () => {
  const css = readFileSync(
    resolve(process.cwd(), "src/components/lista-empresas.module.css"),
    "utf8",
  );

  function bloquesCon(selector: RegExp): string[] {
    return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter(([, sel]) => selector.test(sel ?? ""))
      .map(([, , cuerpo]) => cuerpo ?? "");
  }

  it("el enlace de la empresa cubre toda la fila con ::after absoluto, inset 0 y z-index 1", () => {
    const bloques = bloquesCon(/\.enlaceEmpresa::after\b/);
    expect(
      bloques.some(
        (b) =>
          /position:\s*absolute/.test(b) &&
          /inset:\s*0\b/.test(b) &&
          /z-index:\s*1\b/.test(b),
      ),
    ).toBe(true);
  });

  it("la fila es el contenedor de posicionamiento y define :hover y :focus-within", () => {
    const bloquesTr = bloquesCon(/\.tabla\s+tbody\s+tr\s*$/);
    expect(
      bloquesTr.some((b) => /position:\s*relative/.test(b) && /cursor:\s*pointer/.test(b)),
    ).toBe(true);
    expect(bloquesCon(/tbody\s+tr:focus-within\b/).length).toBeGreaterThan(0);
    expect(bloquesCon(/tbody\s+tr:hover\b/).length).toBeGreaterThan(0);
  });

  it("la celda de acciones queda por encima del pseudo-elemento de la fila", () => {
    const bloques = bloquesCon(/\.accionesFila\b/);
    expect(
      bloques.some((b) => /position:\s*relative/.test(b) && /z-index:\s*2\b/.test(b)),
    ).toBe(true);
  });
});
