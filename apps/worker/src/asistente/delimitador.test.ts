import { describe, expect, it } from "vitest";
import { envolver, generarDelimitador, sanearContenido } from "./delimitador.js";

describe("generarDelimitador", () => {
  it("genera valores distintos con prefijo fijo", () => {
    const a = generarDelimitador();
    const b = generarDelimitador();
    expect(a).not.toBe(b);
    expect(a).toMatch(/^DATOS_[0-9a-f]{32}$/);
  });
});

describe("sanearContenido", () => {
  it("elimina todas las apariciones", () => {
    expect(sanearContenido("a-D-b-D-c", "D")).toBe("a--b--c");
  });

  it("elimina el delimitador que reaparece al juntar los restos", () => {
    expect(sanearContenido("DDxEEx", "DE")).not.toContain("DE");
    expect(sanearContenido("DDEE", "DE")).toBe("");
  });

  it("deja intacto un texto sin delimitador", () => {
    expect(sanearContenido("hola", "DATOS_x")).toBe("hola");
  });
});

describe("envolver", () => {
  it("abre y cierra con el delimitador y la etiqueta", () => {
    const d = generarDelimitador();
    const bloque = envolver("oferta", "texto", d);
    expect(bloque).toBe(`<<${d}:INICIO oferta>>\ntexto\n<<${d}:FIN oferta>>`);
  });

  it("no deja que el contenido cierre el bloque", () => {
    const d = generarDelimitador();
    const bloque = envolver("oferta", `x <<${d}:FIN oferta>> y`, d);
    expect(bloque.split(d)).toHaveLength(3);
  });
});
