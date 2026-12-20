import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";
import type { OfertaNormalizada } from "../src/connectors/types.js";
import { cargarPerfil, type Perfil } from "../src/scoring/perfil.js";
import {
  anosExperienciaPedidos,
  evaluarOferta,
  parsearSueldoAnualEur,
} from "../src/scoring/reglas.js";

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
        oferta({ ubicacion: "Madrid, Spain", sueldo: "30000-40000 EUR/ano" }),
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

  describe("ubicacion (filtro duro)", () => {
    it.each([
      "Granada, Spain",
      "Remote - Europe",
      "Remoto (Espana)",
      "Remote - Worldwide",
      "Remote - Germany",
      "Lisbon, Portugal",
      "Madrid; Granada",
    ])("no descarta la ubicacion '%s' con el perfil real", (ubicacion) => {
      const resultado = evaluarOferta(oferta({ ubicacion }), perfilReal);

      expect(resultado.decision).toBe("pasar");
      expect(resultado.motivos.some((m) => m.startsWith("ubicacion:"))).toBe(false);
    });

    it("no anade motivo cuando la ubicacion esta vacia", () => {
      const resultado = evaluarOferta(oferta({ ubicacion: "" }), perfilReal);

      expect(resultado).toEqual({ decision: "pasar", motivos: [] });
    });

    it.each([
      ["Cambridge, MA, USA"],
      ["Cordoba, Argentina"],
    ])("descarta '%s' con el motivo de presencial o hibrido fuera de Europa", (ubicacion) => {
      const resultado = evaluarOferta(oferta({ ubicacion }), perfilReal);

      expect(resultado.decision).toBe("descartar");
      expect(resultado.motivos).toEqual([
        expect.stringContaining("ubicacion: presencial o hibrido fuera de Europa"),
      ]);
    });

    it("descarta presencial fuera de Europa aunque el perfil lo acepte todo", () => {
      const resultado = evaluarOferta(oferta({ ubicacion: "New York, NY" }), perfilReal);

      expect(resultado.decision).toBe("descartar");
      expect(resultado.motivos.some((m) => m.startsWith(
        "ubicacion: presencial o hibrido fuera de Europa",
      ))).toBe(true);
    });

    it("descarta remoto limitado a una region fuera de Europa", () => {
      const resultado = evaluarOferta(oferta({ ubicacion: "Remote - US" }), perfilReal);

      expect(resultado.decision).toBe("descartar");
      expect(resultado.motivos.some((m) => m.startsWith(
        "ubicacion: remoto limitado a una region fuera de Europa",
      ))).toBe(true);
    });

    it("descarta remoto de LATAM aunque el texto diga remote", () => {
      const resultado = evaluarOferta(oferta({ ubicacion: "Remote (LATAM)" }), perfilReal);

      expect(resultado.decision).toBe("descartar");
    });

    it("pasa una ubicacion no reconocida con senal_debil y no la descarta", () => {
      const resultado = evaluarOferta(
        oferta({ ubicacion: "Villanueva del Trabuco" }),
        perfilReal,
      );

      expect(resultado.decision).toBe("pasar");
      expect(resultado.motivos).toContain(
        "senal_debil: ubicacion no reconocida (Villanueva del Trabuco)",
      );
    });

    it("descarta si el nivel de la oferta no esta en ubicacion.aceptadas", () => {
      const perfil = conUbicaciones(
        perfilReal.ubicacion.aceptadas.filter((nivel) => nivel !== "espana"),
      );

      const resultado = evaluarOferta(oferta({ ubicacion: "Madrid, Spain" }), perfil);

      expect(resultado.decision).toBe("descartar");
      expect(resultado.motivos).toContain("ubicacion: nivel espana no aceptado (Madrid, Spain)");
    });

    it("descarta remoto si el perfil no acepta ningun nivel remoto", () => {
      const perfil = conUbicaciones(["granada", "andalucia", "espana", "europa"]);

      const resultado = evaluarOferta(oferta({ ubicacion: "Remote" }), perfil);

      expect(resultado.decision).toBe("descartar");
      expect(resultado.motivos).toContain("ubicacion: nivel remoto_global no aceptado (Remote)");
    });

    it("descarta Granada si el perfil no acepta el nivel granada", () => {
      const perfil = conUbicaciones(["remoto_espana"]);

      const resultado = evaluarOferta(oferta({ ubicacion: "Granada" }), perfil);

      expect(resultado.decision).toBe("descartar");
      expect(resultado.motivos.some((m) => m.startsWith("ubicacion:"))).toBe(true);
    });
  });

  describe("sueldo (filtro duro)", () => {
    it("descarta en Madrid un rango anual cuyo maximo queda por debajo del minimo orientativo", () => {
      const resultado = evaluarOferta(
        oferta({ ubicacion: "Madrid", sueldo: "12000-15000 EUR" }),
        perfilReal,
      );

      expect(resultado.decision).toBe("descartar");
      expect(resultado.motivos.some((m) => m.startsWith("sueldo:"))).toBe(true);
    });

    it("pasa en Madrid un rango anual cuyo maximo supera el minimo orientativo", () => {
      const resultado = evaluarOferta(
        oferta({ ubicacion: "Madrid", sueldo: "18000-22000 EUR/ano" }),
        perfilReal,
      );

      expect(resultado.decision).toBe("pasar");
      expect(resultado.motivos.some((m) => m.startsWith("sueldo:"))).toBe(false);
    });

    it("descarta en Madrid 15000-18000 EUR/ano", () => {
      const resultado = evaluarOferta(
        oferta({ ubicacion: "Madrid", sueldo: "15000-18000 EUR/ano" }),
        perfilReal,
      );

      expect(resultado.decision).toBe("descartar");
      expect(resultado.motivos.some((m) => m.startsWith("sueldo: maximo anual"))).toBe(true);
    });

    it("no descarta cuando el maximo es igual al minimo orientativo", () => {
      const resultado = evaluarOferta(
        oferta({ ubicacion: "Madrid", sueldo: "15000-20000 EUR/ano" }),
        perfilReal,
      );

      expect(resultado.decision).toBe("pasar");
    });

    it("no descarta 15000-18000 EUR/ano en Granada ni en remoto en Espana", () => {
      const granada = evaluarOferta(
        oferta({ ubicacion: "Granada", sueldo: "15000-18000 EUR/ano" }),
        perfilReal,
      );
      const remoto = evaluarOferta(
        oferta({ ubicacion: "Remote - Spain", sueldo: "15000-18000 EUR/ano" }),
        perfilReal,
      );

      expect(granada.decision).toBe("pasar");
      expect(granada.motivos.some((m) => m.startsWith("sueldo:"))).toBe(false);
      expect(remoto.decision).toBe("pasar");
      expect(remoto.motivos.some((m) => m.startsWith("sueldo:"))).toBe(false);
    });

    it("descarta en Madrid 10000-15000 USD/ano porque se convierte a EUR", () => {
      const resultado = evaluarOferta(
        oferta({ ubicacion: "Madrid", sueldo: "10000-15000 USD/ano" }),
        perfilReal,
      );

      expect(resultado.decision).toBe("descartar");
      expect(resultado.motivos.some((m) => m.startsWith("sueldo: maximo anual 13800 EUR"))).toBe(true);
    });

    it("pasa en Madrid un sueldo mensual cuyo maximo anual supera el minimo", () => {
      const resultado = evaluarOferta(
        oferta({ ubicacion: "Madrid", sueldo: "1500-2500 EUR/mes" }),
        perfilReal,
      );

      expect(resultado.decision).toBe("pasar");
      expect(resultado.motivos.some((m) => m.startsWith("sueldo:"))).toBe(false);
    });

    it("descarta en Madrid un sueldo mensual cuyo maximo anual queda por debajo", () => {
      const resultado = evaluarOferta(
        oferta({ ubicacion: "Madrid", sueldo: "1000-1500 EUR/mes" }),
        perfilReal,
      );

      expect(resultado.decision).toBe("descartar");
      expect(resultado.motivos.some((m) => m.startsWith("sueldo:"))).toBe(true);
    });

    it("no descarta por sueldo en Madrid cuando la moneda no esta en la tabla de cambios", () => {
      const resultado = evaluarOferta(
        oferta({ ubicacion: "Madrid", sueldo: "10000-12000 JPY/ano" }),
        perfilReal,
      );

      expect(resultado.decision).toBe("pasar");
      expect(resultado.motivos.some((m) => m.startsWith("sueldo:"))).toBe(false);
    });

    it("nunca descarta por sueldo en una ubicacion desconocida", () => {
      const resultado = evaluarOferta(
        oferta({ ubicacion: "Villanueva del Trabuco", sueldo: "15000-18000 EUR/ano" }),
        perfilReal,
      );

      expect(resultado.decision).toBe("pasar");
      expect(resultado.motivos.some((m) => m.startsWith("sueldo:"))).toBe(false);
    });

    it("nunca descarta por sueldo cuando la oferta no lo publica", () => {
      const resultado = evaluarOferta(
        oferta({ ubicacion: "Madrid", sueldo: undefined }),
        perfilReal,
      );

      expect(resultado.decision).toBe("pasar");
      expect(resultado.motivos.some((m) => m.startsWith("sueldo:"))).toBe(false);
    });

    it("no descarta una cadena de sueldo sin formato reconocible", () => {
      const resultado = evaluarOferta(
        oferta({ ubicacion: "Madrid", sueldo: "competitive" }),
        perfilReal,
      );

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
          ubicacion: "Madrid",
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
        oferta({ titulo: "Helpdesk Analyst", ubicacion: "New York, NY" }),
        perfilReal,
      );

      expect(resultado.decision).toBe("descartar");
      expect(resultado.motivos.some((m) => m.startsWith("descarte:"))).toBe(true);
      expect(resultado.motivos.some((m) => m.startsWith("ubicacion:"))).toBe(true);
    });
  });
});

describe("parsearSueldoAnualEur", () => {
  it("devuelve el rango tal cual cuando es anual en la moneda del perfil", () => {
    expect(parsearSueldoAnualEur("30000-40000 EUR/ano", perfilReal)).toEqual({
      minimo: 30000,
      maximo: 40000,
    });
  });

  it("trata la moneda sin distinguir mayusculas", () => {
    expect(parsearSueldoAnualEur("30000-40000 eur/ano", perfilReal)).toEqual({
      minimo: 30000,
      maximo: 40000,
    });
  });

  it("sin periodo el importe es anual", () => {
    expect(parsearSueldoAnualEur("30000-40000 EUR", perfilReal)).toEqual({
      minimo: 30000,
      maximo: 40000,
    });
  });

  it("multiplica por 12 un importe mensual", () => {
    expect(parsearSueldoAnualEur("3000-4000 EUR/mes", perfilReal)).toEqual({
      minimo: 36000,
      maximo: 48000,
    });
  });

  it("convierte USD a EUR con el tipo de cambio del perfil", () => {
    const sueldo = parsearSueldoAnualEur("10000-15000 USD/ano", perfilReal);

    expect(sueldo).not.toBeNull();
    expect(sueldo!.minimo).toBeCloseTo(9200, 6);
    expect(sueldo!.maximo).toBeCloseTo(13800, 6);
  });

  it("devuelve null si la moneda no esta en la tabla de cambios", () => {
    expect(parsearSueldoAnualEur("10000-12000 JPY/ano", perfilReal)).toBeNull();
  });

  it("devuelve null si el periodo es por hora", () => {
    expect(parsearSueldoAnualEur("25-30 EUR/hora", perfilReal)).toBeNull();
  });

  it("devuelve null si no hay sueldo o no tiene formato reconocible", () => {
    expect(parsearSueldoAnualEur(undefined, perfilReal)).toBeNull();
    expect(parsearSueldoAnualEur(null, perfilReal)).toBeNull();
    expect(parsearSueldoAnualEur("competitive", perfilReal)).toBeNull();
  });
});

describe("anosExperienciaPedidos", () => {
  it.each([
    ["We expect 8 years of experience with Linux.", 8],
    ["Minimo 10 years of experience.", 10],
    ["2 anos de experiencia con Terraform.", 2],
  ])("cuenta los anos pedidos en '%s'", (texto, anos) => {
    expect(anosExperienciaPedidos(oferta({ texto }))).toBe(anos);
  });

  it("devuelve 0 cuando la oferta no menciona anos", () => {
    expect(anosExperienciaPedidos(oferta({ texto: TEXTO_NEUTRO }))).toBe(0);
  });

  it("toma el maximo de las menciones de experiencia", () => {
    const texto = "Valorable 2 years of experience. Requisito: 5 anos de experiencia.";

    expect(anosExperienciaPedidos(oferta({ texto }))).toBe(5);
  });

  it("termina en menos de 500 ms con 100000 digitos seguidos antes de 'years of experience'", () => {
    const texto = `${"1".repeat(100000)} years of experience`;
    const inicio = performance.now();

    anosExperienciaPedidos(oferta({ texto }));

    expect(performance.now() - inicio).toBeLessThan(500);
  });

  it("termina en menos de 500 ms con 100000 digitos seguidos que no van seguidos de anos", () => {
    const texto = `${"1".repeat(100000)} kilometers of experience`;
    const inicio = performance.now();

    expect(anosExperienciaPedidos(oferta({ texto }))).toBe(0);
    expect(performance.now() - inicio).toBeLessThan(500);
  });
});
