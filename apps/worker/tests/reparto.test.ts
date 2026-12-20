import { describe, expect, it } from "vitest";
import { repartirPorEmpresa } from "../src/scoring/reparto.js";

type Item = { empresaId: number; nombre: string };

function item(empresaId: number, nombre: string): Item {
  return { empresaId, nombre };
}

describe("repartirPorEmpresa", () => {
  it("con lista vacia devuelve lista vacia", () => {
    expect(repartirPorEmpresa([])).toEqual([]);
  });

  it("con una sola empresa conserva el orden de entrada", () => {
    const lista = [item(1, "a"), item(1, "b"), item(1, "c")];

    const resultado = repartirPorEmpresa(lista);

    expect(resultado.map((x) => x.nombre)).toEqual(["a", "b", "c"]);
  });

  it("con tres empresas y una que supera el reparto, intercala por rondas", () => {
    // Empresa 1 con 6 ofertas, empresa 2 con 1, empresa 3 con 2.
    const lista = [
      item(1, "e1a"),
      item(1, "e1b"),
      item(1, "e1c"),
      item(1, "e1d"),
      item(1, "e1e"),
      item(1, "e1f"),
      item(2, "e2a"),
      item(3, "e3a"),
      item(3, "e3b"),
    ];

    const resultado = repartirPorEmpresa(lista);

    expect(resultado.map((x) => x.nombre)).toEqual([
      "e1a",
      "e2a",
      "e3a",
      "e1b",
      "e3b",
      "e1c",
      "e1d",
      "e1e",
      "e1f",
    ]);
  });

  it("ordena las empresas por su primera aparicion en la lista", () => {
    const lista = [item(2, "e2a"), item(1, "e1a"), item(2, "e2b"), item(3, "e3a"), item(1, "e1b")];

    const resultado = repartirPorEmpresa(lista);

    expect(resultado.map((x) => x.nombre)).toEqual(["e2a", "e1a", "e3a", "e2b", "e1b"]);
  });

  it("no muta la lista de entrada", () => {
    const lista = Object.freeze([
      item(1, "e1a"),
      item(1, "e1b"),
      item(2, "e2a"),
    ]);
    const copiaAntes = lista.map((x) => ({ ...x }));

    const resultado = repartirPorEmpresa(lista);

    expect(lista).toEqual(copiaAntes);
    expect(resultado).not.toBe(lista);
  });

  it("devuelve todos los elementos de la entrada, sin perder ni duplicar ninguno", () => {
    const lista = [
      item(1, "e1a"),
      item(2, "e2a"),
      item(1, "e1b"),
      item(3, "e3a"),
      item(1, "e1c"),
      item(2, "e2b"),
    ];

    const resultado = repartirPorEmpresa(lista);

    expect(resultado).toHaveLength(lista.length);
    expect([...resultado.map((x) => x.nombre)].sort()).toEqual(
      [...lista.map((x) => x.nombre)].sort(),
    );
  });
});
