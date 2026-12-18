import { describe, it, expect } from "vitest";
import { terminosDeBusqueda } from "../src/discovery/perfil-busqueda.js";

describe("terminosDeBusqueda", () => {
  it("devuelve prioritarios seguidos de aceptables", () => {
    const perfil = {
      puestos: {
        prioritarios: ["DevOps", "SRE"],
        aceptables: ["Platform Engineer"],
      },
    };

    expect(terminosDeBusqueda(perfil)).toEqual(["DevOps", "SRE", "Platform Engineer"]);
  });

  it("no usa baja_prioridad", () => {
    const perfil = {
      puestos: {
        prioritarios: ["DevOps"],
        aceptables: [],
        baja_prioridad: ["Soporte tecnico"],
      },
    };

    expect(terminosDeBusqueda(perfil)).toEqual(["DevOps"]);
  });

  it("recorta espacios y descarta cadenas vacias", () => {
    const perfil = {
      puestos: {
        prioritarios: ["  SRE  ", "", "   "],
        aceptables: ["\tCloud\n"],
      },
    };

    expect(terminosDeBusqueda(perfil)).toEqual(["SRE", "Cloud"]);
  });

  it("elimina duplicados comparando en minusculas y conserva la primera aparicion", () => {
    const perfil = {
      puestos: {
        prioritarios: ["DevOps"],
        aceptables: ["devops", "Cloud", "CLOUD"],
      },
    };

    expect(terminosDeBusqueda(perfil)).toEqual(["DevOps", "Cloud"]);
  });

  it("si falta aceptables devuelve solo los prioritarios", () => {
    const perfil = { puestos: { prioritarios: ["DevOps"] } };

    expect(terminosDeBusqueda(perfil)).toEqual(["DevOps"]);
  });

  it("si falta prioritarios devuelve solo los aceptables", () => {
    const perfil = { puestos: { aceptables: ["Cloud"] } };

    expect(terminosDeBusqueda(perfil)).toEqual(["Cloud"]);
  });

  it("si puestos falta devuelve lista vacia", () => {
    expect(terminosDeBusqueda({ nombre: "Ficticio" })).toEqual([]);
  });

  it("si puestos no es un objeto devuelve lista vacia", () => {
    expect(terminosDeBusqueda({ puestos: "DevOps" })).toEqual([]);
  });

  it("si el perfil no es un objeto devuelve lista vacia", () => {
    expect(terminosDeBusqueda(undefined)).toEqual([]);
    expect(terminosDeBusqueda(null)).toEqual([]);
    expect(terminosDeBusqueda("perfil")).toEqual([]);
  });

  it("listas vacias devuelven lista vacia", () => {
    const perfil = { puestos: { prioritarios: [], aceptables: [] } };

    expect(terminosDeBusqueda(perfil)).toEqual([]);
  });
});
