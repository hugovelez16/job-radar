import { fileURLToPath } from "node:url";
import { describe, it, expect, beforeAll } from "vitest";
import type { OfertaNormalizada } from "../src/connectors/types.js";
import { cargarPerfil, type Perfil } from "../src/scoring/perfil.js";
import { evaluarFiltroPrevio } from "../src/scoring/reglas.js";

const RUTA_PERFIL_REAL = fileURLToPath(new URL("../../../config/perfil.yaml", import.meta.url));

// Oferta de backend remota en Espana, sin sueldo: pasa el filtro previo por defecto.
function oferta(overrides: Partial<OfertaNormalizada> = {}): OfertaNormalizada {
  return {
    ats: "greenhouse",
    slug: "empresa-1",
    idExterno: "1",
    titulo: "Ingeniero/a de backend",
    texto: "Descripcion de la oferta",
    ubicacion: "Remoto, Espana",
    url: "https://ejemplo.invalid/empresa-1/jobs/1",
    ...overrides,
  };
}

describe("evaluarFiltroPrevio", () => {
  let PERFIL: Perfil;
  beforeAll(() => {
    PERFIL = cargarPerfil(RUTA_PERFIL_REAL);
  });

  describe("descarta", () => {
    it("un titulo que contiene un descarte del perfil", () => {
      const resultado = evaluarFiltroPrevio(oferta({ titulo: "Desarrollador frontend" }), PERFIL);

      expect(resultado.decision).toBe("descartar");
      expect(resultado.motivos).toContain("descarte: Desarrollo frontend a mano");
    });

    it("una ubicacion presencial fuera de Europa, con motivo que empieza por ubicacion:", () => {
      const resultado = evaluarFiltroPrevio(oferta({ ubicacion: "Austin, Texas" }), PERFIL);

      expect(resultado.decision).toBe("descartar");
      expect(resultado.motivos.some((motivo) => motivo.startsWith("ubicacion:"))).toBe(true);
    });

    it("una ubicacion de Nueva York, con motivo que empieza por ubicacion:", () => {
      const resultado = evaluarFiltroPrevio(oferta({ ubicacion: "New York, NY" }), PERFIL);

      expect(resultado.decision).toBe("descartar");
      expect(resultado.motivos.some((motivo) => motivo.startsWith("ubicacion:"))).toBe(true);
    });

    it("una ubicacion remota limitada a Estados Unidos", () => {
      const resultado = evaluarFiltroPrevio(
        oferta({ ubicacion: "Remoto, Estados Unidos" }),
        PERFIL,
      );

      expect(resultado.decision).toBe("descartar");
      expect(resultado.motivos.some((motivo) => motivo.startsWith("ubicacion:"))).toBe(true);
    });
  });

  describe("pasa", () => {
    it("una ubicacion Getafe, aunque el perfil no la reconozca", () => {
      const resultado = evaluarFiltroPrevio(oferta({ ubicacion: "Getafe" }), PERFIL);

      expect(resultado.decision).toBe("pasar");
    });

    it("una ubicacion vacia", () => {
      expect(evaluarFiltroPrevio(oferta({ ubicacion: "" }), PERFIL).decision).toBe("pasar");
    });

    it("una oferta con sueldo bajo: el sueldo no descarta antes de Claude", () => {
      const resultado = evaluarFiltroPrevio(
        oferta({ ubicacion: "Espana", sueldo: "18000-22000 EUR/ano" }),
        PERFIL,
      );

      expect(resultado.decision).toBe("pasar");
      expect(resultado.motivos.some((motivo) => motivo.startsWith("sueldo:"))).toBe(false);
    });

    it("una oferta que pide muchos anos de experiencia: la experiencia no descarta", () => {
      const resultado = evaluarFiltroPrevio(
        oferta({ texto: "Minimo 12 anos de experiencia en backend" }),
        PERFIL,
      );

      expect(resultado.decision).toBe("pasar");
    });
  });
});
