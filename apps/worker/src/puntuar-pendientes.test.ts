import { fileURLToPath } from "node:url";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { DesglosePuntuacion } from "@job-radar/db";
import { datosVacios } from "../tests/helpers/extraccion.js";
import { crearEjecutorPuntuarPendientes } from "./puntuar-pendientes.js";
import { ejecutarPasada } from "./run.js";
import type { PendientePuntuar, RepositorioPasada } from "./run.js";
import type { OfertaNormalizada } from "./connectors/types.js";
import { TopeDiario, type ResultadoPuntuacion } from "./scoring/claude.js";
import { cargarPerfil, type Perfil } from "./scoring/perfil.js";

// Espia sobre ejecutarPasada: conserva la implementacion real y registra sus argumentos.
vi.mock("./run.js", async (importarOriginal) => {
  const original = await importarOriginal<typeof import("./run.js")>();
  return { ...original, ejecutarPasada: vi.fn(original.ejecutarPasada) };
});

const AHORA = new Date("2026-06-01T10:00:00Z");
const ID_EJECUCION = 77;

function pendiente(id: number, idExterno: string, overrides: Partial<PendientePuntuar> = {}): PendientePuntuar {
  return {
    id,
    empresaId: 1,
    ats: "greenhouse",
    atsSlug: "empresa-1",
    idExterno,
    titulo: "Ingeniero/a de backend",
    texto: "Descripcion de la oferta",
    ubicacion: "Remoto",
    sueldo: null,
    url: `https://ejemplo.invalid/empresa-1/jobs/${idExterno}`,
    ...overrides,
  };
}

// Repositorio en memoria: ninguna empresa aprobada y las pendientes que indique el test.
function repositorioFalso(pendientes: PendientePuntuar[]): RepositorioPasada {
  return {
    listarEmpresasAprobadas: vi.fn(async () => []),
    listarPendientesPuntuar: vi.fn(async () => pendientes),
    guardarOferta: vi.fn(async () => ({ id: 0, creada: false })),
    guardarPuntuacion: vi.fn(async () => ({ creada: true })),
    guardarExtraccion: vi.fn(async () => {}),
    guardarExtraccionYDescartar: vi.fn(async () => {}),
    guardarExtraccionYPuntuar: vi.fn(async () => ({ creada: true })),
    descartarPrevio: vi.fn(async () => {}),
    marcarCribadas: vi.fn(async () => {}),
    descartarPostExtraccion: vi.fn(async () => {}),
    registrarFalloExtraccion: vi.fn(async () => ({ intentos: 1, estado: "pendiente" as const })),
    marcarDesaparecidas: vi.fn(async () => 0),
    ultimaVistaOferta: vi.fn(async () => null as Date | null),
    iniciarEjecucion: vi.fn(async () => ID_EJECUCION),
    finalizarEjecucion: vi.fn(async () => {}),
  };
}

type ResultadoPuntuada = Extract<ResultadoPuntuacion, { estado: "puntuada" }>;

function desgloseDe(total: number): DesglosePuntuacion {
  return {
    version: 1,
    prioridad: "aprender",
    variables: [{ variable: "puesto", peso: 25, factor: 1, puntos: 25, detalle: "prioritario" }],
    penalizaciones: [],
    total,
  };
}

function puntuada(puntuacion: number): ResultadoPuntuada {
  return {
    estado: "puntuada",
    puntuacion,
    motivos: ["encaje con backend"],
    modelo: "sonnet",
    desglose: desgloseDe(puntuacion),
    datosExtraidos: datosVacios(),
    avisosEvidencia: [],
    filtroDuro: { decision: "pasar", motivos: [] },
    veredicto: "aceptar",
    motivoVeredicto: null,
    resumen: null,
    rechazoExperiencia: null,
  };
}

function sinPuntuarTope(): ResultadoPuntuacion {
  return { estado: "sin_puntuar", razon: "tope_diario", detalle: "Tope diario alcanzado" };
}

function opciones(tope = new TopeDiario(10)) {
  return {
    config: {
      ejecutable: "no-usar",
      modelo: "sonnet",
      maxLlamadasDia: 10,
      timeoutMs: 1000,
      maxTurnos: 3,
    },
    tope,
  };
}

function loggerFalso() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

describe("crearEjecutorPuntuarPendientes", () => {
  let PERFIL: Perfil;

  beforeAll(() => {
    PERFIL = cargarPerfil(fileURLToPath(new URL("../../../config/perfil.yaml", import.meta.url)));
  });

  beforeEach(() => {
    vi.mocked(ejecutarPasada).mockClear();
  });

  it("puntua las pendientes sin empresas ni llamadas a conectores", async () => {
    const repo = repositorioFalso([pendiente(500, "P1"), pendiente(501, "P2")]);
    const puntuarLote = vi.fn(async (ofertas: OfertaNormalizada[]) => ofertas.map(() => puntuada(70)));
    const ejecutor = crearEjecutorPuntuarPendientes({
      repositorio: repo,
      puntuacion: { perfil: PERFIL, opciones: opciones(), puntuarLote },
      ahora: () => new Date(AHORA),
      sleep: vi.fn(async () => {}),
      log: loggerFalso(),
    });

    const resumen = await ejecutor();

    expect(repo.iniciarEjecucion).toHaveBeenCalledTimes(1);
    expect(repo.listarEmpresasAprobadas).toHaveBeenCalledTimes(1);
    expect(puntuarLote).toHaveBeenCalledTimes(1);
    expect(puntuarLote).toHaveBeenCalledWith(expect.any(Array), PERFIL, expect.anything());
    expect(repo.guardarExtraccionYPuntuar).toHaveBeenCalledTimes(2);
    expect(repo.guardarExtraccionYPuntuar).toHaveBeenCalledWith(
      500,
      expect.anything(),
      expect.anything(),
      expect.anything(),
    );
    expect(repo.guardarExtraccionYPuntuar).toHaveBeenCalledWith(
      501,
      expect.anything(),
      expect.anything(),
      expect.anything(),
    );
    expect(resumen).toMatchObject({
      empresas: 0,
      ofertasNuevas: 0,
      ofertasPendientes: 2,
      ofertasPuntuadas: 2,
    });
  });

  it("llama a ejecutarPasada sin conectores: ningun conector se invoca", async () => {
    const repo = repositorioFalso([pendiente(500, "P1")]);
    const puntuarLote = vi.fn(async (ofertas: OfertaNormalizada[]) => ofertas.map(() => puntuada(70)));
    const ejecutor = crearEjecutorPuntuarPendientes({
      repositorio: repo,
      puntuacion: { perfil: PERFIL, opciones: opciones(), puntuarLote },
      ahora: () => new Date(AHORA),
      sleep: vi.fn(async () => {}),
      log: loggerFalso(),
    });

    await ejecutor();

    expect(ejecutarPasada).toHaveBeenCalledTimes(1);
    const argumentos = vi.mocked(ejecutarPasada).mock.calls[0]?.[0];
    expect(argumentos?.conectores).toEqual({});
    expect(Object.keys(argumentos?.conectores ?? {})).toHaveLength(0);
  });

  it("con el tope diario agotado a mitad de lote, solo se guarda la puntuacion de la primera", async () => {
    const repo = repositorioFalso([pendiente(500, "P1"), pendiente(501, "P2")]);
    const puntuarLote = vi.fn(async (ofertas: OfertaNormalizada[]) =>
      ofertas.map((_oferta, indice) => (indice === 0 ? puntuada(70) : sinPuntuarTope())),
    );
    const ejecutor = crearEjecutorPuntuarPendientes({
      repositorio: repo,
      puntuacion: { perfil: PERFIL, opciones: opciones(), puntuarLote },
      ahora: () => new Date(AHORA),
      sleep: vi.fn(async () => {}),
      log: loggerFalso(),
    });

    const resumen = await ejecutor();

    expect(repo.guardarExtraccionYPuntuar).toHaveBeenCalledTimes(1);
    expect(repo.guardarExtraccionYPuntuar).toHaveBeenCalledWith(
      500,
      expect.anything(),
      expect.anything(),
      expect.anything(),
    );
    expect(resumen.ofertasPuntuadas).toBe(1);
    expect(resumen).toMatchObject({ claude: { topeAlcanzado: 1 } });
  });

  it("con TopeDiario agotado y el puntuador real, ninguna pendiente se puntua y se registra el tope", async () => {
    const repo = repositorioFalso([pendiente(500, "P1"), pendiente(501, "P2")]);
    const ejecutor = crearEjecutorPuntuarPendientes({
      repositorio: repo,
      puntuacion: { perfil: PERFIL, opciones: opciones(new TopeDiario(0)) },
      ahora: () => new Date(AHORA),
      sleep: vi.fn(async () => {}),
      log: loggerFalso(),
    });

    const resumen = await ejecutor();

    expect(repo.guardarExtraccionYPuntuar).not.toHaveBeenCalled();
    expect(resumen.ofertasPuntuadas).toBe(0);
    expect(resumen.errores.some((error) => /Tope diario/.test(error.mensaje))).toBe(true);
  });
});
