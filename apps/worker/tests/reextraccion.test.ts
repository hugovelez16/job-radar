import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { DesglosePuntuacion, OfertaReextraible } from "@job-radar/db";
import type { OfertaNormalizada } from "../src/connectors/types.js";
import {
  MAX_LOTE_REEXTRACCION,
  reextraerLote,
  reextraerOferta,
  type DependenciasReextraccion,
} from "../src/reextraccion.js";
import type { RepositorioPasada } from "../src/run.js";
import {
  TopeDiario,
  type OpcionesPuntuacion,
  type ResultadoPuntuacion,
} from "../src/scoring/claude.js";
import { VERSION_EXTRACCION } from "../src/scoring/extraccion.js";
import { cargarPerfil, type Perfil } from "../src/scoring/perfil.js";
import { datosDe, juicioDe } from "./helpers/extraccion.js";

const RUTA_PERFIL = fileURLToPath(new URL("../../../config/perfil.yaml", import.meta.url));
const RUTA_FALSO = fileURLToPath(new URL("./fixtures/claude-falso.mjs", import.meta.url));

const AHORA = new Date("2026-12-20T12:00:00.000Z");

let perfil: Perfil;
let dirTemporal = "";

beforeAll(() => {
  perfil = cargarPerfil(RUTA_PERFIL);
  dirTemporal = mkdtempSync(join(tmpdir(), "reextraccion-test-"));
});

afterAll(() => {
  rmSync(dirTemporal, { recursive: true, force: true });
});

afterEach(() => {
  vi.restoreAllMocks();
});

function filaOferta(id: number, overrides: Partial<OfertaReextraible> = {}): OfertaReextraible {
  return {
    id,
    ats: "greenhouse",
    atsSlug: "acme-ejemplo",
    idExterno: `ext-${id}`,
    titulo: "Ingeniero/a de backend",
    texto: "Texto de la oferta guardada",
    ubicacion: "Remoto",
    sueldo: "45.000 EUR",
    url: `https://boards.greenhouse.io/acme-ejemplo/jobs/${id}`,
    ...overrides,
  };
}

function desgloseDe(total: number): DesglosePuntuacion {
  return {
    version: 1,
    prioridad: "aprender",
    variables: [{ variable: "puesto", peso: 25, factor: 1, puntos: 25, detalle: "prioritario" }],
    penalizaciones: [],
    total,
  };
}

type ResultadoPuntuada = Extract<ResultadoPuntuacion, { estado: "puntuada" }>;

function puntuada(overrides: Partial<ResultadoPuntuada> = {}): ResultadoPuntuada {
  return {
    estado: "puntuada",
    puntuacion: 80,
    motivos: ["encaje con backend"],
    modelo: "sonnet",
    desglose: desgloseDe(80),
    datosExtraidos: datosDe({
      zona_ubicacion: "espana",
      modalidad: "remoto",
      sueldo_min: 40000,
      sueldo_max: 50000,
      sueldo_moneda: "EUR",
      sueldo_periodo: "anual",
      experiencia_anos_min: 2,
      nivel_puesto: "mid",
      idiomas_exigidos: [{ idioma: "ingles", nivel: "B2" }] as never,
      requisitos_obligatorios: ["TypeScript"],
    }),
    avisosEvidencia: [],
    filtroDuro: { decision: "pasar", motivos: [] },
    veredicto: "aceptar",
    motivoVeredicto: null,
    resumen: "Resumen de la oferta",
    rechazoExperiencia: null,
    ...overrides,
  };
}

function opcionesPrueba(tope = new TopeDiario(10), config: Partial<OpcionesPuntuacion["config"]> = {}) {
  return {
    config: {
      ejecutable: "no-usar",
      modelo: "sonnet",
      maxLlamadasDia: 10,
      timeoutMs: 1000,
      maxTurnos: 3,
      ...config,
    },
    tope,
  } satisfies OpcionesPuntuacion;
}

interface Montaje {
  deps: DependenciasReextraccion;
  repositorio: {
    guardarExtraccionYPuntuar: ReturnType<typeof vi.fn>;
    guardarExtraccionYDescartar: ReturnType<typeof vi.fn>;
  };
  obtenerOferta: ReturnType<typeof vi.fn>;
  puntuar: ReturnType<typeof vi.fn>;
  log: { info: ReturnType<typeof vi.fn>; warn: ReturnType<typeof vi.fn> };
}

function montar(
  opciones: {
    filas?: Record<number, OfertaReextraible>;
    resultado?: ResultadoPuntuacion;
  } = {},
): Montaje {
  const filas = opciones.filas ?? { 1: filaOferta(1) };
  const obtenerOferta = vi.fn(async (id: number) => filas[id] ?? null);
  const puntuar = vi.fn(async () => opciones.resultado ?? puntuada());
  const repositorio = {
    guardarExtraccionYPuntuar: vi.fn(async () => undefined),
    guardarExtraccionYDescartar: vi.fn(async () => undefined),
  };
  const log = { info: vi.fn(), warn: vi.fn() };
  const deps: DependenciasReextraccion = {
    obtenerOferta,
    repositorio: repositorio as unknown as Pick<
      RepositorioPasada,
      "guardarExtraccionYPuntuar" | "guardarExtraccionYDescartar"
    >,
    puntuacion: { perfil, opciones: opcionesPrueba() },
    puntuar: puntuar as unknown as DependenciasReextraccion["puntuar"],
    ahora: () => AHORA,
    log,
  };
  return { deps, repositorio, obtenerOferta, puntuar, log };
}

describe("MAX_LOTE_REEXTRACCION", () => {
  it("vale 10", () => {
    expect(MAX_LOTE_REEXTRACCION).toBe(10);
  });
});

describe("reextraerOferta", () => {
  it("oferta inexistente: no_encontrada sin puntuar ni escribir", async () => {
    const m = montar({ filas: {} });

    const resultado = await reextraerOferta(99, m.deps);

    expect(resultado).toEqual({ estado: "no_encontrada", ofertaId: 99 });
    expect(m.puntuar).not.toHaveBeenCalled();
    expect(m.repositorio.guardarExtraccionYPuntuar).not.toHaveBeenCalled();
    expect(m.repositorio.guardarExtraccionYDescartar).not.toHaveBeenCalled();
  });

  it("puntua la oferta guardada como OfertaNormalizada, sin ninguna peticion HTTP", async () => {
    const espiaFetch = vi.spyOn(globalThis, "fetch");
    const m = montar();

    await reextraerOferta(1, m.deps);

    expect(m.obtenerOferta).toHaveBeenCalledWith(1);
    expect(m.puntuar).toHaveBeenCalledTimes(1);
    const esperada: OfertaNormalizada = {
      ats: "greenhouse",
      slug: "acme-ejemplo",
      idExterno: "ext-1",
      titulo: "Ingeniero/a de backend",
      texto: "Texto de la oferta guardada",
      ubicacion: "Remoto",
      sueldo: "45.000 EUR",
      url: "https://boards.greenhouse.io/acme-ejemplo/jobs/1",
    };
    expect(m.puntuar).toHaveBeenCalledWith(esperada, perfil, m.deps.puntuacion.opciones);
    expect(espiaFetch).not.toHaveBeenCalled();
  });

  it("ubicacion null pasa como cadena vacia y sueldo null no deja la clave sueldo", async () => {
    const m = montar({ filas: { 1: filaOferta(1, { ubicacion: null, sueldo: null }) } });

    await reextraerOferta(1, m.deps);

    const enviada = m.puntuar.mock.calls[0]?.[0] as OfertaNormalizada;
    expect(enviada.ubicacion).toBe("");
    expect("sueldo" in enviada).toBe(false);
  });

  it("puntuada sin filtro duro: guarda extraccion y puntuacion y devuelve reextraida", async () => {
    const resultado = puntuada();
    const m = montar({ resultado });

    const salida = await reextraerOferta(1, m.deps);

    expect(m.repositorio.guardarExtraccionYPuntuar).toHaveBeenCalledTimes(1);
    expect(m.repositorio.guardarExtraccionYDescartar).not.toHaveBeenCalled();
    expect(m.repositorio.guardarExtraccionYPuntuar).toHaveBeenCalledWith(
      1,
      {
        zonaUbicacion: "espana",
        ubicacionNormalizada: null,
        modalidad: "remoto",
        sueldoMin: 40000,
        sueldoMax: 50000,
        sueldoMoneda: "EUR",
        sueldoPeriodo: "anual",
        experienciaAnosMin: 2,
        experienciaAnosMax: null,
        nivelPuesto: "mid",
        contrato: null,
        idiomasExigidos: resultado.datosExtraidos.idiomas_exigidos,
        requisitosObligatorios: ["TypeScript"],
        requisitosDeseables: [],
        evidenciasExtraccion: resultado.datosExtraidos.evidencias,
      },
      { modelo: "sonnet", version: VERSION_EXTRACCION, extraidaEn: AHORA },
      {
        puntuacion: 80,
        motivo: "encaje con backend",
        modelo: "sonnet",
        desglose: resultado.desglose,
        resumen: "Resumen de la oferta",
      },
    );
    expect(salida).toEqual({
      estado: "reextraida",
      ofertaId: 1,
      version: VERSION_EXTRACCION,
      modelo: "sonnet",
      puntuacionPuntuada: true,
      descartada: false,
      avisos: [],
    });
  });

  it("filtro duro 'descartar': guarda extraccion y descarte, sin puntuacion", async () => {
    const resultado = puntuada({
      filtroDuro: { decision: "descartar", motivos: ["ubicacion fuera de zona"] },
    });
    const m = montar({ resultado });

    const salida = await reextraerOferta(1, m.deps);

    expect(m.repositorio.guardarExtraccionYDescartar).toHaveBeenCalledTimes(1);
    expect(m.repositorio.guardarExtraccionYDescartar).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ modalidad: "remoto", zonaUbicacion: "espana" }),
      { modelo: "sonnet", version: VERSION_EXTRACCION, extraidaEn: AHORA },
      "ubicacion fuera de zona",
    );
    expect(m.repositorio.guardarExtraccionYPuntuar).not.toHaveBeenCalled();
    expect(salida).toMatchObject({
      estado: "reextraida",
      ofertaId: 1,
      version: VERSION_EXTRACCION,
      puntuacionPuntuada: false,
      descartada: true,
    });
  });

  it("veredicto 'rechazar': guarda rechazada con el motivo del agente", async () => {
    const m = montar({
      resultado: puntuada({ veredicto: "rechazar", motivoVeredicto: "empresa de apuestas" }),
    });

    const salida = await reextraerOferta(1, m.deps);

    expect(m.repositorio.guardarExtraccionYPuntuar).toHaveBeenCalledWith(
      1,
      expect.anything(),
      expect.anything(),
      expect.objectContaining({
        motivo: "Rechazada por el agente: empresa de apuestas; encaje con backend",
        rechazada: true,
      }),
    );
    expect(salida).toMatchObject({ estado: "reextraida", puntuacionPuntuada: true, descartada: false });
  });

  it("veredicto 'rechazar' sin motivo usa 'sin motivo indicado'", async () => {
    const m = montar({ resultado: puntuada({ veredicto: "rechazar", motivoVeredicto: null }) });

    await reextraerOferta(1, m.deps);

    expect(m.repositorio.guardarExtraccionYPuntuar).toHaveBeenCalledWith(
      1,
      expect.anything(),
      expect.anything(),
      expect.objectContaining({
        motivo: "Rechazada por el agente: sin motivo indicado; encaje con backend",
        rechazada: true,
      }),
    );
  });

  it("rechazoExperiencia: guarda rechazada con el motivo de experiencia (prevalece sobre el veredicto)", async () => {
    const m = montar({
      resultado: puntuada({
        rechazoExperiencia: "pide 8 anos de experiencia",
        veredicto: "rechazar",
        motivoVeredicto: "otro motivo",
      }),
    });

    await reextraerOferta(1, m.deps);

    expect(m.repositorio.guardarExtraccionYPuntuar).toHaveBeenCalledWith(
      1,
      expect.anything(),
      expect.anything(),
      expect.objectContaining({
        motivo: "Rechazada por reglas de experiencia: pide 8 anos de experiencia; encaje con backend",
        rechazada: true,
      }),
    );
  });

  it("sin rechazo no incluye la clave rechazada ni resumen cuando este es undefined", async () => {
    const m = montar({ resultado: puntuada({ resumen: undefined as unknown as null }) });

    await reextraerOferta(1, m.deps);

    const guardada = m.repositorio.guardarExtraccionYPuntuar.mock.calls[0]?.[3] as Record<string, unknown>;
    expect("rechazada" in guardada).toBe(false);
    expect("resumen" in guardada).toBe(false);
  });

  it("devuelve los avisos de evidencia y los registra con log.warn", async () => {
    const m = montar({ resultado: puntuada({ avisosEvidencia: ["cita A no aparece", "cita B no aparece"] }) });

    const salida = await reextraerOferta(1, m.deps);

    expect(salida).toMatchObject({ estado: "reextraida", avisos: ["cita A no aparece", "cita B no aparece"] });
    expect(m.log.warn).toHaveBeenCalledWith("[WARNING] Oferta 1 con aviso de evidencia: cita A no aparece");
    expect(m.log.warn).toHaveBeenCalledWith("[WARNING] Oferta 1 con aviso de evidencia: cita B no aparece");
  });

  it("tope diario agotado: sin_reextraer con razon tope_diario y no escribe nada", async () => {
    const m = montar({
      resultado: { estado: "sin_puntuar", razon: "tope_diario", detalle: "Tope diario de llamadas alcanzado" },
    });

    const salida = await reextraerOferta(1, m.deps);

    expect(salida).toEqual({
      estado: "sin_reextraer",
      ofertaId: 1,
      razon: "tope_diario",
      detalle: "Tope diario de llamadas alcanzado",
    });
    expect(m.repositorio.guardarExtraccionYPuntuar).not.toHaveBeenCalled();
    expect(m.repositorio.guardarExtraccionYDescartar).not.toHaveBeenCalled();
  });

  it.each(["timeout", "salida_invalida", "fallo_ejecucion", "error_api"] as const)(
    "fallo '%s': sin_reextraer y no escribe nada en el repositorio",
    async (razon) => {
      const m = montar({ resultado: { estado: "sin_puntuar", razon, detalle: "detalle del fallo" } });

      const salida = await reextraerOferta(1, m.deps);

      expect(salida).toEqual({ estado: "sin_reextraer", ofertaId: 1, razon, detalle: "detalle del fallo" });
      expect(m.repositorio.guardarExtraccionYPuntuar).not.toHaveBeenCalled();
      expect(m.repositorio.guardarExtraccionYDescartar).not.toHaveBeenCalled();
    },
  );

  it("sin 'ahora' ni 'log' en las dependencias funciona con los valores por defecto", async () => {
    const m = montar();
    const resto = { ...m.deps };
    delete resto.ahora;
    delete resto.log;

    const antes = Date.now();
    const salida = await reextraerOferta(1, resto);

    expect(salida.estado).toBe("reextraida");
    const extraidaEn = (m.repositorio.guardarExtraccionYPuntuar.mock.calls[0]?.[2] as { extraidaEn: Date })
      .extraidaEn;
    expect(extraidaEn.getTime()).toBeGreaterThanOrEqual(antes);
  });
});

describe("reextraerLote", () => {
  it("procesa los ids en orden y de forma secuencial", async () => {
    const m = montar({ filas: { 1: filaOferta(1), 2: filaOferta(2), 3: filaOferta(3) } });
    const eventos: string[] = [];
    m.puntuar.mockImplementation(async (oferta: OfertaNormalizada) => {
      eventos.push(`inicio ${oferta.idExterno}`);
      await new Promise((resolver) => setTimeout(resolver, 5));
      eventos.push(`fin ${oferta.idExterno}`);
      return puntuada();
    });

    const resultados = await reextraerLote([3, 1, 2], m.deps);

    expect(eventos).toEqual(["inicio ext-3", "fin ext-3", "inicio ext-1", "fin ext-1", "inicio ext-2", "fin ext-2"]);
    expect(resultados.map((r) => r.ofertaId)).toEqual([3, 1, 2]);
  });

  it("mezcla resultados: encontrada, no encontrada y fallo", async () => {
    const m = montar({ filas: { 1: filaOferta(1), 3: filaOferta(3) } });
    m.puntuar
      .mockResolvedValueOnce(puntuada())
      .mockResolvedValueOnce({ estado: "sin_puntuar", razon: "timeout", detalle: "tiempo agotado" });

    const resultados = await reextraerLote([1, 2, 3], m.deps);

    expect(resultados.map((r) => r.estado)).toEqual(["reextraida", "no_encontrada", "sin_reextraer"]);
    expect(m.repositorio.guardarExtraccionYPuntuar).toHaveBeenCalledTimes(1);
  });

  it("acepta exactamente MAX_LOTE_REEXTRACCION ids", async () => {
    const filas: Record<number, OfertaReextraible> = {};
    const ids = Array.from({ length: MAX_LOTE_REEXTRACCION }, (_, i) => i + 1);
    for (const id of ids) {
      filas[id] = filaOferta(id);
    }
    const m = montar({ filas });

    const resultados = await reextraerLote(ids, m.deps);

    expect(resultados).toHaveLength(MAX_LOTE_REEXTRACCION);
  });

  it("lanza si hay mas de MAX_LOTE_REEXTRACCION ids, sin puntuar nada", async () => {
    const m = montar();
    const ids = Array.from({ length: MAX_LOTE_REEXTRACCION + 1 }, (_, i) => i + 1);

    await expect(reextraerLote(ids, m.deps)).rejects.toThrow(Error);
    expect(m.obtenerOferta).not.toHaveBeenCalled();
    expect(m.puntuar).not.toHaveBeenCalled();
  });

  it("lanza si hay ids duplicados, sin puntuar nada", async () => {
    const m = montar({ filas: { 1: filaOferta(1), 2: filaOferta(2) } });

    await expect(reextraerLote([1, 2, 1], m.deps)).rejects.toThrow(Error);
    expect(m.obtenerOferta).not.toHaveBeenCalled();
    expect(m.puntuar).not.toHaveBeenCalled();
  });

  it.each([[0], [-3], [1.5], [Number.NaN]])("lanza si un id no es entero positivo (%s)", async (id) => {
    const m = montar();

    await expect(reextraerLote([1, id], m.deps)).rejects.toThrow(Error);
    expect(m.puntuar).not.toHaveBeenCalled();
  });

  it("lote vacio devuelve lista vacia", async () => {
    const m = montar();

    await expect(reextraerLote([], m.deps)).resolves.toEqual([]);
  });
});

describe("reextraccion con puntuarOferta real y ejecutable falso", () => {
  function entornoFalso(modo: string): NodeJS.ProcessEnv {
    return {
      PATH: process.env.PATH,
      CLAUDE_CODE_OAUTH_TOKEN: randomUUID(),
      CLAUDE_FALSO_MODO: modo,
      CLAUDE_FALSO_REGISTRO: join(dirTemporal, `${randomUUID()}.json`),
    };
  }

  function depsReales(tope: TopeDiario, entorno: NodeJS.ProcessEnv, filas: Record<number, OfertaReextraible>) {
    const m = montar({ filas });
    const deps: DependenciasReextraccion = {
      obtenerOferta: m.obtenerOferta as unknown as DependenciasReextraccion["obtenerOferta"],
      repositorio: m.deps.repositorio,
      puntuacion: {
        perfil,
        opciones: { config: { ...opcionesPrueba().config, ejecutable: RUTA_FALSO, timeoutMs: 5000 }, tope, entorno },
      },
      ahora: () => AHORA,
      log: m.log,
    };
    return { m, deps };
  }

  it("con TopeDiario(1) la segunda oferta del lote queda en tope_diario sin ejecutar el CLI", async () => {
    const entorno = entornoFalso("ok");
    const registro = entorno.CLAUDE_FALSO_REGISTRO as string;
    const { m, deps } = depsReales(new TopeDiario(1), entorno, { 1: filaOferta(1), 2: filaOferta(2) });

    const resultados = await reextraerLote([1, 2], deps);

    expect(resultados[0]).toMatchObject({ estado: "reextraida", ofertaId: 1 });
    expect(resultados[1]).toMatchObject({ estado: "sin_reextraer", ofertaId: 2, razon: "tope_diario" });
    expect(m.repositorio.guardarExtraccionYPuntuar).toHaveBeenCalledTimes(1);
    expect(m.repositorio.guardarExtraccionYPuntuar.mock.calls[0]?.[0]).toBe(1);
    expect(existsSync(registro)).toBe(true);
  });

  it("con el tope agotado de partida no lanza el CLI ni escribe", async () => {
    const entorno = entornoFalso("ok");
    const registro = entorno.CLAUDE_FALSO_REGISTRO as string;
    const { m, deps } = depsReales(new TopeDiario(0), entorno, { 1: filaOferta(1) });

    const salida = await reextraerOferta(1, deps);

    expect(salida).toMatchObject({ estado: "sin_reextraer", razon: "tope_diario" });
    expect(existsSync(registro)).toBe(false);
    expect(m.repositorio.guardarExtraccionYPuntuar).not.toHaveBeenCalled();
  });
});

// Evita avisos de importacion sin uso si el juicio de prueba deja de usarse en los datos.
void juicioDe;
