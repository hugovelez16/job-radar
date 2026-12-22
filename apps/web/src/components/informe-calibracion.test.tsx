import type { DesglosePuntuacion, OfertaCalibracion } from "@job-radar/db";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Calibracion, VariableCalibracion } from "../lib/calibracion/calcular";
import { generarMarkdownCalibracion } from "../lib/calibracion/exportar";
import { InformeCalibracion } from "./informe-calibracion";

function calibracionVacia(): Calibracion {
  return {
    totalPositivas: 0,
    totalDescartadas: 0,
    totalDecisiones: 0,
    conNota: 0,
    notasPorEstado: [],
    decisiones: [],
    sinDesglose: 0,
    pocosDatos: true,
    variables: [],
    discrepancias: [],
  };
}

function variableDePrueba(sobrescribe: Partial<VariableCalibracion> = {}): VariableCalibracion {
  return {
    variable: "tecnologia",
    positivas: { puntos: 30, factor: 0.8 },
    descartadas: { puntos: 10, factor: 0.2 },
    diferenciaPuntos: 20,
    diferenciaFactor: 0.6,
    ...sobrescribe,
  };
}

function desgloseDePrueba(): DesglosePuntuacion {
  return {
    version: 1,
    prioridad: "alta",
    variables: [{ variable: "sueldo", peso: 20, factor: 0.5, puntos: 10, detalle: "Por encima del minimo" }],
    penalizaciones: [{ variable: "viaje", puntos: -8, detalle: "Viajes frecuentes" }],
    total: 2,
  };
}

function ofertaDePrueba(sobrescribe: Partial<OfertaCalibracion> = {}): OfertaCalibracion {
  return {
    id: 42,
    titulo: "Ingeniero de plataforma",
    empresa: "Nube Iberia",
    puntuacion: 88,
    desglose: desgloseDePrueba(),
    estado: "descartada",
    estadoActualizadoEn: new Date("2026-01-20T10:00:00Z"),
    nota: null,
    ...sobrescribe,
  };
}

// React escapa el contenido del textarea; se deshace para comparar con el texto exportado.
function contenidoTextarea(html: string): string {
  const coincidencia = html.match(/<textarea[^>]*aria-label="Exportacion en Markdown"[^>]*>([\s\S]*?)<\/textarea>/);
  const escapado = coincidencia?.[1] ?? "";
  return escapado
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

describe("InformeCalibracion", () => {
  it("con totales a cero muestra el estado vacio con 'Sin datos' y no pinta tabla", () => {
    const html = renderToStaticMarkup(<InformeCalibracion calibracion={calibracionVacia()} />);

    expect(html).toContain("Sin datos");
    expect(html).not.toContain("<table");
  });

  it("muestra el aviso de pocos datos con role=status y el texto exacto cuando pocosDatos es true", () => {
    const calibracion: Calibracion = {
      ...calibracionVacia(),
      totalPositivas: 3,
      totalDescartadas: 2,
      pocosDatos: true,
      variables: [variableDePrueba()],
    };

    const html = renderToStaticMarkup(<InformeCalibracion calibracion={calibracion} />);

    expect(html).toMatch(/role="status"[^>]*>[^<]*pocos datos: las medias no son fiables/);
    expect(html).toContain("<table");
    expect(html).toContain("tecnologia");
  });

  it("no muestra el aviso de pocos datos cuando pocosDatos es false", () => {
    const calibracion: Calibracion = {
      ...calibracionVacia(),
      totalPositivas: 12,
      totalDescartadas: 11,
      pocosDatos: false,
      variables: [variableDePrueba()],
    };

    const html = renderToStaticMarkup(<InformeCalibracion calibracion={calibracion} />);

    expect(html).not.toContain("pocos datos: las medias no son fiables");
    expect(html).not.toMatch(/role="status"/);
  });

  it("muestra los totales de positivas y descartadas con sus numeros", () => {
    const calibracion: Calibracion = {
      ...calibracionVacia(),
      totalPositivas: 14,
      totalDescartadas: 27,
      pocosDatos: false,
      variables: [variableDePrueba()],
    };

    const html = renderToStaticMarkup(<InformeCalibracion calibracion={calibracion} />);

    expect(html).toMatch(/Positivas[\s\S]{0,200}?\b14\b/);
    expect(html).toMatch(/Descartadas[\s\S]{0,200}?\b27\b/);
  });

  it("pinta una fila por variable en el orden recibido, con medias por grupo y diferencia", () => {
    const calibracion: Calibracion = {
      ...calibracionVacia(),
      totalPositivas: 12,
      totalDescartadas: 12,
      pocosDatos: false,
      variables: [
        variableDePrueba({ variable: "sueldo", diferenciaPuntos: 25 }),
        variableDePrueba({ variable: "remoto", diferenciaPuntos: 3 }),
        variableDePrueba({
          variable: "viaje",
          positivas: null,
          diferenciaPuntos: null,
          diferenciaFactor: null,
        }),
      ],
    };

    const html = renderToStaticMarkup(<InformeCalibracion calibracion={calibracion} />);
    const filas = html.match(/<tbody>[\s\S]*<\/tbody>/)?.[0].match(/<tr\b/g) ?? [];
    const posicion = (nombre: string) => html.indexOf(nombre);

    expect(filas).toHaveLength(3);
    expect(posicion("sueldo")).toBeGreaterThan(-1);
    expect(posicion("sueldo")).toBeLessThan(posicion("remoto"));
    expect(posicion("remoto")).toBeLessThan(posicion("viaje"));
    expect(html).toMatch(/<td[^>]*>\s*30\s*<\/td>/);
    expect(html).toMatch(/<td[^>]*>\s*10\s*<\/td>/);
    expect(html).toMatch(/0[.,]8\b/);
    expect(html).toMatch(/0[.,]2\b/);
    expect(html).toMatch(/<td[^>]*>\s*25\s*<\/td>/);
  });

  it("renderiza una variable con grupo sin datos sin romper la tabla", () => {
    const calibracion: Calibracion = {
      ...calibracionVacia(),
      totalPositivas: 10,
      totalDescartadas: 10,
      variables: [
        variableDePrueba({
          variable: "viaje",
          positivas: null,
          diferenciaPuntos: null,
          diferenciaFactor: null,
        }),
      ],
    };

    const html = renderToStaticMarkup(<InformeCalibracion calibracion={calibracion} />);

    expect(html).toContain("viaje");
    expect(html.match(/<tbody>[\s\S]*<\/tbody>/)?.[0].match(/<tr\b/g) ?? []).toHaveLength(1);
  });

  it("lista las discrepancias con enlace al detalle, titulo, empresa, puntuacion, estado y desglose resumido", () => {
    const calibracion: Calibracion = {
      ...calibracionVacia(),
      totalPositivas: 10,
      totalDescartadas: 10,
      variables: [variableDePrueba()],
      discrepancias: [ofertaDePrueba({ id: 42, estado: "descartada", puntuacion: 88 })],
    };

    const html = renderToStaticMarkup(<InformeCalibracion calibracion={calibracion} />);

    expect(html).toMatch(/<a[^>]*href="\/ofertas\/42"[^>]*>[^<]*Ingeniero de plataforma/);
    expect(html).toContain("Nube Iberia");
    expect(html).toContain("88");
    expect(html).toContain("descartada");
    expect(html).toContain("sueldo");
    expect(html).toContain("10");
    expect(html).toContain("viaje");
    expect(html).toContain("-8");
  });

  it("pinta discrepancias sin desglose sin romper el enlace al detalle", () => {
    const calibracion: Calibracion = {
      ...calibracionVacia(),
      totalPositivas: 10,
      totalDescartadas: 10,
      sinDesglose: 1,
      variables: [variableDePrueba()],
      discrepancias: [ofertaDePrueba({ id: 7, estado: "interesa", puntuacion: 25, desglose: null })],
    };

    const html = renderToStaticMarkup(<InformeCalibracion calibracion={calibracion} />);

    expect(html).toMatch(/<a[^>]*href="\/ofertas\/7"/);
    expect(html).toContain("25");
    expect(html).toContain("interesa");
  });

  it("muestra los umbrales 70 y 40", () => {
    const calibracion: Calibracion = {
      ...calibracionVacia(),
      totalPositivas: 10,
      totalDescartadas: 10,
      variables: [variableDePrueba()],
    };

    const html = renderToStaticMarkup(<InformeCalibracion calibracion={calibracion} />);

    expect(html).toContain("70");
    expect(html).toContain("40");
  });

  it("muestra el indicador 'N de M decisiones con nota' con los numeros del informe", () => {
    const calibracion: Calibracion = {
      ...calibracionVacia(),
      totalPositivas: 3,
      totalDescartadas: 2,
      totalDecisiones: 5,
      conNota: 2,
      variables: [variableDePrueba()],
    };

    const html = renderToStaticMarkup(<InformeCalibracion calibracion={calibracion} />);

    expect(html).toContain("2 de 5 decisiones con nota");
  });

  it("muestra la seccion Notas con un subtitulo por estado y un enlace al detalle por oferta", () => {
    const calibracion: Calibracion = {
      ...calibracionVacia(),
      totalPositivas: 10,
      totalDescartadas: 10,
      totalDecisiones: 20,
      conNota: 2,
      decisiones: [ofertaDePrueba({ id: 42, nota: "Buen encaje" })],
      notasPorEstado: [
        {
          estado: "descartada",
          ofertas: [ofertaDePrueba({ id: 42, nota: "Buen encaje" })],
        },
      ],
      variables: [variableDePrueba()],
    };

    const html = renderToStaticMarkup(<InformeCalibracion calibracion={calibracion} />);

    expect(html).toContain("Notas");
    expect(html).toMatch(/<h3[^>]*>[^<]*descartada[^<]*<\/h3>/);
    expect(html).toMatch(/<a[^>]*href="\/ofertas\/42"[^>]*>[^<]*Ingeniero de plataforma/);
    expect(html).toContain("Nube Iberia");
    expect(html).toContain("88");
    expect(html).toContain("sueldo");
    expect(html).toContain("viaje");
    expect(html).toContain("Buen encaje");
  });

  it("no pinta subtitulos de estados sin notas en la seccion Notas", () => {
    const calibracion: Calibracion = {
      ...calibracionVacia(),
      totalPositivas: 10,
      totalDescartadas: 10,
      totalDecisiones: 20,
      conNota: 1,
      decisiones: [ofertaDePrueba({ id: 5, estado: "interesa", nota: "Solo esta" })],
      notasPorEstado: [{ estado: "interesa", ofertas: [ofertaDePrueba({ id: 5, estado: "interesa", nota: "Solo esta" })] }],
      variables: [variableDePrueba()],
    };

    const html = renderToStaticMarkup(<InformeCalibracion calibracion={calibracion} />);

    expect(html).toMatch(/<h3[^>]*>[^<]*interesa[^<]*<\/h3>/);
    expect(html).not.toMatch(/<h3[^>]*>[^<]*descartada[^<]*<\/h3>/);
    expect(html).not.toMatch(/<h3[^>]*>[^<]*entrevista[^<]*<\/h3>/);
    expect(html).not.toMatch(/<h3[^>]*>[^<]*aplicada[^<]*<\/h3>/);
  });

  it("indica que ninguna decision tiene nota cuando notasPorEstado esta vacio", () => {
    const calibracion: Calibracion = {
      ...calibracionVacia(),
      totalPositivas: 10,
      totalDescartadas: 10,
      totalDecisiones: 20,
      conNota: 0,
      decisiones: [ofertaDePrueba({ nota: null })],
      notasPorEstado: [],
      variables: [variableDePrueba()],
    };

    const html = renderToStaticMarkup(<InformeCalibracion calibracion={calibracion} />);

    expect(html).toContain("Ninguna decision tiene nota.");
    expect(html).toContain("0 de 20 decisiones con nota");
  });

  it("pinta un textarea de solo lectura con la exportacion Markdown de las decisiones", () => {
    const conNotaDePrueba = ofertaDePrueba({ id: 42, estado: "descartada", nota: "Linea uno\nLinea dos" });
    const decisiones = [
      conNotaDePrueba,
      ofertaDePrueba({ id: 43, estado: "interesa", nota: null, titulo: "Backend & APIs" }),
    ];
    const calibracion: Calibracion = {
      ...calibracionVacia(),
      totalPositivas: 10,
      totalDescartadas: 10,
      totalDecisiones: 20,
      conNota: 1,
      decisiones,
      notasPorEstado: [{ estado: "descartada", ofertas: [conNotaDePrueba] }],
      variables: [variableDePrueba()],
    };

    const html = renderToStaticMarkup(<InformeCalibracion calibracion={calibracion} />);

    expect(html).toMatch(/<textarea[^>]*readonly[^>]*aria-label="Exportacion en Markdown"|<textarea[^>]*aria-label="Exportacion en Markdown"[^>]*readonly/i);
    expect(contenidoTextarea(html)).toBe(generarMarkdownCalibracion(decisiones));
    expect(contenidoTextarea(html)).toContain("> Linea uno");
  });

  it("sigue mostrando las discrepancias junto a la seccion Notas", () => {
    const calibracion: Calibracion = {
      ...calibracionVacia(),
      totalPositivas: 10,
      totalDescartadas: 10,
      totalDecisiones: 20,
      conNota: 1,
      variables: [variableDePrueba()],
      discrepancias: [ofertaDePrueba({ id: 42, estado: "descartada", puntuacion: 88 })],
      notasPorEstado: [{ estado: "descartada", ofertas: [ofertaDePrueba({ id: 42, nota: "Nota" })] }],
      decisiones: [ofertaDePrueba({ id: 42, nota: "Nota" })],
    };

    const html = renderToStaticMarkup(<InformeCalibracion calibracion={calibracion} />);

    expect(html).toContain("Discrepancias");
    expect(html).toMatch(/<a[^>]*href="\/ofertas\/42"[^>]*>[^<]*Ingeniero de plataforma/);
  });
});
