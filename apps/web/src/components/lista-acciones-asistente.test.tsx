import type { AsistenteAccion } from "@job-radar/db";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  detalleAccion,
  ListaAccionesAsistente,
  TEXTO_SIN_ACCIONES,
  textoEstadoAccion,
} from "./lista-acciones-asistente";

function accion(sobrescribir: Partial<AsistenteAccion> = {}): AsistenteAccion {
  return {
    id: 1,
    sesionId: "00000000-0000-4000-8000-000000000000",
    mensajeId: null,
    tipo: "cambiar_estado",
    ofertaId: 3,
    ofertaTitulo: "Backend Engineer",
    parametros: { estado: "descartada" },
    estadoActual: { estado: "nueva" },
    motivoModelo: "No encaja",
    estado: "ejecutada",
    valoresAnteriores: null,
    resultado: "Estado cambiado a descartada",
    creadaEn: new Date("2026-12-20T10:30:00.000Z"),
    caducaEn: new Date("2026-12-20T10:45:00.000Z"),
    resueltaEn: new Date("2026-12-20T10:31:00.000Z"),
    ...sobrescribir,
  };
}

function pintar(
  acciones: AsistenteAccion[],
  extra: { pagina?: number; haySiguiente?: boolean } = {},
): string {
  return renderToStaticMarkup(
    <ListaAccionesAsistente
      acciones={acciones}
      pagina={extra.pagina ?? 1}
      haySiguiente={extra.haySiguiente ?? false}
    />,
  );
}

describe("ListaAccionesAsistente", () => {
  it("sin acciones muestra el estado vacio y ninguna tabla", () => {
    const html = pintar([]);

    expect(html).toContain(TEXTO_SIN_ACCIONES);
    expect(TEXTO_SIN_ACCIONES).toBe("Todavia no hay acciones del asistente.");
    expect(html).not.toContain("<table");
  });

  it("pinta una tabla accesible con cabeceras de columna y una fila por accion", () => {
    const html = pintar([accion({ id: 1 }), accion({ id: 2 })]);

    expect(html).toContain("<table");
    for (const cabecera of ["Fecha", "Tipo", "Oferta", "Detalle", "Propuesta por", "Resultado"]) {
      expect(html).toContain(`<th scope="col">${cabecera}</th>`);
    }
    expect(html.match(/<tbody>[\s\S]*<\/tbody>/)?.[0].match(/<tr/g)).toHaveLength(2);
  });

  it("muestra fecha en Europe/Madrid, tipo traducido, oferta enlazada, detalle y quien propuso", () => {
    const html = pintar([accion()]);

    expect(html).toContain('dateTime="2026-12-20T10:30:00.000Z"');
    expect(html).toContain("20/12/2026");
    expect(html).toContain("11:30");
    expect(html).toContain("Cambiar estado");
    expect(html).toContain('href="/ofertas/3"');
    expect(html).toContain("#3 Backend Engineer");
    expect(html).toContain("nueva -&gt; descartada");
    expect(html).toContain("Asistente");
    expect(html).toContain("Ejecutada");
    expect(html).toContain("Estado cambiado a descartada");
  });

  it("traduce el tipo recalcular_puntuacion", () => {
    expect(pintar([accion({ tipo: "recalcular_puntuacion" })])).toContain("Recalcular puntuacion");
  });

  it("sin ofertaId pinta solo el titulo, sin enlace", () => {
    const html = pintar([accion({ ofertaId: null, ofertaTitulo: "Oferta borrada" })]);

    expect(html).toContain("Oferta borrada");
    expect(html).not.toContain("#null");
    expect(html).not.toContain("/ofertas/");
  });

  it("pinta como texto plano el contenido de la BD", () => {
    const html = pintar([
      accion({
        ofertaTitulo: "<script>alert(1)</script>",
        resultado: "<img src=x onerror=alert(1)> **x**",
      }),
    ]);

    expect(html).not.toContain("<script>alert");
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt; **x**");
  });

  it.each([
    ["propuesta", "Pendiente"],
    ["confirmada", "Confirmada"],
    ["ejecutada", "Ejecutada"],
    ["fallida", "Fallida"],
    ["cancelada", "Cancelada"],
    ["caducada", "Caducada"],
    ["obsoleta", "Obsoleta"],
  ] as const)("traduce el estado %s como %s", (estado, texto) => {
    expect(textoEstadoAccion(estado)).toBe(texto);
  });

  it("no rompe con resultado null", () => {
    expect(() => pintar([accion({ resultado: null, estado: "propuesta" })])).not.toThrow();
  });

  it("con pagina 1 y sin siguiente deshabilita Anterior y Siguiente", () => {
    const html = pintar([accion()]);

    expect(html).not.toContain("href=\"/asistente/acciones?");
    expect(html.match(/aria-disabled="true"/g)).toHaveLength(2);
  });

  it("enlaza a la pagina anterior y a la siguiente con ?pagina=N", () => {
    const html = pintar([accion()], { pagina: 2, haySiguiente: true });

    expect(html).toContain('href="/asistente/acciones"');
    expect(html).toContain('href="/asistente/acciones?pagina=3"');
    expect(html).not.toContain('aria-disabled="true"');
  });

  it("la pagina anterior de la 3 es ?pagina=2", () => {
    expect(pintar([accion()], { pagina: 3 })).toContain('href="/asistente/acciones?pagina=2"');
  });
});

describe("detalleAccion", () => {
  it("cambiar_estado muestra estado actual y propuesto", () => {
    expect(detalleAccion(accion())).toBe("nueva -> descartada");
  });

  it.each([
    ["estadoActual null", { estadoActual: null }, "- -> descartada"],
    ["estadoActual sin campo estado", { estadoActual: {} }, "- -> descartada"],
    ["estadoActual con estado no string", { estadoActual: { estado: 4 } }, "- -> descartada"],
    ["parametros sin estado", { parametros: {} }, "nueva -> -"],
    ["parametros null", { parametros: null }, "nueva -> -"],
    ["parametros array", { parametros: [] }, "nueva -> -"],
  ])("con %s no rompe", (_, sobrescribir, esperado) => {
    expect(detalleAccion(accion(sobrescribir))).toBe(esperado);
  });

  it("otros tipos devuelven un guion", () => {
    expect(detalleAccion(accion({ tipo: "recalcular_puntuacion" }))).toBe("-");
  });
});
