import { fileURLToPath } from "node:url";
import type { OfertaLimpieza } from "@job-radar/db";
import { describe, expect, it, vi } from "vitest";
import {
  clasificarMotivo,
  formatearInforme,
  limpiarPorReglas,
  parsearArgumentos,
  type InformeLimpieza,
  type RepositorioLimpieza,
} from "../src/limpieza-ofertas.js";
import { cargarPerfil, type Perfil } from "../src/scoring/perfil.js";

const RUTA_PERFIL_REAL = fileURLToPath(new URL("../../../config/perfil.yaml", import.meta.url));
const perfil = cargarPerfil(RUTA_PERFIL_REAL);

const TEXTO_NEUTRO =
  "Equipo de plataforma que mantiene clusters de Kubernetes y modulos de Terraform. Pipelines de CI/CD.";

function oferta(id: number, overrides: Partial<OfertaLimpieza> = {}): OfertaLimpieza {
  return {
    id,
    empresaId: 1,
    ats: "greenhouse",
    atsSlug: "acme-ejemplo",
    idExterno: `ext-${id}`,
    titulo: "Platform Engineer",
    texto: TEXTO_NEUTRO,
    ubicacion: "Madrid, Spain",
    sueldo: null,
    url: `https://boards.greenhouse.io/acme-ejemplo/jobs/${id}`,
    estadoExtraccion: null,
    experienciaAnosMin: null,
    nivelPuesto: null,
    ...overrides,
  };
}

// Perfil con el umbral de experiencia y los niveles fijados, independientes del yaml real.
const perfilExperiencia: Perfil = {
  ...perfil,
  experiencia_pedida: {
    ...perfil.experiencia_pedida,
    descartar_desde_anos: 5,
    niveles_descartados: ["senior", "direccion_tecnica"],
  },
};

const VALIDA = oferta(1);
const UBICACION = oferta(2, { ubicacion: "New York, NY" });
const SUELDO = oferta(3, { ubicacion: "Madrid", sueldo: "12000-15000 EUR" });
const TITULO = oferta(4, { titulo: "Helpdesk Analyst N1" });

// Repositorio en memoria: rechazar es idempotente como la consulta real.
function crearRepositorio(ofertas: OfertaLimpieza[]) {
  const rechazadas = new Map<number, string>();
  const rechazar = vi.fn(async (ofertaId: number, motivo: string) => {
    if (rechazadas.has(ofertaId)) {
      return { cambiada: false };
    }
    rechazadas.set(ofertaId, motivo);
    return { cambiada: true };
  });
  const repositorio: RepositorioLimpieza = {
    listarNuevas: async () => ofertas.filter((o) => !rechazadas.has(o.id)),
    rechazar,
  };
  return { repositorio, rechazar, rechazadas };
}

describe("clasificarMotivo", () => {
  it.each([
    [["ubicacion: presencial o hibrido fuera de Europa"], "ubicacion"],
    [["sueldo: maximo anual 15000 EUR por debajo del minimo"], "sueldo"],
    [["descarte: Desarrollo frontend a mano"], "titulo"],
    [["algo inesperado"], "otro"],
  ])("clasifica %j como %s", (motivos, esperado) => {
    expect(clasificarMotivo(motivos)).toBe(esperado);
  });

  it("ignora los motivos senal_debil: al elegir", () => {
    expect(
      clasificarMotivo(["senal_debil: pide 5 anos de experiencia", "sueldo: maximo anual 1 EUR"]),
    ).toBe("sueldo");
  });

  it("usa el primer motivo que no es senal debil", () => {
    expect(clasificarMotivo(["ubicacion: zona x no aceptada", "sueldo: bajo"])).toBe("ubicacion");
  });

  it.each([
    [["pide 6 anos de experiencia, a partir de 5"]],
    [["nivel senior, en niveles descartados"]],
  ])("clasifica el rechazo por experiencia o nivel %j como experiencia", (motivos) => {
    expect(clasificarMotivo(motivos)).toBe("experiencia");
  });
});

describe("parsearArgumentos", () => {
  it("por defecto no aplica, no usa claude y no limita", () => {
    expect(parsearArgumentos([])).toEqual({ aplicar: false, claude: false, max: null });
  });

  it("reconoce --aplicar y --claude", () => {
    expect(parsearArgumentos(["--aplicar", "--claude"])).toEqual({
      aplicar: true,
      claude: true,
      max: null,
    });
  });

  it("lee --max con un entero", () => {
    expect(parsearArgumentos(["--max", "25"]).max).toBe(25);
  });

  it.each([["0"], ["-3"], ["abc"], ["1.5"]])("rechaza --max %s", (valor) => {
    expect(() => parsearArgumentos(["--max", valor])).toThrow(/^\[ERROR\]/);
  });

  it("rechaza --max sin valor", () => {
    expect(() => parsearArgumentos(["--max"])).toThrow(/^\[ERROR\]/);
  });

  it("rechaza flags desconocidos", () => {
    expect(() => parsearArgumentos(["--borrar"])).toThrow(/^\[ERROR\]/);
  });
});

describe("limpiarPorReglas", () => {
  it("en simulacion cuenta lo que se rechazaria y nunca llama a rechazar", async () => {
    const { repositorio, rechazar } = crearRepositorio([VALIDA, UBICACION, SUELDO, TITULO]);

    const informe = await limpiarPorReglas({ repositorio, perfil, aplicar: false });

    expect(rechazar).not.toHaveBeenCalled();
    expect(informe).toEqual({
      revisadas: 4,
      rechazadas: 3,
      porMotivo: { ubicacion: 1, sueldo: 1, titulo: 1, experiencia: 0, otro: 0 },
      aplicado: false,
      claude: null,
    });
  });

  it("con aplicar rechaza solo las que descartan, con el motivo de limpieza", async () => {
    const { repositorio, rechazar, rechazadas } = crearRepositorio([
      VALIDA,
      UBICACION,
      SUELDO,
      TITULO,
    ]);

    const informe = await limpiarPorReglas({ repositorio, perfil, aplicar: true });

    expect(informe.aplicado).toBe(true);
    expect(informe.revisadas).toBe(4);
    expect(informe.rechazadas).toBe(3);
    expect(informe.porMotivo).toEqual({ ubicacion: 1, sueldo: 1, titulo: 1, experiencia: 0, otro: 0 });
    expect(rechazar).toHaveBeenCalledTimes(3);
    expect([...rechazadas.keys()].sort()).toEqual([2, 3, 4]);
    expect(rechazadas.has(1)).toBe(false);
    expect(rechazadas.get(2)).toMatch(/^Rechazada por reglas de limpieza: ubicacion:/);
    expect(rechazadas.get(3)).toMatch(/^Rechazada por reglas de limpieza: .*sueldo:/);
    expect(rechazadas.get(4)).toMatch(/^Rechazada por reglas de limpieza: /);
  });

  it("el motivo no incluye motivos senal_debil", async () => {
    const { repositorio, rechazadas } = crearRepositorio([UBICACION]);

    await limpiarPorReglas({ repositorio, perfil, aplicar: true });

    expect(rechazadas.get(2)).not.toContain("senal_debil:");
  });

  describe("rechazo por experiencia o nivel", () => {
    const POR_ANOS = oferta(5, { experienciaAnosMin: 6 });
    const POR_NIVEL = oferta(6, { nivelPuesto: "senior" });
    const SIN_DATOS = oferta(7, { experienciaAnosMin: null, nivelPuesto: null });

    it("con aplicar rechaza la oferta con 6 anos pedidos y la cuenta como experiencia", async () => {
      const { repositorio, rechazar, rechazadas } = crearRepositorio([POR_ANOS]);

      const informe = await limpiarPorReglas({ repositorio, perfil: perfilExperiencia, aplicar: true });

      expect(rechazar).toHaveBeenCalledTimes(1);
      expect(informe.rechazadas).toBe(1);
      expect(informe.porMotivo.experiencia).toBe(1);
      expect(rechazadas.get(5)).toMatch(/^Rechazada por reglas de limpieza: pide 6 anos de experiencia/);
    });

    it("con aplicar rechaza la oferta de nivel senior y la cuenta como experiencia", async () => {
      const { repositorio, rechazadas } = crearRepositorio([POR_NIVEL]);

      const informe = await limpiarPorReglas({ repositorio, perfil: perfilExperiencia, aplicar: true });

      expect(informe.porMotivo.experiencia).toBe(1);
      expect(rechazadas.get(6)).toMatch(/^Rechazada por reglas de limpieza: nivel senior/);
    });

    it("en simulacion solo cuenta el rechazo por experiencia y nunca llama a rechazar", async () => {
      const { repositorio, rechazar } = crearRepositorio([POR_ANOS, POR_NIVEL]);

      const informe = await limpiarPorReglas({ repositorio, perfil: perfilExperiencia, aplicar: false });

      expect(rechazar).not.toHaveBeenCalled();
      expect(informe).toMatchObject({ revisadas: 2, rechazadas: 2, porMotivo: { experiencia: 2 } });
    });

    it("una oferta sin anos ni nivel no se rechaza por experiencia", async () => {
      const { repositorio, rechazar } = crearRepositorio([SIN_DATOS]);

      const informe = await limpiarPorReglas({ repositorio, perfil: perfilExperiencia, aplicar: true });

      expect(rechazar).not.toHaveBeenCalled();
      expect(informe.porMotivo.experiencia).toBe(0);
    });

    it("una oferta con nivel desconocido y 2 anos pasa", async () => {
      const { repositorio, rechazar } = crearRepositorio([
        oferta(8, { experienciaAnosMin: 2, nivelPuesto: "desconocido" }),
      ]);

      const informe = await limpiarPorReglas({ repositorio, perfil: perfilExperiencia, aplicar: true });

      expect(rechazar).not.toHaveBeenCalled();
      expect(informe.rechazadas).toBe(0);
    });
  });

  it("una oferta valida no se rechaza", async () => {
    const { repositorio, rechazar } = crearRepositorio([VALIDA]);

    const informe = await limpiarPorReglas({ repositorio, perfil, aplicar: true });

    expect(rechazar).not.toHaveBeenCalled();
    expect(informe.revisadas).toBe(1);
    expect(informe.rechazadas).toBe(0);
  });

  it("sin ofertas nuevas devuelve un informe vacio", async () => {
    const { repositorio } = crearRepositorio([]);

    const informe = await limpiarPorReglas({ repositorio, perfil, aplicar: true });

    expect(informe.revisadas).toBe(0);
    expect(informe.rechazadas).toBe(0);
    expect(informe.claude).toBeNull();
  });

  it("es idempotente: la segunda ejecucion rechaza 0", async () => {
    const { repositorio } = crearRepositorio([VALIDA, UBICACION, SUELDO, TITULO]);

    const primera = await limpiarPorReglas({ repositorio, perfil, aplicar: true });
    const segunda = await limpiarPorReglas({ repositorio, perfil, aplicar: true });

    expect(primera.rechazadas).toBe(3);
    expect(segunda.rechazadas).toBe(0);
  });

  it("solo cuenta las rechazadas que cambiaron de estado", async () => {
    const { repositorio, rechazar } = crearRepositorio([UBICACION, TITULO]);
    rechazar.mockImplementation(async (ofertaId: number) => ({ cambiada: ofertaId === 4 }));

    const informe = await limpiarPorReglas({ repositorio, perfil, aplicar: true });

    expect(informe.rechazadas).toBe(1);
  });

  it("un fallo al rechazar una oferta se registra y no corta el resto", async () => {
    const { repositorio, rechazar } = crearRepositorio([UBICACION, SUELDO, TITULO]);
    const textoSecreto = "TEXTO-PRIVADO-DE-LA-OFERTA";
    const ofertaConTexto = oferta(2, { ubicacion: "New York, NY", texto: textoSecreto });
    repositorio.listarNuevas = async () => [ofertaConTexto, SUELDO, TITULO];
    rechazar.mockImplementation(async (ofertaId: number) => {
      if (ofertaId === 2) {
        throw new Error(`fallo de base de datos ${textoSecreto}`);
      }
      return { cambiada: true };
    });
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

    const informe = await limpiarPorReglas({ repositorio, perfil, aplicar: true, log });

    expect(rechazar).toHaveBeenCalledTimes(3);
    expect(informe.rechazadas).toBe(2);
    const registrado = [...log.info.mock.calls, ...log.warn.mock.calls, ...log.error.mock.calls]
      .flat()
      .map((x) => String(x))
      .join("\n");
    expect(log.warn.mock.calls.length + log.error.mock.calls.length).toBeGreaterThan(0);
    expect(registrado).not.toContain(textoSecreto);
  });
});

describe("formatearInforme", () => {
  const base: InformeLimpieza = {
    revisadas: 10,
    rechazadas: 4,
    porMotivo: { ubicacion: 2, sueldo: 1, titulo: 1, experiencia: 0, otro: 0 },
    aplicado: false,
    claude: null,
  };

  it("usa prefijos [INFO] e incluye los totales por motivo", () => {
    const texto = formatearInforme(base);

    for (const linea of texto.split("\n").filter((l) => l.length > 0)) {
      expect(linea.startsWith("[INFO]")).toBe(true);
    }
    for (const palabra of ["ubicacion", "sueldo", "titulo", "experiencia", "otro"]) {
      expect(texto).toContain(palabra);
    }
    expect(texto).toContain("10");
  });

  it("anade experiencia N a la linea Por motivo", () => {
    const texto = formatearInforme({ ...base, porMotivo: { ...base.porMotivo, experiencia: 2 } });
    const linea = texto.split("\n").find((l) => l.includes("Por motivo"));

    expect(linea).toBeDefined();
    expect(linea).toContain("experiencia 2");
  });

  it("indica la simulacion cuando no se aplica", () => {
    expect(formatearInforme(base)).toContain("Simulacion: no se ha escrito nada");
  });

  it("no indica simulacion cuando se aplica", () => {
    expect(formatearInforme({ ...base, aplicado: true })).not.toContain("Simulacion");
  });

  it("incluye los totales de claude si existen", () => {
    const texto = formatearInforme({
      ...base,
      aplicado: true,
      claude: { valoradas: 7, rechazadas: 3, sinPuntuar: 2 },
    });

    expect(texto).toContain("claude");
    expect(texto).toContain("7");
    expect(texto).toContain("3");
    expect(texto).toContain("2");
  });

  it("no menciona claude si no se uso", () => {
    expect(formatearInforme(base).toLowerCase()).not.toContain("claude");
  });
});
