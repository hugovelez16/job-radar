import { randomBytes, randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DatosRegistroIncidencia } from "../src/incidencias/emisor.js";
import { registrarIncidenciaMigracion } from "../src/incidencias/migracion.js";
import { entornoConSecretos, secretoGenerado } from "./helpers/secretos-generados.js";

const AHORA = new Date("2026-12-21T10:00:00.000Z");

// Entorno de prueba: contrasena de DATABASE_URL conocida por el test, SHA de imagen generado.
function entornoDePrueba(): { env: NodeJS.ProcessEnv; contrasena: string } {
  const contrasena = secretoGenerado();
  const env: NodeJS.ProcessEnv = {
    ...entornoConSecretos(),
    DATABASE_URL: `postgres://job_radar:${contrasena}@db.invalid:5432/job_radar_prueba`,
    BUILD_SHA: randomBytes(20).toString("hex"),
  };
  return { env, contrasena };
}

// Marca unica que el test busca en el registro y en el log para comprobar que no se filtra.
function marcaDePrueba(): string {
  return `marca-${randomUUID()}`;
}

// Error de migracion: cause.code de Postgres y un mensaje con token, contrasena y ruta.
function errorDeMigracion(marca: string, env: NodeJS.ProcessEnv, contrasena: string): Error {
  const causa = Object.assign(new Error(`relation "ofertas" does not exist ${marca} ${contrasena}`), {
    code: "42P01",
  });
  return Object.assign(
    new Error(`${marca} ${contrasena} ${env.TELEGRAM_BOT_TOKEN} /srv/job-radar/packages/db/drizzle`),
    { cause: causa },
  );
}

function registrarFalso() {
  return vi.fn<(datos: DatosRegistroIncidencia) => Promise<unknown>>(async () => undefined);
}

function logFalso() {
  return vi.fn<(mensaje: string) => void>();
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("registrarIncidenciaMigracion: registro de la incidencia", () => {
  it("registra con componente worker.migracion y tipo migracion, una sola vez", async () => {
    const { env, contrasena } = entornoDePrueba();
    const registrar = registrarFalso();

    await registrarIncidenciaMigracion(env, errorDeMigracion(marcaDePrueba(), env, contrasena), {
      registrar,
      log: logFalso(),
      ahora: () => AHORA,
    });

    expect(registrar).toHaveBeenCalledTimes(1);
    expect(registrar.mock.calls[0][0]).toMatchObject({
      componente: "worker.migracion",
      tipo: "migracion",
    });
  });

  it("toma el codigo del cause.code del error (42P01)", async () => {
    const { env, contrasena } = entornoDePrueba();
    const registrar = registrarFalso();

    await registrarIncidenciaMigracion(env, errorDeMigracion(marcaDePrueba(), env, contrasena), {
      registrar,
      log: logFalso(),
      ahora: () => AHORA,
    });

    const datos = registrar.mock.calls[0][0];
    expect(datos.codigo).toBe("42P01");
    expect(datos.paquete.codigo).toBe("42P01");
  });

  it("deja el codigo a null si el error no trae codigo ni status", async () => {
    const { env } = entornoDePrueba();
    const registrar = registrarFalso();

    await registrarIncidenciaMigracion(env, new Error("fallo sin codigo"), {
      registrar,
      log: logFalso(),
      ahora: () => AHORA,
    });

    expect(registrar.mock.calls[0][0].codigo).toBeNull();
  });

  it("no incluye en el registro ni en el paquete el texto del error, la contrasena ni el token", async () => {
    const { env, contrasena } = entornoDePrueba();
    const marca = marcaDePrueba();
    const registrar = registrarFalso();

    await registrarIncidenciaMigracion(env, errorDeMigracion(marca, env, contrasena), {
      registrar,
      log: logFalso(),
      ahora: () => AHORA,
    });

    const datos = registrar.mock.calls[0][0];
    const serializado = JSON.stringify(datos);
    expect(serializado).not.toContain(marca);
    expect(serializado).not.toContain(contrasena);
    expect(serializado).not.toContain(env.TELEGRAM_BOT_TOKEN ?? "");
    expect(datos.mensaje).not.toContain(marca);
    expect(datos.paquete.mensaje).not.toContain(marca);
  });

  it("no incluye la contrasena ni el texto cuando el error es una cadena con secretos", async () => {
    const { env, contrasena } = entornoDePrueba();
    const marca = marcaDePrueba();
    const registrar = registrarFalso();

    await registrarIncidenciaMigracion(env, `fallo ${marca} ${contrasena}`, {
      registrar,
      log: logFalso(),
      ahora: () => AHORA,
    });

    const serializado = JSON.stringify(registrar.mock.calls[0][0]);
    expect(serializado).not.toContain(marca);
    expect(serializado).not.toContain(contrasena);
  });

  it("usa como shaImagen el BUILD_SHA del entorno", async () => {
    const { env } = entornoDePrueba();
    const registrar = registrarFalso();

    await registrarIncidenciaMigracion(env, new Error("x"), {
      registrar,
      log: logFalso(),
      ahora: () => AHORA,
    });

    expect(registrar.mock.calls[0][0].paquete.shaImagen).toBe(env.BUILD_SHA);
  });

  it("deja shaImagen a null si no hay BUILD_SHA", async () => {
    const { env } = entornoDePrueba();
    delete env.BUILD_SHA;
    const registrar = registrarFalso();

    await registrarIncidenciaMigracion(env, new Error("x"), {
      registrar,
      log: logFalso(),
      ahora: () => AHORA,
    });

    expect(registrar.mock.calls[0][0].paquete.shaImagen).toBeNull();
  });

  it("usa el instante inyectado en el registro y en el paquete", async () => {
    const { env } = entornoDePrueba();
    const registrar = registrarFalso();

    await registrarIncidenciaMigracion(env, new Error("x"), {
      registrar,
      log: logFalso(),
      ahora: () => AHORA,
    });

    const datos = registrar.mock.calls[0][0];
    expect(datos.ahora).toEqual(AHORA);
    expect(datos.paquete.primeraVez).toBe(AHORA.toISOString());
    expect(datos.paquete.ultimaVez).toBe(AHORA.toISOString());
  });

  it("no envia nada a Telegram ni por la red", async () => {
    const { env } = entornoDePrueba();
    const fetchEspia = vi.spyOn(globalThis, "fetch");
    const registrar = registrarFalso();

    await registrarIncidenciaMigracion(env, new Error("x"), {
      registrar,
      log: logFalso(),
      ahora: () => AHORA,
    });

    expect(fetchEspia).not.toHaveBeenCalled();
  });
});

describe("registrarIncidenciaMigracion: nunca rechaza", () => {
  it("resuelve si registrar rechaza y avisa con [WARNING] sin el mensaje del error", async () => {
    const { env, contrasena } = entornoDePrueba();
    const marca = marcaDePrueba();
    const registrar = vi.fn(async () => {
      throw new Error(`no se pudo escribir ${marca} ${contrasena}`);
    });
    const log = logFalso();

    await expect(
      registrarIncidenciaMigracion(env, errorDeMigracion(marca, env, contrasena), {
        registrar,
        log,
        ahora: () => AHORA,
      }),
    ).resolves.toBeUndefined();

    const mensajes = log.mock.calls.map(([mensaje]) => mensaje);
    expect(mensajes.some((mensaje) => mensaje.startsWith("[WARNING]"))).toBe(true);
    const todo = mensajes.join("\n");
    expect(todo).not.toContain(marca);
    expect(todo).not.toContain(contrasena);
  });

  it("resuelve si registrar lanza de forma sincrona y avisa con [WARNING]", async () => {
    const { env, contrasena } = entornoDePrueba();
    const marca = marcaDePrueba();
    const registrar = vi.fn((): Promise<unknown> => {
      throw new Error(`sincrono ${marca}`);
    });
    const log = logFalso();

    await expect(
      registrarIncidenciaMigracion(env, errorDeMigracion(marca, env, contrasena), {
        registrar,
        log,
        ahora: () => AHORA,
      }),
    ).resolves.toBeUndefined();

    const mensajes = log.mock.calls.map(([mensaje]) => mensaje);
    expect(mensajes.some((mensaje) => mensaje.startsWith("[WARNING]"))).toBe(true);
    expect(mensajes.join("\n")).not.toContain(marca);
  });

  it("resuelve aunque el propio log lance", async () => {
    const { env, contrasena } = entornoDePrueba();
    const registrar = vi.fn(async () => {
      throw new Error("bd caida");
    });
    const log = vi.fn(() => {
      throw new Error("log roto");
    });

    await expect(
      registrarIncidenciaMigracion(env, errorDeMigracion(marcaDePrueba(), env, contrasena), {
        registrar,
        log,
        ahora: () => AHORA,
      }),
    ).resolves.toBeUndefined();
  });

  it("no avisa con [WARNING] si el registro funciona", async () => {
    const { env } = entornoDePrueba();
    const log = logFalso();

    await registrarIncidenciaMigracion(env, new Error("x"), {
      registrar: registrarFalso(),
      log,
      ahora: () => AHORA,
    });

    expect(log.mock.calls.some(([mensaje]) => mensaje.startsWith("[WARNING]"))).toBe(false);
  });
});

describe("registrarIncidenciaMigracion: sin DATABASE_URL y sin registrar", () => {
  it("no rechaza y emite [WARNING] por el log indicado", async () => {
    const env: NodeJS.ProcessEnv = { ...entornoConSecretos() };
    delete env.DATABASE_URL;
    const log = logFalso();

    await expect(
      registrarIncidenciaMigracion(env, new Error("x"), { log, ahora: () => AHORA }),
    ).resolves.toBeUndefined();

    expect(log.mock.calls.some(([mensaje]) => mensaje.startsWith("[WARNING]"))).toBe(true);
  });

  it("no incluye en el [WARNING] la contrasena ni el token del entorno", async () => {
    const { env, contrasena } = entornoDePrueba();
    delete env.DATABASE_URL;
    const log = logFalso();

    await registrarIncidenciaMigracion(env, errorDeMigracion(marcaDePrueba(), env, contrasena), {
      log,
      ahora: () => AHORA,
    });

    const todo = log.mock.calls.map(([mensaje]) => mensaje).join("\n");
    expect(todo).not.toContain(contrasena);
    expect(todo).not.toContain(env.TELEGRAM_BOT_TOKEN ?? "");
  });
});
