import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  MODULO_INCIDENCIA_MIGRACION,
  registrarMigracionFallida,
} from "../src/registrar-migracion";

// Entorno y datos de prueba generados en cada ejecucion; nunca literales.
function entornoDePrueba(): NodeJS.ProcessEnv {
  return { DATABASE_URL: `postgresql://${randomUUID()}:${randomUUID()}@127.0.0.1:1/radar` };
}

function modulo(registrarIncidenciaMigracion: (...args: unknown[]) => unknown) {
  return { registrarIncidenciaMigracion };
}

describe("registrarMigracionFallida: carga y llamada", () => {
  it("llama a registrarIncidenciaMigracion del modulo con el entorno y el error", async () => {
    const env = entornoDePrueba();
    const error = new Error(`fallo ${randomUUID()}`);
    const registrar = vi.fn(async () => undefined);
    const log = vi.fn<(mensaje: string) => void>();

    await registrarMigracionFallida(env, error, {
      cargar: async () => modulo(registrar),
      log,
    });

    expect(registrar).toHaveBeenCalledTimes(1);
    expect(registrar.mock.calls[0][0]).toBe(env);
    expect(registrar.mock.calls[0][1]).toBe(error);
    expect(log).not.toHaveBeenCalled();
  });

  it("resuelve sin rechazar cuando el modulo registra correctamente", async () => {
    const registrar = vi.fn(async () => undefined);

    await expect(
      registrarMigracionFallida(entornoDePrueba(), new Error("x"), {
        cargar: async () => modulo(registrar),
        log: vi.fn(),
      }),
    ).resolves.toBeUndefined();
  });
});

describe("registrarMigracionFallida: nunca rechaza", () => {
  it("si registrarIncidenciaMigracion rechaza, avisa con [WARNING] sin el mensaje del error", async () => {
    const marca = `marca-${randomUUID()}`;
    const registrar = vi.fn(async () => {
      throw new Error(`no conecta ${marca}`);
    });
    const log = vi.fn<(mensaje: string) => void>();

    await expect(
      registrarMigracionFallida(entornoDePrueba(), new Error("x"), {
        cargar: async () => modulo(registrar),
        log,
      }),
    ).resolves.toBeUndefined();

    expect(log).toHaveBeenCalledTimes(1);
    const [mensaje] = log.mock.calls[0];
    expect(mensaje.startsWith("[WARNING] ")).toBe(true);
    expect(mensaje).not.toContain(marca);
  });

  it("si registrarIncidenciaMigracion lanza de forma sincrona, avisa con [WARNING]", async () => {
    const marca = `marca-${randomUUID()}`;
    const registrar = vi.fn((): Promise<unknown> => {
      throw new Error(`sincrono ${marca}`);
    });
    const log = vi.fn<(mensaje: string) => void>();

    await registrarMigracionFallida(entornoDePrueba(), new Error("x"), {
      cargar: async () => modulo(registrar),
      log,
    });

    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0][0].startsWith("[WARNING]")).toBe(true);
    expect(log.mock.calls[0][0]).not.toContain(marca);
  });

  it("si cargar rechaza, avisa con [WARNING] sin el mensaje del error", async () => {
    const marca = `marca-${randomUUID()}`;
    const log = vi.fn<(mensaje: string) => void>();

    await expect(
      registrarMigracionFallida(entornoDePrueba(), new Error("x"), {
        cargar: async () => {
          throw new Error(`modulo no encontrado ${marca}`);
        },
        log,
      }),
    ).resolves.toBeUndefined();

    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0][0].startsWith("[WARNING]")).toBe(true);
    expect(log.mock.calls[0][0]).not.toContain(marca);
  });

  it("si el modulo cargado no exporta registrarIncidenciaMigracion, avisa con [WARNING]", async () => {
    const log = vi.fn<(mensaje: string) => void>();

    await expect(
      registrarMigracionFallida(entornoDePrueba(), new Error("x"), {
        cargar: async () => ({}),
        log,
      }),
    ).resolves.toBeUndefined();

    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0][0].startsWith("[WARNING]")).toBe(true);
  });

  it("resuelve aunque el log lance", async () => {
    const registrar = vi.fn(async () => {
      throw new Error("bd caida");
    });

    await expect(
      registrarMigracionFallida(entornoDePrueba(), new Error("x"), {
        cargar: async () => modulo(registrar),
        log: () => {
          throw new Error("log roto");
        },
      }),
    ).resolves.toBeUndefined();
  });
});

describe("MODULO_INCIDENCIA_MIGRACION", () => {
  it("apunta al modulo compilado del worker", () => {
    expect(MODULO_INCIDENCIA_MIGRACION.endsWith("/apps/worker/dist/incidencias/migracion.js")).toBe(
      true,
    );
  });

  it("resuelve desde la raiz del repo, fuera de packages/", () => {
    const esperado = new URL(
      "../../../apps/worker/dist/incidencias/migracion.js",
      import.meta.url,
    );
    expect(MODULO_INCIDENCIA_MIGRACION).toBe(esperado.href);
  });

  // El contrato con el worker no pasa por tipos: se comprueba contra el fuente.
  it("corresponde a un fuente del worker que exporta la funcion que se llama", () => {
    const fuente = MODULO_INCIDENCIA_MIGRACION.replace("/dist/", "/src/").replace(/\.js$/, ".ts");

    expect(readFileSync(new URL(fuente), "utf8")).toContain(
      "export async function registrarIncidenciaMigracion(",
    );
  });

  it("es una URL de fichero", () => {
    expect(MODULO_INCIDENCIA_MIGRACION).toMatch(/^file:\/\//);
  });
});
