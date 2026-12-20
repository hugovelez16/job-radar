import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const RUTA_ICONO_SVG = new URL("./icon.svg", import.meta.url);
const RUTA_FAVICON = new URL("./favicon.ico", import.meta.url);

const EMOJI = /\p{Extended_Pictographic}/u;

describe("icono SVG de la aplicacion", () => {
  it("existe el fichero icon.svg", () => {
    expect(existsSync(RUTA_ICONO_SVG)).toBe(true);
  });

  it("empieza por la etiqueta svg y declara el espacio de nombres SVG", () => {
    const contenido = readFileSync(RUTA_ICONO_SVG, "utf8");

    expect(contenido.trimStart().startsWith("<svg")).toBe(true);
    expect(contenido).toContain('xmlns="http://www.w3.org/2000/svg"');
  });

  it("incluye variante para tema claro y oscuro con prefers-color-scheme: dark", () => {
    const contenido = readFileSync(RUTA_ICONO_SVG, "utf8");

    expect(contenido).toContain("prefers-color-scheme: dark");
  });

  it("no usa texto ni tipografia externa ni emojis", () => {
    const contenido = readFileSync(RUTA_ICONO_SVG, "utf8");

    expect(contenido).not.toMatch(/<text\b/);
    expect(contenido).not.toContain("font-family");
    expect(contenido).not.toMatch(EMOJI);
  });
});

describe("favicon.ico de la aplicacion", () => {
  it("existe el fichero favicon.ico", () => {
    expect(existsSync(RUTA_FAVICON)).toBe(true);
  });

  it("tiene cabecera ICO (00 00 01 00)", () => {
    const bytes = readFileSync(RUTA_FAVICON);

    expect(bytes.subarray(0, 4).toString("hex")).toBe("00000100");
  });
});
