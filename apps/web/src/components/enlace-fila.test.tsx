import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { EnlaceFila, alPulsarEnlaceFila, debeCancelarNavegacion } from "./enlace-fila";

describe("EnlaceFila", () => {
  it("renderiza un unico enlace con href, className y el texto hijo", () => {
    const html = renderToStaticMarkup(
      <EnlaceFila href="/ofertas/7" className="enlace-prueba">
        Ingeniero DevOps
      </EnlaceFila>,
    );

    expect(html.match(/<a\b/g) ?? []).toHaveLength(1);
    expect(html).toMatch(/<a\b[^>]*href="\/ofertas\/7"/);
    expect(html).toMatch(/<a\b[^>]*class="enlace-prueba"/);
    expect(html).toMatch(/>Ingeniero DevOps<\/a>$/);
  });
});

describe("debeCancelarNavegacion", () => {
  it("devuelve false para seleccion vacia, solo espacios, null y undefined", () => {
    expect(debeCancelarNavegacion({ toString: () => "" })).toBe(false);
    expect(debeCancelarNavegacion({ toString: () => "   \t\n " })).toBe(false);
    expect(debeCancelarNavegacion(null)).toBe(false);
    expect(debeCancelarNavegacion(undefined)).toBe(false);
  });

  it("devuelve true cuando la seleccion tiene texto", () => {
    expect(debeCancelarNavegacion({ toString: () => "texto" })).toBe(true);
    expect(debeCancelarNavegacion({ toString: () => "  texto  " })).toBe(true);
  });
});

describe("alPulsarEnlaceFila", () => {
  it("cancela la navegacion solo cuando hay texto seleccionado", () => {
    const conSeleccion = { preventDefault: vi.fn() };
    alPulsarEnlaceFila(conSeleccion, { toString: () => "texto" });
    expect(conSeleccion.preventDefault).toHaveBeenCalledTimes(1);

    const sinTexto = { preventDefault: vi.fn() };
    alPulsarEnlaceFila(sinTexto, { toString: () => "  " });
    expect(sinTexto.preventDefault).not.toHaveBeenCalled();

    const sinSeleccion = { preventDefault: vi.fn() };
    alPulsarEnlaceFila(sinSeleccion, null);
    expect(sinSeleccion.preventDefault).not.toHaveBeenCalled();
  });
});

describe("lista-ofertas.module.css (filas clicables)", () => {
  const css = readFileSync(new URL("./lista-ofertas.module.css", import.meta.url), "utf8");

  function bloquesCon(selector: RegExp): string[] {
    return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter(([, sel]) => selector.test(sel ?? ""))
      .map(([, , cuerpo]) => cuerpo ?? "");
  }

  it("el enlace del titulo cubre toda la fila con ::after absoluto e inset 0", () => {
    const bloques = bloquesCon(/\.enlaceOferta::after\b/);
    expect(bloques.some((b) => /position:\s*absolute/.test(b) && /inset:\s*0\b/.test(b))).toBe(
      true,
    );
  });

  it("la fila es el contenedor de posicionamiento y muestra cursor pointer", () => {
    const bloques = bloquesCon(/\.tabla\s+tbody\s+tr\s*$/);
    expect(bloques.some((b) => /position:\s*relative/.test(b) && /cursor:\s*pointer/.test(b))).toBe(
      true,
    );
  });

  it("define estilo de foco visible sobre la fila con :focus-within", () => {
    const bloques = bloquesCon(/tbody\s+tr:focus-within\b/);
    expect(bloques.length).toBeGreaterThan(0);
    expect(
      bloques.some((b) => /var\(--row-hover\)/.test(b) && /(outline|box-shadow)\s*:/.test(b)),
    ).toBe(true);
  });

  it("mantiene el estilo de :hover sobre la fila", () => {
    const bloques = bloquesCon(/tbody\s+tr:hover\b/);
    expect(bloques.length).toBeGreaterThan(0);
  });
});
