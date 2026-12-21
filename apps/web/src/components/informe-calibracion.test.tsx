import type { DesglosePuntuacion, OfertaCalibracion } from "@job-radar/db";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Calibracion, VariableCalibracion } from "../lib/calibracion/calcular";
import { InformeCalibracion } from "./informe-calibracion";

function calibracionVacia(): Calibracion {
  return {
    totalPositivas: 0,
    totalDescartadas: 0,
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
    ...sobrescribe,
  };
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
});
