import { describe, it, expect } from "vitest";
import { normalizarNombre, slugsCandidatos } from "../src/discovery/normalizar.js";

describe("normalizarNombre", () => {
  it("quita el sufijo legal S.A. con puntos", () => {
    expect(normalizarNombre("Sopra Steria S.A.")).toBe("sopra steria");
  });

  it("quita diacriticos, comas y sufijos compuestos como S.L.U.", () => {
    expect(normalizarNombre("Telefónica Tech, S.L.U.")).toBe("telefonica tech");
  });

  it("pasa a minusculas, recorta espacios y quita Inc.", () => {
    expect(normalizarNombre("  ACME  Inc. ")).toBe("acme");
  });

  it("sustituye & por and", () => {
    expect(normalizarNombre("Procter & Gamble")).toBe("procter and gamble");
  });

  it("quita sufijos repetidos al final", () => {
    expect(normalizarNombre("Foo Bar Ltd Co.")).toBe("foo bar");
  });

  it("no quita un sufijo legal que no esta al final", () => {
    expect(normalizarNombre("Inc Solutions")).toBe("inc solutions");
  });

  it("convierte la n con tilde en n", () => {
    expect(normalizarNombre("Ñandú Señales")).toBe("nandu senales");
  });

  it("devuelve cadena vacia cuando solo queda un sufijo legal", () => {
    expect(normalizarNombre("Inc.")).toBe("");
  });

  it("devuelve cadena vacia para un nombre sin letras ni digitos", () => {
    expect(normalizarNombre("...")).toBe("");
  });
});

describe("slugsCandidatos", () => {
  it("sin slug de fuente devuelve guiones y sin separadores", () => {
    expect(slugsCandidatos("Sopra Steria S.A.")).toEqual(["sopra-steria", "soprasteria"]);
  });

  it("el slug de la fuente va primero y el maximo es 2 elementos", () => {
    expect(slugsCandidatos("Sopra Steria S.A.", "soprasteria-jobs")).toEqual([
      "soprasteria-jobs",
      "sopra-steria",
    ]);
  });

  it("omite el slug de la fuente que no cumple /^[a-z0-9-]+$/", () => {
    expect(slugsCandidatos("Sopra Steria S.A.", "SopraSteria")).toEqual([
      "sopra-steria",
      "soprasteria",
    ]);
  });

  it("omite el slug de la fuente que contiene espacios o puntos", () => {
    expect(slugsCandidatos("Sopra Steria S.A.", "sopra.steria")).toEqual([
      "sopra-steria",
      "soprasteria",
    ]);
  });

  it("no repite candidatos: un nombre de una sola palabra da un solo slug", () => {
    expect(slugsCandidatos("Acme")).toEqual(["acme"]);
  });

  it("no repite el slug de la fuente si coincide con el normalizado con guiones", () => {
    expect(slugsCandidatos("Nimbus Ejemplo S.L.", "nimbus-ejemplo")).toEqual([
      "nimbus-ejemplo",
      "nimbusejemplo",
    ]);
  });

  it("convierte & en and dentro del slug", () => {
    expect(slugsCandidatos("Procter & Gamble")).toEqual([
      "procter-and-gamble",
      "procterandgamble",
    ]);
  });

  it("devuelve lista vacia si el nombre normalizado es vacio", () => {
    expect(slugsCandidatos("   ")).toEqual([]);
    expect(slugsCandidatos("Inc.")).toEqual([]);
  });

  it("devuelve lista vacia aunque haya slug de la fuente si el nombre normalizado es vacio", () => {
    expect(slugsCandidatos("...", "acme")).toEqual([]);
  });
});
