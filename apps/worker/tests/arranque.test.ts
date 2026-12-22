import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cerrarEjecucionesHuerfanas, contarEjecucionesDesde } from "@job-radar/db";
import { arrancar } from "../src/arranque.js";
import { esPrimerArranque } from "../src/pasada-a-demanda.js";
import { iniciarPlanificador } from "../src/scheduler.js";

interface FilaEjecucion {
  id: number;
  inicio: Date;
  fin: Date | null;
  resultado: string | null;
  errores: { empresaId: number; mensaje: string }[];
}

// Estado compartido por los mocks: un almacen de ejecuciones en memoria y una base de datos falsa.
// Se define con vi.hoisted porque las fabricas de vi.mock se izan por encima de los imports.
const falsos = vi.hoisted(() => {
  const filas: FilaEjecucion[] = [];
  let siguiente = 1;

  const repo = {
    listarEmpresasAprobadas: vi.fn(async () => []),
    ultimaVistaOferta: vi.fn(async () => null),
    iniciarEjecucion: vi.fn(async (inicio: Date) => {
      const id = siguiente++;
      filas.push({ id, inicio, fin: null, resultado: null, errores: [] });
      return id;
    }),
    finalizarEjecucion: vi.fn(
      async (
        id: number,
        fin: Date,
        resultado: string,
        errores: { empresaId: number; mensaje: string }[],
      ) => {
        const fila = filas.find((f) => f.id === id);
        if (fila) {
          fila.fin = fin;
          fila.resultado = resultado;
          fila.errores = errores;
        }
      },
    ),
  };

  return {
    filas,
    repo,
    db: { etiqueta: "bd-falsa-en-memoria" },
    pool: { on: vi.fn(), end: vi.fn(async () => undefined) },
    avisador: {
      fallo: vi.fn(async () => undefined),
      recuperada: vi.fn(async () => undefined),
    },
    reiniciar(): void {
      filas.length = 0;
      siguiente = 1;
      // Ejecucion de una pasada anterior que el reinicio dejo sin cerrar.
      filas.push({
        id: siguiente++,
        inicio: new Date("2026-01-01T08:00:00Z"),
        fin: null,
        resultado: null,
        errores: [],
      });
    },
    cerrarHuerfanas(ahora: Date): number {
      let cerradas = 0;
      for (const fila of filas) {
        if (fila.fin === null) {
          fila.fin = ahora;
          fila.resultado = "error";
          fila.errores = [...fila.errores, { empresaId: 0, mensaje: "interrumpida (prueba)" }];
          cerradas += 1;
        }
      }
      return cerradas;
    },
    contarDesde(desde: Date): number {
      return filas.filter((f) => f.inicio.getTime() >= desde.getTime()).length;
    },
  };
});

vi.mock("@job-radar/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@job-radar/db")>()),
  createDb: vi.fn(() => ({ db: falsos.db, pool: falsos.pool })),
  crearRepositorioPasada: vi.fn(() => falsos.repo),
  crearRepositorioPuntuarPendientes: vi.fn(() => falsos.repo),
  cerrarEjecucionesHuerfanas: vi.fn(async (_db: unknown, ahora: Date) =>
    falsos.cerrarHuerfanas(ahora),
  ),
  contarEjecucionesDesde: vi.fn(async (_db: unknown, desde: Date) => falsos.contarDesde(desde)),
}));

vi.mock("../src/scheduler.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/scheduler.js")>()),
  iniciarPlanificador: vi.fn(() => ({
    proximaEjecucion: () => new Date(Date.now() + 3_600_000),
    detener: vi.fn(),
  })),
}));

vi.mock("../src/semillas.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/semillas.js")>()),
  leerSemillas: vi.fn(() => []),
  sembrarEmpresas: vi.fn(async () => ({ candidatasConAts: 0 })),
}));

vi.mock("../src/preparar-puntuacion.js", () => ({
  prepararPuntuacion: vi.fn(async () => null),
}));

vi.mock("../src/discovery/semanal.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/discovery/semanal.js")>()),
  esPasadaDeDescubrimiento: vi.fn(() => false),
}));

vi.mock("../src/pasada-a-demanda.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/pasada-a-demanda.js")>()),
  esPrimerArranque: vi.fn(async () => false),
}));

vi.mock("../src/incidencias/emisor.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/incidencias/emisor.js")>()),
  crearAvisadorConIncidencias: vi.fn(() => falsos.avisador),
}));

// Entorno minimo: solo la URL de la base de datos (falsa, no se conecta) y un perfil sin datos personales.
const RUTA_PERFIL = fileURLToPath(new URL("./fixtures/perfil-arranque.yaml", import.meta.url));
const ENTORNO = {
  DATABASE_URL: "postgresql://prueba@localhost:5432/radar_arranque_prueba",
  JOB_RADAR_PERFIL: RUTA_PERFIL,
};

describe("arrancar y las ejecuciones huerfanas", () => {
  let listenersAntes: Map<string, Set<(...args: unknown[]) => void>>;
  let espiaError: ReturnType<typeof vi.spyOn>;
  let espiaLog: ReturnType<typeof vi.spyOn>;
  let espiaWarn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    falsos.reiniciar();
    listenersAntes = new Map(
      (["SIGTERM", "SIGINT"] as const).map((senal) => [
        senal,
        new Set(process.listeners(senal) as ((...args: unknown[]) => void)[]),
      ]),
    );
    espiaError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    espiaLog = vi.spyOn(console, "log").mockImplementation(() => undefined);
    espiaWarn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  afterEach(() => {
    // Retira los listeners de SIGTERM y SIGINT que arrancar() haya añadido.
    for (const senal of ["SIGTERM", "SIGINT"] as const) {
      const previos = listenersAntes.get(senal) ?? new Set();
      for (const listener of process.listeners(senal)) {
        if (!previos.has(listener as (...args: unknown[]) => void)) {
          process.removeListener(senal, listener);
        }
      }
    }
    espiaError.mockRestore();
    espiaLog.mockRestore();
    espiaWarn.mockRestore();
  });

  it("cierra las huerfanas con la base de datos y una fecha antes de planificar", async () => {
    await arrancar(ENTORNO);

    expect(cerrarEjecucionesHuerfanas).toHaveBeenCalledTimes(1);
    expect(cerrarEjecucionesHuerfanas).toHaveBeenCalledWith(falsos.db, expect.any(Date));
    const ordenCierre = vi.mocked(cerrarEjecucionesHuerfanas).mock.invocationCallOrder[0] ?? 0;
    const ordenPlanificador = vi.mocked(iniciarPlanificador).mock.invocationCallOrder[0] ?? 0;
    expect(ordenCierre).toBeGreaterThan(0);
    expect(ordenCierre).toBeLessThan(ordenPlanificador);
    expect(falsos.filas[0]).toMatchObject({ id: 1, resultado: "error" });
    expect(falsos.filas[0]?.fin).toBeInstanceOf(Date);
  });

  it("la pasada programada se ejecuta despues del cierre y queda registrada", async () => {
    await arrancar(ENTORNO);
    const opciones = vi.mocked(iniciarPlanificador).mock.calls[0]?.[0];
    expect(opciones).toBeDefined();

    await opciones?.ejecutar();

    expect(falsos.repo.iniciarEjecucion).toHaveBeenCalledTimes(1);
    expect(falsos.repo.finalizarEjecucion).toHaveBeenCalledTimes(1);
    const nueva = falsos.filas.find((f) => f.id !== 1);
    expect(nueva).toBeDefined();
    expect(nueva?.fin).toBeInstanceOf(Date);
    expect(nueva?.resultado).not.toBeNull();
    // La huerfana sigue cerrada por el arranque y no se reabre.
    expect(falsos.filas[0]).toMatchObject({ resultado: "error" });
  });

  it("si cerrar las huerfanas lanza, arranca igualmente, registra un [ERROR] y planifica", async () => {
    vi.mocked(cerrarEjecucionesHuerfanas).mockRejectedValueOnce(
      new Error("fallo simulado de la base de datos"),
    );

    await expect(arrancar(ENTORNO)).resolves.toBeUndefined();

    expect(espiaError).toHaveBeenCalledWith(expect.stringContaining("[ERROR]"));
    expect(iniciarPlanificador).toHaveBeenCalledTimes(1);
    expect(falsos.filas[0]?.fin).toBeNull();
  });

  it.each(["0", "11", "-1", "2.5", "abc", "1e1"])(
    "con PASADAS_MAX_DIA=%j rechaza con [ERROR] que nombra la variable y no planifica",
    async (valor) => {
      await expect(arrancar({ ...ENTORNO, PASADAS_MAX_DIA: valor })).rejects.toThrow(
        /^\[ERROR\] .*PASADAS_MAX_DIA/,
      );

      expect(iniciarPlanificador).not.toHaveBeenCalled();
    },
  );

  it("con PASADAS_MAX_DIA=3 y tres horas en JOB_RADAR_HORAS arranca y planifica las tres", async () => {
    await expect(
      arrancar({ ...ENTORNO, PASADAS_MAX_DIA: "3", JOB_RADAR_HORAS: "08:00,14:00,20:00" }),
    ).resolves.toBeUndefined();

    expect(iniciarPlanificador).toHaveBeenCalledTimes(1);
    expect(vi.mocked(iniciarPlanificador).mock.calls[0]?.[0]?.horas).toEqual([
      "08:00",
      "14:00",
      "20:00",
    ]);
  });

  it("con tres horas y sin PASADAS_MAX_DIA rechaza con [ERROR] porque el maximo por defecto es 2", async () => {
    await expect(
      arrancar({ ...ENTORNO, JOB_RADAR_HORAS: "08:00,14:00,20:00" }),
    ).rejects.toThrow(/^\[ERROR\]/);

    expect(iniciarPlanificador).not.toHaveBeenCalled();
  });

  it("el primer arranque cuenta con incluirInterrumpidas y el cupo de la pasada no", async () => {
    vi.mocked(esPrimerArranque).mockImplementationOnce(
      async (contar) => (await contar(new Date(0))) === 0,
    );
    // Base recien creada: sin filas, para que se lance la pasada del primer arranque.
    falsos.filas.length = 0;

    await arrancar(ENTORNO);

    // Las llamadas se leen como unknown[][] porque la opcion nueva no esta en la firma antigua.
    const llamadas = vi.mocked(contarEjecucionesDesde).mock.calls as unknown[][];
    expect(llamadas).toContainEqual([falsos.db, new Date(0), { incluirInterrumpidas: true }]);

    await vi.waitFor(() => {
      const delCupo = llamadas.filter(
        (llamada) => llamada[1] instanceof Date && llamada[1].getTime() !== 0,
      );
      expect(delCupo.length).toBeGreaterThan(0);
      for (const llamada of delCupo) {
        const opciones = llamada[2] as { incluirInterrumpidas?: boolean } | undefined;
        expect(opciones?.incluirInterrumpidas).not.toBe(true);
      }
    });
  });
});
