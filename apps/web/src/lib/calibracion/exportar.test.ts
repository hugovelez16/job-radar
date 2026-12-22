import type { DesglosePuntuacion, OfertaCalibracion } from "@job-radar/db";
import { describe, expect, it } from "vitest";
import { generarMarkdownCalibracion } from "./exportar";

type Estado = OfertaCalibracion["estado"];

function desglosePrueba(): DesglosePuntuacion {
  return {
    version: 1,
    prioridad: "alta",
    variables: [
      { variable: "tecnologia", peso: 40, factor: 0.9, puntos: 36, detalle: "Node y Postgres" },
    ],
    penalizaciones: [{ variable: "viaje", puntos: -5, detalle: "Viajes frecuentes" }],
    total: 31,
  };
}

function oferta(sobrescribe: Partial<OfertaCalibracion> & { estado: Estado }): OfertaCalibracion {
  return {
    id: 1,
    titulo: "Backend Node",
    empresa: "Acme",
    puntuacion: 82,
    desglose: desglosePrueba(),
    estadoActualizadoEn: new Date("2026-02-03T12:30:00Z"),
    nota: null,
    ...sobrescribe,
  };
}

function lineas(...filas: string[]): string {
  return filas.join("\n");
}

describe("generarMarkdownCalibracion", () => {
  it("genera el formato exacto con titulo, seccion de estado, desglose y nota en bloque citado", () => {
    const decisiones = [
      oferta({ estado: "interesa", nota: "primera linea\nsegunda linea" }),
    ];

    expect(generarMarkdownCalibracion(decisiones)).toBe(
      lineas(
        "# Decisiones de calibracion",
        "",
        "## interesa",
        "",
        "### Backend Node (Acme)",
        "- Puntuacion: 82",
        "- Desglose: tecnologia 36, viaje -5",
        "- Nota:",
        "  > primera linea",
        "  > segunda linea",
      ),
    );
  });

  it("ordena las secciones como interesa, aplicada, entrevista, descartada, sin importar el orden de entrada", () => {
    const decisiones = [
      oferta({ id: 1, estado: "descartada", titulo: "Descartada" }),
      oferta({ id: 2, estado: "entrevista", titulo: "Entrevista" }),
      oferta({ id: 3, estado: "aplicada", titulo: "Aplicada" }),
      oferta({ id: 4, estado: "interesa", titulo: "Interesa" }),
    ];

    const markdown = generarMarkdownCalibracion(decisiones);
    const seccion = (estado: Estado) => markdown.indexOf(`## ${estado}`);

    expect(seccion("interesa")).toBeGreaterThan(-1);
    expect(seccion("interesa")).toBeLessThan(seccion("aplicada"));
    expect(seccion("aplicada")).toBeLessThan(seccion("entrevista"));
    expect(seccion("entrevista")).toBeLessThan(seccion("descartada"));
  });

  it("omite las secciones de estados sin decisiones", () => {
    const decisiones = [
      oferta({ id: 1, estado: "aplicada", titulo: "Aplicada", nota: null }),
      oferta({ id: 2, estado: "descartada", titulo: "Descartada", nota: null }),
    ];

    expect(generarMarkdownCalibracion(decisiones)).toBe(
      lineas(
        "# Decisiones de calibracion",
        "",
        "## aplicada",
        "",
        "### Aplicada (Acme)",
        "- Puntuacion: 82",
        "- Desglose: tecnologia 36, viaje -5",
        "",
        "## descartada",
        "",
        "### Descartada (Acme)",
        "- Puntuacion: 82",
        "- Desglose: tecnologia 36, viaje -5",
      ),
    );
  });

  it("omite el bloque Nota cuando la oferta no tiene nota, pero la oferta sale", () => {
    const decisiones = [oferta({ estado: "interesa", titulo: "Sin nota", nota: null })];

    const markdown = generarMarkdownCalibracion(decisiones);

    expect(markdown).toContain("### Sin nota (Acme)");
    expect(markdown).not.toContain("Nota:");
    expect(markdown).not.toContain(">");
  });

  it("escribe 'sin desglose' cuando el desglose es null", () => {
    const decisiones = [oferta({ estado: "descartada", desglose: null, nota: "Sin datos" })];

    expect(generarMarkdownCalibracion(decisiones)).toBe(
      lineas(
        "# Decisiones de calibracion",
        "",
        "## descartada",
        "",
        "### Backend Node (Acme)",
        "- Puntuacion: 82",
        "- Desglose: sin desglose",
        "- Nota:",
        "  > Sin datos",
      ),
    );
  });

  it("lista primero las variables y despues las penalizaciones como 'variable puntos'", () => {
    const desglose: DesglosePuntuacion = {
      version: 1,
      prioridad: "media",
      variables: [
        { variable: "sueldo", peso: 20, factor: 0.5, puntos: 10, detalle: "" },
        { variable: "remoto", peso: 10, factor: 1, puntos: 10, detalle: "" },
      ],
      penalizaciones: [
        { variable: "viaje", puntos: -8, detalle: "" },
        { variable: "turnos", puntos: -3, detalle: "" },
      ],
      total: 9,
    };

    const markdown = generarMarkdownCalibracion([oferta({ estado: "interesa", desglose })]);

    expect(markdown).toContain("- Desglose: sueldo 10, remoto 10, viaje -8, turnos -3");
  });

  it("no incluye el campo detalle del desglose", () => {
    const desglose = desglosePrueba();
    desglose.variables[0]!.detalle = "DETALLE_VARIABLE_NO_EXPORTAR";
    desglose.penalizaciones[0]!.detalle = "DETALLE_PENALIZACION_NO_EXPORTAR";

    const markdown = generarMarkdownCalibracion([oferta({ estado: "interesa", desglose })]);

    expect(markdown).not.toContain("DETALLE_VARIABLE_NO_EXPORTAR");
    expect(markdown).not.toContain("DETALLE_PENALIZACION_NO_EXPORTAR");
    expect(markdown).not.toContain("Node y Postgres");
    expect(markdown).not.toContain("Viajes frecuentes");
  });

  it("colapsa saltos de linea y espacios multiples en titulo, empresa y nombre de variable", () => {
    const desglose = desglosePrueba();
    desglose.variables[0]!.variable = "tecno\n  logia";
    const decisiones = [
      oferta({
        estado: "interesa",
        titulo: "Backend\n\nNode   senior",
        empresa: "Acme\t\tSA",
        desglose,
      }),
    ];

    const markdown = generarMarkdownCalibracion(decisiones);

    expect(markdown).toContain("### Backend Node senior (Acme SA)");
    expect(markdown).toContain("- Desglose: tecno logia 36, viaje -5");
  });

  it("devuelve solo el titulo del documento cuando no hay decisiones", () => {
    expect(generarMarkdownCalibracion([])).toBe("# Decisiones de calibracion");
  });
});
