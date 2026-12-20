import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";
import { cargarPerfil, type Perfil } from "../src/scoring/perfil.js";
import { evaluarRechazoExperiencia } from "../src/scoring/reglas.js";

const RUTA_PERFIL_REAL = fileURLToPath(new URL("../../../config/perfil.yaml", import.meta.url));

// Umbral y niveles fijados aqui, independientes del yaml real: el test describe la regla, no el perfil.
function perfilCon(descartarDesdeAnos: number, nivelesDescartados: Perfil["experiencia_pedida"]["niveles_descartados"]): Perfil {
  const base = cargarPerfil(RUTA_PERFIL_REAL);
  return {
    ...base,
    experiencia_pedida: {
      ...base.experiencia_pedida,
      descartar_desde_anos: descartarDesdeAnos,
      niveles_descartados: nivelesDescartados,
    },
  };
}

const perfil = perfilCon(5, ["senior", "direccion_tecnica"]);

describe("evaluarRechazoExperiencia, anos de experiencia", () => {
  it("rechaza 6 anos con umbral 5 y el motivo empieza por pide 6 anos de experiencia", () => {
    const motivo = evaluarRechazoExperiencia(6, null, perfil);

    expect(motivo).not.toBeNull();
    expect(motivo).toMatch(/^pide 6 anos de experiencia/);
  });

  it("rechaza exactamente 5 anos con umbral 5", () => {
    expect(evaluarRechazoExperiencia(5, null, perfil)).toMatch(/^pide 5 anos de experiencia/);
  });

  it("pasa 2 anos con umbral 5", () => {
    expect(evaluarRechazoExperiencia(2, null, perfil)).toBeNull();
  });

  it("pasa cuando la oferta no dice los anos", () => {
    expect(evaluarRechazoExperiencia(null, null, perfil)).toBeNull();
  });

  it("pasa un rango de 3 a 7 anos: decide el minimo, que es 3", () => {
    expect(evaluarRechazoExperiencia(3, null, perfil)).toBeNull();
  });
});

describe("evaluarRechazoExperiencia, nivel del puesto", () => {
  it("rechaza direccion_tecnica (Lead) con el motivo que empieza por nivel direccion_tecnica", () => {
    const motivo = evaluarRechazoExperiencia(null, "direccion_tecnica", perfil);

    expect(motivo).not.toBeNull();
    expect(motivo).toMatch(/^nivel direccion_tecnica/);
  });

  it("rechaza senior con el motivo que empieza por nivel senior", () => {
    const motivo = evaluarRechazoExperiencia(null, "senior", perfil);

    expect(motivo).not.toBeNull();
    expect(motivo).toMatch(/^nivel senior/);
  });

  it.each([["medio"], ["junior"], ["desconocido"], [null]])("no rechaza el nivel %s", (nivel) => {
    expect(evaluarRechazoExperiencia(null, nivel, perfil)).toBeNull();
  });

  it("no rechaza un nivel fuera de niveles_descartados aunque los anos esten por debajo del umbral", () => {
    expect(evaluarRechazoExperiencia(2, "junior", perfil)).toBeNull();
  });
});

describe("evaluarRechazoExperiencia, precedencia", () => {
  it("con 6 anos y nivel senior el motivo es el de anos, no el de nivel", () => {
    const motivo = evaluarRechazoExperiencia(6, "senior", perfil);

    expect(motivo).toMatch(/^pide 6 anos de experiencia/);
    expect(motivo).not.toMatch(/^nivel/);
  });

  it("con 2 anos y nivel senior rechaza por el nivel, porque los anos no alcanzan el umbral", () => {
    expect(evaluarRechazoExperiencia(2, "senior", perfil)).toMatch(/^nivel senior/);
  });
});
