import { describe, it, expect } from "vitest";
import {
  cabeceraResumen,
  esDestacada,
  formatearOferta,
  ordenarParaResumen,
} from "../src/bot/resumen.js";
import type { OfertaResumen } from "../src/bot/resumen.js";

const WEB = "https://web.invalid";
const UMBRAL = 80;

function oferta(id: number, overrides: Partial<OfertaResumen> = {}): OfertaResumen {
  return {
    id,
    titulo: `Ingeniero ${id}`,
    empresa: "Acme",
    ubicacion: "Madrid",
    sueldo: "40.000 EUR",
    puntuacion: null,
    puedeCandidatar: false,
    ...overrides,
  };
}

function idsEnOrden(ofertas: OfertaResumen[]): number[] {
  return ofertas.map((o) => o.id);
}

describe("esDestacada", () => {
  it("es false cuando la puntuacion es null", () => {
    expect(esDestacada(oferta(1, { puntuacion: null }), UMBRAL)).toBe(false);
  });

  it("es true cuando la puntuacion es exactamente el umbral (>= incluido)", () => {
    expect(esDestacada(oferta(1, { puntuacion: UMBRAL }), UMBRAL)).toBe(true);
  });

  it("es true cuando la puntuacion supera el umbral", () => {
    expect(esDestacada(oferta(1, { puntuacion: 95 }), UMBRAL)).toBe(true);
  });

  it("es false cuando la puntuacion queda un punto por debajo del umbral", () => {
    expect(esDestacada(oferta(1, { puntuacion: UMBRAL - 1 }), UMBRAL)).toBe(false);
  });

  it("con umbral 0 una puntuacion 0 es destacada", () => {
    expect(esDestacada(oferta(1, { puntuacion: 0 }), 0)).toBe(true);
  });
});

describe("ordenarParaResumen", () => {
  it("devuelve un array vacio cuando no hay ofertas", () => {
    expect(ordenarParaResumen([], UMBRAL)).toEqual([]);
  });

  it("pone las destacadas primero, ordenadas por puntuacion descendente", () => {
    const ofertas = [
      oferta(1, { puntuacion: 82 }),
      oferta(2, { puntuacion: 91 }),
      oferta(3, { puntuacion: 80 }),
    ];

    expect(idsEnOrden(ordenarParaResumen(ofertas, UMBRAL))).toEqual([2, 1, 3]);
  });

  it("deja el resto de ofertas (no destacadas y sin puntuacion) despues, en el orden recibido", () => {
    const ofertas = [
      oferta(1, { puntuacion: null }),
      oferta(2, { puntuacion: 30 }),
      oferta(3, { puntuacion: 85 }),
      oferta(4, { puntuacion: null }),
      oferta(5, { puntuacion: 10 }),
    ];

    expect(idsEnOrden(ordenarParaResumen(ofertas, UMBRAL))).toEqual([3, 1, 2, 4, 5]);
  });

  it("es estable: destacadas con la misma puntuacion conservan el orden recibido", () => {
    const ofertas = [
      oferta(5, { puntuacion: 90 }),
      oferta(2, { puntuacion: 90 }),
      oferta(9, { puntuacion: 90 }),
    ];

    expect(idsEnOrden(ordenarParaResumen(ofertas, UMBRAL))).toEqual([5, 2, 9]);
  });

  it("no muta el array de entrada", () => {
    const ofertas = [oferta(1, { puntuacion: 10 }), oferta(2, { puntuacion: 99 })];
    const copia = [...ofertas];

    ordenarParaResumen(ofertas, UMBRAL);

    expect(ofertas).toEqual(copia);
    expect(idsEnOrden(ofertas)).toEqual([1, 2]);
  });

  it("con todas las ofertas por debajo del umbral mantiene el orden recibido", () => {
    const ofertas = [oferta(3, { puntuacion: 40 }), oferta(1, { puntuacion: 60 })];

    expect(idsEnOrden(ordenarParaResumen(ofertas, UMBRAL))).toEqual([3, 1]);
  });
});

describe("cabeceraResumen", () => {
  it("indica solo el numero de ofertas cuando no hay destacadas", () => {
    expect(cabeceraResumen([oferta(1), oferta(2), oferta(3)], UMBRAL)).toBe(
      "Ofertas nuevas: 3",
    );
  });

  it("anade la linea de destacadas con el umbral y el recuento cuando hay destacadas", () => {
    const ofertas = [
      oferta(1, { puntuacion: 85 }),
      oferta(2, { puntuacion: 40 }),
      oferta(3, { puntuacion: 80 }),
    ];

    expect(cabeceraResumen(ofertas, UMBRAL)).toBe(
      "Ofertas nuevas: 3\nDestacadas (puntuacion >= 80): 2",
    );
  });

  it("no anade linea de destacadas cuando ninguna oferta supera el umbral", () => {
    const ofertas = [oferta(1, { puntuacion: 79 }), oferta(2, { puntuacion: null })];

    expect(cabeceraResumen(ofertas, UMBRAL)).not.toContain("Destacadas");
  });

  it("refleja el umbral recibido en la linea de destacadas", () => {
    const ofertas = [oferta(1, { puntuacion: 60 })];

    expect(cabeceraResumen(ofertas, 50)).toBe(
      "Ofertas nuevas: 1\nDestacadas (puntuacion >= 50): 1",
    );
  });
});

describe("formatearOferta", () => {
  it("devuelve 5 lineas con sueldo y el enlace como ultima linea cuando no tiene puntuacion", () => {
    const texto = formatearOferta(oferta(7), WEB, UMBRAL);

    expect(texto).toBe(
      [
        "Puesto: Ingeniero 7",
        "Empresa: Acme",
        "Ubicacion: Madrid",
        "Sueldo: 40.000 EUR",
        `${WEB}/ofertas/7`,
      ].join("\n"),
    );
  });

  it("devuelve 4 lineas y omite Sueldo cuando el sueldo es null", () => {
    const texto = formatearOferta(oferta(7, { sueldo: null }), WEB, UMBRAL);

    expect(texto.split("\n")).toHaveLength(4);
    expect(texto).not.toContain("Sueldo:");
  });

  it("devuelve 4 lineas y omite Sueldo cuando el sueldo es cadena vacia", () => {
    const texto = formatearOferta(oferta(7, { sueldo: "" }), WEB, UMBRAL);

    expect(texto.split("\n")).toHaveLength(4);
    expect(texto).not.toContain("Sueldo:");
  });

  it("muestra Ubicacion: Sin indicar cuando la ubicacion es null", () => {
    const texto = formatearOferta(oferta(7, { ubicacion: null }), WEB, UMBRAL);

    expect(texto).toContain("Ubicacion: Sin indicar");
  });

  it("muestra Ubicacion: Sin indicar cuando la ubicacion es cadena vacia", () => {
    const texto = formatearOferta(oferta(7, { ubicacion: "" }), WEB, UMBRAL);

    expect(texto).toContain("Ubicacion: Sin indicar");
  });

  it("no duplica la barra cuando webBaseUrl termina en barra", () => {
    const texto = formatearOferta(oferta(7), `${WEB}/`, UMBRAL);
    const lineas = texto.split("\n");

    expect(lineas[lineas.length - 1]).toBe(`${WEB}/ofertas/7`);
    expect(texto).not.toContain("//ofertas");
  });

  it("trunca el titulo a 200 caracteres en total acabando en ...", () => {
    const texto = formatearOferta(oferta(7, { titulo: "x".repeat(5000) }), WEB, UMBRAL);

    expect(texto.split("\n")[0]).toBe(`Puesto: ${"x".repeat(197)}...`);
  });

  it("trunca la empresa a 200 caracteres en total acabando en ...", () => {
    const texto = formatearOferta(oferta(7, { empresa: "E".repeat(5000) }), WEB, UMBRAL);

    expect(texto.split("\n")[1]).toBe(`Empresa: ${"E".repeat(197)}...`);
  });

  it("no trunca un campo de exactamente 200 caracteres", () => {
    const texto = formatearOferta(oferta(7, { titulo: "y".repeat(200) }), WEB, UMBRAL);

    expect(texto.split("\n")[0]).toBe(`Puesto: ${"y".repeat(200)}`);
    expect(texto.split("\n")[0].endsWith("...")).toBe(false);
  });

  it("antepone la linea [DESTACADA] Puntuacion cuando la oferta es destacada", () => {
    const texto = formatearOferta(oferta(7, { puntuacion: 92 }), WEB, UMBRAL);

    expect(texto.split("\n")[0]).toBe("[DESTACADA] Puntuacion: 92");
    expect(texto.split("\n")[1]).toBe("Puesto: Ingeniero 7");
  });

  it("incluye [DESTACADA] para una puntuacion exactamente igual al umbral", () => {
    const texto = formatearOferta(oferta(7, { puntuacion: UMBRAL }), WEB, UMBRAL);

    expect(texto.split("\n")[0]).toBe(`[DESTACADA] Puntuacion: ${UMBRAL}`);
  });

  it("muestra la linea Puntuacion sin marca [DESTACADA] cuando hay puntuacion por debajo del umbral", () => {
    const texto = formatearOferta(oferta(7, { puntuacion: 45 }), WEB, UMBRAL);

    expect(texto).toContain("Puntuacion: 45");
    expect(texto).not.toContain("[DESTACADA]");
  });

  it("no muestra ninguna linea de puntuacion cuando la puntuacion es null", () => {
    const texto = formatearOferta(oferta(7, { puntuacion: null }), WEB, UMBRAL);

    expect(texto).not.toContain("Puntuacion");
    expect(texto).not.toContain("[DESTACADA]");
  });

  it("el enlace sigue siendo la ultima linea de una oferta destacada", () => {
    const texto = formatearOferta(oferta(7, { puntuacion: 99 }), WEB, UMBRAL);
    const lineas = texto.split("\n");

    expect(lineas[lineas.length - 1]).toBe(`${WEB}/ofertas/7`);
  });
});
