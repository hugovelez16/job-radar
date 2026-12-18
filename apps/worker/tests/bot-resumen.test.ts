import { describe, it, expect } from "vitest";
import {
  LIMITE_TELEGRAM,
  dividirResumen,
  formatearOferta,
} from "../src/bot/resumen.js";
import type { OfertaResumen } from "../src/bot/resumen.js";

const WEB = "https://web.invalid";

function oferta(id: number, overrides: Partial<OfertaResumen> = {}): OfertaResumen {
  return {
    id,
    titulo: `Ingeniero ${id}`,
    empresa: "Acme",
    ubicacion: "Madrid",
    sueldo: "40.000 EUR",
    ...overrides,
  };
}

function ofertaLarga(id: number): OfertaResumen {
  return {
    id,
    titulo: "T".repeat(5000),
    empresa: "E".repeat(5000),
    ubicacion: "U".repeat(5000),
    sueldo: "S".repeat(5000),
  };
}

function idsDeEnlaces(mensajes: string[]): number[] {
  return mensajes.flatMap((mensaje) =>
    [...mensaje.matchAll(/https:\/\/web\.invalid\/ofertas\/(\d+)/g)].map((m) => Number(m[1])),
  );
}

describe("formatearOferta", () => {
  it("devuelve 5 lineas con sueldo y el enlace como ultima linea", () => {
    const texto = formatearOferta(oferta(7), WEB);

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
    const texto = formatearOferta(oferta(7, { sueldo: null }), WEB);

    expect(texto.split("\n")).toHaveLength(4);
    expect(texto).not.toContain("Sueldo:");
  });

  it("devuelve 4 lineas y omite Sueldo cuando el sueldo es cadena vacia", () => {
    const texto = formatearOferta(oferta(7, { sueldo: "" }), WEB);

    expect(texto.split("\n")).toHaveLength(4);
    expect(texto).not.toContain("Sueldo:");
  });

  it("muestra Ubicacion: Sin indicar cuando la ubicacion es null", () => {
    const texto = formatearOferta(oferta(7, { ubicacion: null }), WEB);

    expect(texto).toContain("Ubicacion: Sin indicar");
  });

  it("muestra Ubicacion: Sin indicar cuando la ubicacion es cadena vacia", () => {
    const texto = formatearOferta(oferta(7, { ubicacion: "" }), WEB);

    expect(texto).toContain("Ubicacion: Sin indicar");
  });

  it("no duplica la barra cuando webBaseUrl termina en barra", () => {
    const texto = formatearOferta(oferta(7), `${WEB}/`);
    const lineas = texto.split("\n");

    expect(lineas[lineas.length - 1]).toBe(`${WEB}/ofertas/7`);
    expect(texto).not.toContain("//ofertas");
  });

  it("trunca el titulo a 200 caracteres en total acabando en ...", () => {
    const texto = formatearOferta(oferta(7, { titulo: "x".repeat(5000) }), WEB);

    expect(texto.split("\n")[0]).toBe(`Puesto: ${"x".repeat(197)}...`);
  });

  it("trunca la empresa a 200 caracteres en total acabando en ...", () => {
    const texto = formatearOferta(oferta(7, { empresa: "E".repeat(5000) }), WEB);

    expect(texto.split("\n")[1]).toBe(`Empresa: ${"E".repeat(197)}...`);
  });

  it("no trunca un campo de exactamente 200 caracteres", () => {
    const texto = formatearOferta(oferta(7, { titulo: "y".repeat(200) }), WEB);

    expect(texto.split("\n")[0]).toBe(`Puesto: ${"y".repeat(200)}`);
    expect(texto.split("\n")[0].endsWith("...")).toBe(false);
  });
});

describe("dividirResumen", () => {
  it("devuelve un array vacio cuando no hay ofertas", () => {
    expect(dividirResumen([], WEB)).toEqual([]);
  });

  it("con una oferta devuelve una sola parte con la cabecera y el enlace una vez", () => {
    const partes = dividirResumen([oferta(1)], WEB);

    expect(partes).toHaveLength(1);
    expect(partes[0].startsWith("Ofertas nuevas: 1\n\n")).toBe(true);
    expect(idsDeEnlaces(partes)).toEqual([1]);
  });

  it("la cabecera indica el numero total de ofertas", () => {
    const partes = dividirResumen([oferta(1), oferta(2), oferta(3)], WEB);

    expect(partes[0].startsWith("Ofertas nuevas: 3\n\n")).toBe(true);
  });

  it("separa las ofertas por una linea en blanco dentro de la misma parte", () => {
    const a = oferta(1);
    const b = oferta(2);
    const partes = dividirResumen([a, b], WEB);

    expect(partes).toEqual([
      `Ofertas nuevas: 2\n\n${formatearOferta(a, WEB)}\n\n${formatearOferta(b, WEB)}`,
    ]);
  });

  it("conserva el orden de las ofertas", () => {
    const partes = dividirResumen([oferta(3), oferta(1), oferta(2)], WEB);

    expect(idsDeEnlaces(partes)).toEqual([3, 1, 2]);
  });

  it("con 120 ofertas largas ninguna parte supera el limite y los enlaces aparecen una vez y en orden", () => {
    const ofertas = Array.from({ length: 120 }, (_, i) => ofertaLarga(i + 1));

    const partes = dividirResumen(ofertas, WEB);

    expect(partes.length).toBeGreaterThan(1);
    for (const parte of partes) {
      expect(parte.length).toBeLessThanOrEqual(LIMITE_TELEGRAM);
    }
    expect(idsDeEnlaces(partes)).toEqual(ofertas.map((o) => o.id));
  });

  it("no parte una oferta entre dos mensajes", () => {
    const ofertas = Array.from({ length: 120 }, (_, i) => ofertaLarga(i + 1));

    const partes = dividirResumen(ofertas, WEB);

    for (const parte of partes) {
      const bloques = parte.match(/Puesto: /g)?.length ?? 0;
      const enlaces = idsDeEnlaces([parte]).length;
      expect(bloques).toBe(enlaces);
    }
  });

  it("admite una oferta exactamente hasta el limite en una sola parte", () => {
    // Ofertas pequenas e identicas en tamano (ids de una cifra). Como el tamano
    // total crece con N, buscamos el mayor N que cabe en una sola parte.
    const ofertasPequenas = (n: number): OfertaResumen[] =>
      Array.from({ length: n }, (_, i) => oferta(i + 1, { titulo: "T", empresa: "E", ubicacion: "U", sueldo: "S" }));

    const MAX_N = 500;
    let n = 0;
    for (let candidato = 1; candidato <= MAX_N; candidato++) {
      if (dividirResumen(ofertasPequenas(candidato), WEB).length === 1) {
        n = candidato;
      } else {
        break;
      }
    }
    expect(n).toBeGreaterThan(0);
    expect(n).toBeLessThan(MAX_N);

    const conN = dividirResumen(ofertasPequenas(n), WEB);
    expect(conN).toHaveLength(1);
    expect(conN[0].length).toBeLessThanOrEqual(LIMITE_TELEGRAM);

    const conNMas = dividirResumen(ofertasPequenas(n + 1), WEB);
    expect(conNMas).toHaveLength(2);
    for (const parte of conNMas) {
      expect(parte.length).toBeLessThanOrEqual(LIMITE_TELEGRAM);
    }
    const ids = idsDeEnlaces(conNMas);
    expect(ids).toHaveLength(n + 1);
    expect(new Set(ids).size).toBe(n + 1);
    expect(ids).toEqual(Array.from({ length: n + 1 }, (_, i) => i + 1));
  });

  it("trunca campos de 5000 caracteres sin superar el limite", () => {
    const partes = dividirResumen([ofertaLarga(1)], WEB);

    expect(partes).toHaveLength(1);
    expect(partes[0].length).toBeLessThanOrEqual(LIMITE_TELEGRAM);
    expect(partes[0]).not.toContain("T".repeat(201));
  });
});
