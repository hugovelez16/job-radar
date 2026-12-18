import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";
import type { OfertaNormalizada } from "../src/connectors/types.js";
import { cargarPerfil, type Perfil } from "../src/scoring/perfil.js";
import { evaluarOferta } from "../src/scoring/reglas.js";

const RUTA_PERFIL_REAL = fileURLToPath(
  new URL("../../../config/perfil.yaml", import.meta.url),
);
const perfilReal = cargarPerfil(RUTA_PERFIL_REAL);

const TEXTO_NEUTRO =
  "Equipo de plataforma que mantiene clusters de Kubernetes y modulos de Terraform. Pipelines de CI/CD.";

function oferta(overrides: Partial<OfertaNormalizada> = {}): OfertaNormalizada {
  return {
    ats: "greenhouse",
    slug: "acme-ejemplo",
    idExterno: "7d1e4b2a-0c3f-4e8a-9b6d-2f5a1c9e0001",
    titulo: "Platform Engineer",
    texto: TEXTO_NEUTRO,
    ubicacion: "Remote - Spain",
    url: "https://boards.greenhouse.io/acme-ejemplo/jobs/0001",
    ...overrides,
  };
}

function conDescartes(...extra: string[]): Perfil {
  return { ...perfilReal, descartes: [...perfilReal.descartes, ...extra] };
}

function conUbicaciones(aceptadas: Perfil["ubicacion"]["aceptadas"]): Perfil {
  return { ...perfilReal, ubicacion: { ...perfilReal.ubicacion, aceptadas } };
}

describe("evaluarOferta", () => {
  describe("oferta valida completa", () => {
    it("devuelve pasar sin motivos", () => {
      const resultado = evaluarOferta(
        oferta({ sueldo: "30000-40000 EUR/ano" }),
        perfilReal,
      );

      expect(resultado).toEqual({ decision: "pasar", motivos: [] });
    });
  });

  describe("descartes por titulo", () => {
    it.each([
      ["Helpdesk Analyst N1", "Helpdesk de usuarios como tarea principal"],
      ["Service Desk Technician", "Helpdesk de usuarios como tarea principal"],
      ["Frontend Developer", "Desarrollo frontend a mano"],
    ])("descarta el titulo '%s' con el motivo del perfil", (titulo, entrada) => {
      const resultado = evaluarOferta(oferta({ titulo }), perfilReal);

      expect(resultado.decision).toBe("descartar");
      expect(resultado.motivos).toContain(`descarte: ${entrada}`);
    });

    it("no descarta un titulo sin palabras de descarte", () => {
      const resultado = evaluarOferta(oferta({ titulo: "DevOps Engineer" }), perfilReal);

      expect(resultado.decision).toBe("pasar");
      expect(resultado.motivos.some((m) => m.startsWith("descarte:"))).toBe(false);
    });

    it("ignora la mencion de helpdesk que aparece solo en el texto", () => {
      const resultado = evaluarOferta(
        oferta({
          titulo: "Platform Engineer",
          texto: "Daras soporte de helpdesk de usuarios durante la transicion. " + TEXTO_NEUTRO,
        }),
        perfilReal,
      );

      expect(resultado.decision).toBe("pasar");
      expect(resultado.motivos.some((m) => m.startsWith("descarte:"))).toBe(false);
    });

    it("reconoce las palabras clave sin distinguir mayusculas ni tildes", () => {
      const resultado = evaluarOferta(oferta({ titulo: "HELP DESK Analyst" }), perfilReal);

      expect(resultado.decision).toBe("descartar");
    });

    it("usa la frase literal para descartes sin tabla de palabras clave", () => {
      const perfil = conDescartes("Cobol Developer");

      const resultado = evaluarOferta(oferta({ titulo: "Senior COBOL Developer" }), perfil);

      expect(resultado.decision).toBe("descartar");
      expect(resultado.motivos).toContain("descarte: Cobol Developer");
    });
  });

  describe("ubicacion", () => {
    it.each([
      "Granada, Spain",
      "Remote - Europe",
      "Remoto (Espana)",
      "",
      "Madrid; Granada",
    ])("no descarta la ubicacion '%s' con el perfil real", (ubicacion) => {
      const resultado = evaluarOferta(oferta({ ubicacion }), perfilReal);

      expect(resultado.decision).toBe("pasar");
      expect(resultado.motivos.some((m) => m.startsWith("ubicacion:"))).toBe(false);
    });

    it("descarta una ubicacion no aceptada con motivo ubicacion:", () => {
      const resultado = evaluarOferta(oferta({ ubicacion: "Madrid, Spain" }), perfilReal);

      expect(resultado.decision).toBe("descartar");
      expect(resultado.motivos.some((m) => m.startsWith("ubicacion:"))).toBe(true);
    });

    it("descarta remoto si el perfil no acepta ninguna modalidad remoto_*", () => {
      const perfil = conUbicaciones(["granada_presencial_o_hibrido"]);

      const resultado = evaluarOferta(oferta({ ubicacion: "Remote" }), perfil);

      expect(resultado.decision).toBe("descartar");
      expect(resultado.motivos.some((m) => m.startsWith("ubicacion:"))).toBe(true);
    });

    it("descarta Granada si el perfil no acepta presencial o hibrido en Granada", () => {
      const perfil = conUbicaciones(["remoto_espana"]);

      const resultado = evaluarOferta(oferta({ ubicacion: "Granada" }), perfil);

      expect(resultado.decision).toBe("descartar");
      expect(resultado.motivos.some((m) => m.startsWith("ubicacion:"))).toBe(true);
    });
  });

  describe("sueldo", () => {
    it("descarta un rango anual cuyo maximo queda por debajo del minimo orientativo", () => {
      const resultado = evaluarOferta(oferta({ sueldo: "12000-15000 EUR" }), perfilReal);

      expect(resultado.decision).toBe("descartar");
      expect(resultado.motivos.some((m) => m.startsWith("sueldo:"))).toBe(true);
    });

    it("pasa un rango anual cuyo maximo supera el minimo orientativo", () => {
      const resultado = evaluarOferta(oferta({ sueldo: "18000-22000 EUR/ano" }), perfilReal);

      expect(resultado.decision).toBe("pasar");
      expect(resultado.motivos.some((m) => m.startsWith("sueldo:"))).toBe(false);
    });

    it("descarta un rango anual cuyo maximo es menor que el minimo", () => {
      const resultado = evaluarOferta(oferta({ sueldo: "15000-19000 EUR/ano" }), perfilReal);

      expect(resultado.decision).toBe("descartar");
      expect(resultado.motivos.some((m) => m.startsWith("sueldo:"))).toBe(true);
    });

    it("no descarta cuando el maximo es igual al minimo orientativo", () => {
      const resultado = evaluarOferta(oferta({ sueldo: "15000-20000 EUR/ano" }), perfilReal);

      expect(resultado.decision).toBe("pasar");
    });

    it("nunca descarta por sueldo cuando la oferta no lo publica", () => {
      const resultado = evaluarOferta(oferta({ sueldo: undefined }), perfilReal);

      expect(resultado.decision).toBe("pasar");
      expect(resultado.motivos.some((m) => m.startsWith("sueldo:"))).toBe(false);
    });

    it("no descarta un sueldo mensual aunque el importe parezca bajo", () => {
      const resultado = evaluarOferta(oferta({ sueldo: "1000-1500 EUR/mes" }), perfilReal);

      expect(resultado.decision).toBe("pasar");
      expect(resultado.motivos.some((m) => m.startsWith("sueldo:"))).toBe(false);
    });

    it("no descarta un sueldo mensual de 1500-2500 EUR/mes", () => {
      const resultado = evaluarOferta(oferta({ sueldo: "1500-2500 EUR/mes" }), perfilReal);

      expect(resultado.decision).toBe("pasar");
      expect(resultado.motivos.some((m) => m.startsWith("sueldo:"))).toBe(false);
    });

    it("no descarta un sueldo en otra moneda", () => {
      const resultado = evaluarOferta(oferta({ sueldo: "10000-12000 USD" }), perfilReal);

      expect(resultado.decision).toBe("pasar");
      expect(resultado.motivos.some((m) => m.startsWith("sueldo:"))).toBe(false);
    });

    it("no descarta una cadena de sueldo sin formato reconocible", () => {
      const resultado = evaluarOferta(oferta({ sueldo: "competitive" }), perfilReal);

      expect(resultado.decision).toBe("pasar");
      expect(resultado.motivos.some((m) => m.startsWith("sueldo:"))).toBe(false);
    });
  });

  describe("experiencia (senal debil, nunca descarta)", () => {
    it("anade senal_debil cuando pide mas anos que el aviso del perfil", () => {
      const resultado = evaluarOferta(
        oferta({ texto: "We expect 8 years of experience with Linux. " + TEXTO_NEUTRO }),
        perfilReal,
      );

      expect(resultado.decision).toBe("pasar");
      expect(resultado.motivos).toContain(
        "senal_debil: pide 8 anos de experiencia (aviso del perfil: 3)",
      );
    });

    it.each([
      ["5 anos de experiencia", 5],
      ["at least 4 years experience", 4],
      ["experiencia de 6 anos", 6],
    ])("reconoce el patron '%s' y cuenta %i anos", (frase, anos) => {
      const resultado = evaluarOferta(
        oferta({ texto: `Requisito: ${frase}. ${TEXTO_NEUTRO}` }),
        perfilReal,
      );

      expect(resultado.decision).toBe("pasar");
      expect(resultado.motivos).toContain(
        `senal_debil: pide ${anos} anos de experiencia (aviso del perfil: 3)`,
      );
    });

    it("no anade motivo con 3 anos o menos", () => {
      const resultado = evaluarOferta(
        oferta({ texto: "2 years of experience with Terraform. " + TEXTO_NEUTRO }),
        perfilReal,
      );

      expect(resultado).toEqual({ decision: "pasar", motivos: [] });
    });

    it("no anade motivo cuando la oferta no menciona anos", () => {
      const resultado = evaluarOferta(oferta({ texto: TEXTO_NEUTRO }), perfilReal);

      expect(resultado).toEqual({ decision: "pasar", motivos: [] });
    });

    it("no descarta por experiencia aunque se pidan muchos anos", () => {
      const resultado = evaluarOferta(
        oferta({
          texto: "Minimo 10 years of experience. " + TEXTO_NEUTRO,
          sueldo: "30000-40000 EUR/ano",
        }),
        perfilReal,
      );

      expect(resultado.decision).toBe("pasar");
    });
  });

  describe("varias causas de descarte", () => {
    it("acumula el motivo de titulo y el de ubicacion", () => {
      const resultado = evaluarOferta(
        oferta({ titulo: "Helpdesk Analyst", ubicacion: "Madrid" }),
        perfilReal,
      );

      expect(resultado.decision).toBe("descartar");
      expect(resultado.motivos.some((m) => m.startsWith("descarte:"))).toBe(true);
      expect(resultado.motivos.some((m) => m.startsWith("ubicacion:"))).toBe(true);
    });
  });
});
