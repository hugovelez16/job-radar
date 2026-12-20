// @vitest-environment jsdom
import type { DetalleEmpresa as DatosDetalleEmpresa } from "@job-radar/db";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ResultadoDecisionEmpresa } from "../app/empresas/acciones";
import { DetalleEmpresa } from "./detalle-empresa";

const accionPrueba = async (): Promise<ResultadoDecisionEmpresa> => ({
  ok: true,
  empresaId: 1,
  estado: "aprobada",
});

function empresaDePrueba(sobrescribe: Partial<DatosDetalleEmpresa> = {}): DatosDetalleEmpresa {
  return {
    id: 1,
    nombre: "NubeSur Sistemas",
    estado: "aprobada",
    ats: "greenhouse",
    atsSlug: "nubesur",
    urlEmpleo: "https://boards.greenhouse.io/nubesur",
    creadaEn: new Date("2026-12-01T09:30:00Z"),
    ofertasActivas: 1,
    ofertas: [
      {
        id: 101,
        titulo: "Platform Engineer",
        ubicacion: "Granada",
        sueldo: "55.000 EUR",
        puntuacion: 86,
        estado: "interesa",
        desaparecida: false,
        primeraVez: new Date("2026-12-05T08:00:00Z"),
        ultimaVez: new Date("2026-12-10T07:05:00Z"),
      },
    ],
    erroresRecientes: [],
    ...sobrescribe,
  };
}

function render(empresa: DatosDetalleEmpresa): string {
  return renderToStaticMarkup(<DetalleEmpresa empresa={empresa} accionDecidir={accionPrueba} />);
}

describe("DetalleEmpresa", () => {
  it("muestra nombre, estado, portal seguro, ats, ats_slug, fecha de alta, ofertas activas y lista de ofertas con enlace", () => {
    const html = render(empresaDePrueba());

    expect(html).toContain("NubeSur Sistemas");
    expect(html).toContain("Aprobada");
    expect(html).toContain("Greenhouse");
    expect(html).toContain("nubesur");
    expect(html).toMatch(/10\/12\/2026.*08:05/);
    expect(html).toMatch(/01\/12\/2026.*10:30/);
    expect(html).toContain('dateTime="2026-12-01T09:30:00.000Z"');
    expect(html).toContain(">1<");

    const enlacePortal = (html.match(/<a\b[^>]*>/g) ?? []).find((a) =>
      a.includes('href="https://boards.greenhouse.io/nubesur"'),
    );
    expect(enlacePortal).toBeDefined();
    expect(enlacePortal).toContain('rel="noopener noreferrer"');
    expect(enlacePortal).toContain('target="_blank"');

    expect(html).toContain('href="/ofertas/101"');
    expect(html).toContain("Platform Engineer");
    expect(html).toContain("Granada");
    expect(html).toContain("55.000 EUR");
    expect(html).toContain("86");
    expect(html).toContain("Interesa");
  });

  it("marca ofertas desaparecidas y muestra estado vacio si no hay ofertas", () => {
    const htmlConDesaparecida = render(
      empresaDePrueba({
        ofertasActivas: 0,
        ofertas: [
          {
            id: 102,
            titulo: "SRE Legacy",
            ubicacion: null,
            sueldo: null,
            puntuacion: null,
            estado: "nueva",
            desaparecida: true,
            primeraVez: new Date("2026-12-05T08:00:00Z"),
            ultimaVez: new Date("2026-12-09T08:00:00Z"),
          },
        ],
      }),
    );
    expect(htmlConDesaparecida).toContain("Desaparecida");
    expect(htmlConDesaparecida).toContain("Sin puntuar");

    const htmlSinOfertas = render(empresaDePrueba({ ofertasActivas: 0, ofertas: [] }));
    expect(htmlSinOfertas).toContain("Esta empresa todavia no tiene ofertas registradas");
  });

  it("muestra errores saneados de las ultimas pasadas y estado vacio cuando no hay errores", () => {
    const htmlSinErrores = render(empresaDePrueba({ erroresRecientes: [] }));
    expect(htmlSinErrores).toContain("Sin errores registrados en las ultimas pasadas.");

    const htmlConErrores = render(
      empresaDePrueba({
        erroresRecientes: [
          {
            ejecucionId: 15,
            fecha: new Date("2026-12-10T07:05:00Z"),
            resultadoEjecucion: "parcial",
            codigo: "error_conector",
            esAviso: false,
            ocurrencias: 2,
          },
          {
            ejecucionId: 14,
            fecha: new Date("2026-12-09T19:00:00Z"),
            resultadoEjecucion: "ok",
            codigo: "sin_ofertas",
            esAviso: true,
            ocurrencias: 1,
          },
        ],
      }),
    );

    expect(htmlConErrores).toContain("Error al consultar el portal (2)");
    expect(htmlConErrores).toContain("Sin ofertas recientes");
    expect(htmlConErrores).toContain("Parcial");
    expect(htmlConErrores).toContain("Error");
    expect(htmlConErrores).toContain("Aviso");
  });

  it("no pinta enlace externo cuando url_empleo tiene un esquema no web", () => {
    const html = render(empresaDePrueba({ urlEmpleo: "javascript:alert(1)" }));

    expect(html).not.toContain("javascript:");
    expect(html).toContain("Sin indicar");
  });

  it("escapa textos de base de datos como texto de React sin crear elementos HTML", () => {
    const html = render(
      empresaDePrueba({
        nombre: "<script>alert(1)</script>",
        atsSlug: "<img src=x onerror=alert(1)>",
        ofertas: [
          {
            id: 103,
            titulo: "<b>Puesto</b>",
            ubicacion: "<svg onload=alert(1)>",
            sueldo: "<script>x</script>",
            puntuacion: 70,
            estado: "nueva",
            desaparecida: false,
            primeraVez: new Date("2026-12-05T08:00:00Z"),
            ultimaVez: new Date("2026-12-10T08:00:00Z"),
          },
        ],
      }),
    );

    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(html).toContain("&lt;b&gt;Puesto&lt;/b&gt;");
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<b>");
  });

  it("muestra aviso de conector si esta aprobada sin conector y acciones solo si es candidata", () => {
    const htmlSinConector = render(
      empresaDePrueba({ estado: "aprobada", ats: "workable", atsSlug: "acme" }),
    );
    expect(htmlSinConector).toContain("Sin conector");
    expect(htmlSinConector).not.toContain('value="aprobada"');

    const htmlCandidata = render(empresaDePrueba({ estado: "candidata" }));
    expect(htmlCandidata).toContain('value="aprobada"');
    expect(htmlCandidata).toContain('value="descartada"');
    expect(htmlCandidata).not.toContain("Sin conector");
  });
});
