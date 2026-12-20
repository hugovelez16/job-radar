// @vitest-environment jsdom
import type { DetalleEjecucion as DatosDetalleEjecucion } from "@job-radar/db";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DetalleEjecucion } from "./detalle-ejecucion";

function ejecucionDePrueba(
  sobrescribe: Partial<DatosDetalleEjecucion> = {},
): DatosDetalleEjecucion {
  return {
    id: 42,
    inicio: new Date("2026-12-10T07:00:00Z"),
    fin: new Date("2026-12-10T07:02:15Z"),
    duracionMs: 135_000,
    resultado: "parcial",
    errores: [
      {
        empresaId: 5,
        empresaNombre: "NubeSur",
        codigo: "error_conector",
        esAviso: false,
        mensaje: "Error HTTP 502 al consultar el portal",
      },
      {
        empresaId: 5,
        empresaNombre: "NubeSur",
        codigo: "error_puntuacion",
        esAviso: true,
        mensaje: "Oferta 12 sin puntuar (timeout)",
      },
      {
        empresaId: 0,
        empresaNombre: null,
        codigo: "tope_diario",
        esAviso: true,
        mensaje: "[WARNING] Tope diario de claude -p alcanzado: 2 ofertas sin puntuar",
      },
      {
        empresaId: 99,
        empresaNombre: null,
        codigo: "error_general",
        esAviso: false,
        mensaje: "Error inesperado",
      },
    ],
    ofertasNuevasTotal: 2,
    ofertasNuevas: [
      {
        id: 101,
        titulo: "Platform Engineer",
        empresaNombre: "NubeSur",
        ubicacion: "Madrid",
        puntuacion: 88,
        estado: "interesa",
        desaparecida: false,
      },
      {
        id: 102,
        titulo: "QA Automation",
        empresaNombre: "VegaTech",
        ubicacion: null,
        puntuacion: null,
        estado: "nueva",
        desaparecida: true,
      },
    ],
    puntuacion: {
      puntuadas: 4,
      rechazadasPorAgente: 1,
      nuevasSinPuntuar: 1,
    },
    ...sobrescribe,
  };
}

describe("DetalleEjecucion", () => {
  it("muestra cabecera, metadatos, contadores de puntuacion, errores completos y ofertas nuevas", () => {
    const html = renderToStaticMarkup(<DetalleEjecucion ejecucion={ejecucionDePrueba()} />);

    expect(html).toContain("Ejecucion #42");
    expect(html).toContain('data-resultado="parcial"');
    expect(html).toContain("Parcial");
    expect(html).toContain("2 min 15 s");
    expect(html).toMatch(/10\/12\/2026.*08:00/);
    expect(html).toMatch(/10\/12\/2026.*08:02/);

    // Contadores de puntuacion y resumen
    expect(html).toContain("Ofertas nuevas");
    expect(html).toContain("Puntuadas en la pasada");
    expect(html).toContain("Rechazadas por el agente");
    expect(html).toContain("Nuevas sin puntuar");

    // Errores completos sin agrupar duplicados de una misma empresa
    expect(html).toContain("Errores y avisos (4)");
    expect(html).toContain("NubeSur");
    expect(html).toContain("Error HTTP 502 al consultar el portal");
    expect(html).toContain("Oferta 12 sin puntuar (timeout)");
    expect(html).toContain("General");
    expect(html).toContain("[WARNING] Tope diario de claude -p alcanzado: 2 ofertas sin puntuar");
    expect(html).toContain("Empresa #99");

    // Ofertas nuevas con enlaces reales y metadatos
    expect(html).toContain("Ofertas nuevas (2)");
    expect(html).toContain('href="/ofertas/101"');
    expect(html).toContain("Platform Engineer");
    expect(html).toContain("88");
    expect(html).toContain("Interesa");
    expect(html).toContain('href="/ofertas/102"');
    expect(html).toContain("QA Automation");
    expect(html).toContain("Sin indicar");
    expect(html).toContain("Sin puntuar");
    expect(html).toContain("Desaparecida");

    const cabeceras = html.match(/<th\b[^>]*>/g) ?? [];
    expect(cabeceras.length).toBeGreaterThanOrEqual(8);
    for (const th of cabeceras) {
      expect(th).toContain('scope="col"');
    }
  });

  it("escapa HTML en mensajes de error como texto de React", () => {
    const html = renderToStaticMarkup(
      <DetalleEjecucion
        ejecucion={ejecucionDePrueba({
          errores: [
            {
              empresaId: 1,
              empresaNombre: "Acme",
              codigo: "error_conector",
              esAviso: false,
              mensaje: "<script>alert(1)</script>",
            },
          ],
        })}
      />,
    );

    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<script");
  });

  it("muestra estados vacios y en curso cuando no hay errores ni ofertas nuevas", () => {
    const html = renderToStaticMarkup(
      <DetalleEjecucion
        ejecucion={ejecucionDePrueba({
          fin: null,
          duracionMs: null,
          resultado: null,
          errores: [],
          ofertasNuevasTotal: 0,
          ofertasNuevas: [],
          puntuacion: { puntuadas: 0, rechazadasPorAgente: 0, nuevasSinPuntuar: 0 },
        })}
      />,
    );

    expect(html).toContain('data-resultado="en_curso"');
    expect(html).toContain("En curso");
    expect(html).toContain("No se registraron errores ni avisos en esta ejecucion");
    expect(html).toContain("No se detectaron ofertas nuevas en esta ejecucion");
  });

  it("muestra aviso cuando el total de ofertas nuevas supera la lista mostrada", () => {
    const html = renderToStaticMarkup(
      <DetalleEjecucion
        ejecucion={ejecucionDePrueba({
          ofertasNuevasTotal: 250,
        })}
      />,
    );

    expect(html).toContain("Mostrando las 2 primeras de 250 ofertas nuevas");
  });
});
