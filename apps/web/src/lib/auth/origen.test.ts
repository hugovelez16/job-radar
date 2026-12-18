import { describe, expect, it } from "vitest";
import { origenDe } from "./origen";

function conCabecera(valor?: string) {
  const headers = new Headers();
  if (valor !== undefined) {
    headers.set("x-forwarded-for", valor);
  }
  return { headers };
}

describe("origenDe", () => {
  it("usa la ultima entrada ante una cabecera falsificada", () => {
    expect(origenDe(conCabecera("1.1.1.1, 2.2.2.2, 9.9.9.9"))).toBe("9.9.9.9");
  });

  it("recorta espacios de la ultima entrada", () => {
    expect(origenDe(conCabecera("1.1.1.1,   9.9.9.9  "))).toBe("9.9.9.9");
  });

  it("sin cabecera devuelve desconocido", () => {
    expect(origenDe(conCabecera())).toBe("desconocido");
  });

  it("con cabecera vacia devuelve desconocido", () => {
    expect(origenDe(conCabecera(""))).toBe("desconocido");
  });
});
