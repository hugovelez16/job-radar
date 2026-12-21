import { describe, it, expect, vi } from "vitest";
import { crearAvisadorConIncidencias } from "../src/incidencias/emisor.js";
import type { Avisador, CausaAviso } from "../src/bot/avisar-error.js";
import { secretosDeEntorno } from "../src/incidencias/sanear.js";
import { entornoConSecretos, secretoGenerado } from "./helpers/secretos-generados.js";

const AHORA = new Date("2026-12-21T10:00:00.000Z");

function avisadorFalso() {
  return {
    fallo: vi.fn<Avisador["fallo"]>(async () => undefined),
    recuperada: vi.fn<Avisador["recuperada"]>(async () => undefined),
  } satisfies Avisador;
}

function registrarFalso() {
  return vi.fn<(datos: unknown) => Promise<unknown>>(async () => undefined);
}

function logFalso() {
  return { error: vi.fn<(mensaje: string) => void>() };
}

// Espera a que se ejecuten las continuaciones pendientes de la cola de microtareas.
async function unTurno(): Promise<void> {
  await new Promise<void>((resolver) => setImmediate(resolver));
}

describe("crearAvisadorConIncidencias: componente y tipo por causa", () => {
  it.each<[CausaAviso, string]>([
    ["pasada_error", "worker.pasada"],
    ["claude_sin_token", "worker.claude"],
    ["claude_fallos", "worker.claude"],
    ["tope_diario", "worker.claude"],
    ["migracion", "worker.migracion"],
    ["bd_inaccesible", "worker.bd"],
    ["scheduler", "worker.scheduler"],
    ["bot", "worker.bot"],
  ])("la causa %s registra con componente %s y tipo igual a la causa", async (causa, componente) => {
    const registrar = registrarFalso();
    const emisor = crearAvisadorConIncidencias({
      avisador: avisadorFalso(),
      registrar,
      secretos: [],
      ahora: () => AHORA,
      log: logFalso(),
    });

    await emisor.fallo(causa, "Detalle de prueba");

    expect(registrar).toHaveBeenCalledTimes(1);
    expect(registrar.mock.calls[0][0]).toMatchObject({ componente, tipo: causa });
  });
});

describe("crearAvisadorConIncidencias: fallo", () => {
  it("delega en avisador.fallo con causa y detalle", async () => {
    const avisador = avisadorFalso();
    const emisor = crearAvisadorConIncidencias({
      avisador,
      registrar: registrarFalso(),
      secretos: [],
      ahora: () => AHORA,
      log: logFalso(),
    });

    await emisor.fallo("pasada_error", "Fallo al procesar la pasada");

    expect(avisador.fallo).toHaveBeenCalledWith("pasada_error", "Fallo al procesar la pasada");
  });

  it("registra en cada llamada aunque el avisador deduplique", async () => {
    const avisador = avisadorFalso();
    const registrar = registrarFalso();
    const emisor = crearAvisadorConIncidencias({
      avisador,
      registrar,
      secretos: [],
      ahora: () => AHORA,
      log: logFalso(),
    });

    await emisor.fallo("bot", "primer fallo");
    await emisor.fallo("bot", "segundo fallo");

    expect(avisador.fallo).toHaveBeenCalledTimes(2);
    expect(registrar).toHaveBeenCalledTimes(2);
  });

  it("funciona sin avisador (null) y registra igualmente", async () => {
    const registrar = registrarFalso();
    const emisor = crearAvisadorConIncidencias({
      avisador: null,
      registrar,
      secretos: [],
      ahora: () => AHORA,
      log: logFalso(),
    });

    await expect(emisor.fallo("migracion", "Fallo de migracion")).resolves.toBeUndefined();
    expect(registrar).toHaveBeenCalledTimes(1);
  });

  it("pasa al registro el paquete saneado, la fecha y el mensaje", async () => {
    const registrar = registrarFalso();
    const emisor = crearAvisadorConIncidencias({
      avisador: avisadorFalso(),
      registrar,
      secretos: [],
      shaImagen: "a1b2c3d",
      ahora: () => AHORA,
      log: logFalso(),
    });

    await emisor.fallo("bd_inaccesible", "Base de datos no responde", {
      ejecucionId: 7,
      contadores: { empresasConError: 2, ofertasProcesadas: 50 },
    });

    expect(registrar.mock.calls[0][0]).toMatchObject({
      componente: "worker.bd",
      tipo: "bd_inaccesible",
      codigo: null,
      mensaje: "Base de datos no responde",
      ahora: AHORA,
      paquete: expect.objectContaining({
        tipo: "bd_inaccesible",
        componente: "worker.bd",
        ejecucionId: 7,
        shaImagen: "a1b2c3d",
        contadores: { empresasConError: 2, ofertasProcesadas: 50 },
      }),
    });
  });

  it("el codigo del registro sale del error de contexto", async () => {
    const registrar = registrarFalso();
    const emisor = crearAvisadorConIncidencias({
      avisador: avisadorFalso(),
      registrar,
      secretos: [],
      ahora: () => AHORA,
      log: logFalso(),
    });

    await emisor.fallo("claude_fallos", "Claude no responde", {
      error: Object.assign(new Error("timeout"), { status: 504 }),
    });

    expect(registrar.mock.calls[0][0]).toMatchObject({ codigo: "HTTP_504" });
  });

  it("no pasa al registro secretos presentes en el detalle", async () => {
    const env = entornoConSecretos();
    const secretos = secretosDeEntorno(env);
    const registrar = registrarFalso();
    const log = logFalso();
    const emisor = crearAvisadorConIncidencias({
      avisador: avisadorFalso(),
      registrar,
      secretos,
      ahora: () => AHORA,
      log,
    });

    await emisor.fallo("bot", `token ${env.TELEGRAM_BOT_TOKEN} en el detalle`);

    expect(JSON.stringify(registrar.mock.calls[0][0])).not.toContain(env.TELEGRAM_BOT_TOKEN);
  });
});

describe("crearAvisadorConIncidencias: el registro nunca rechaza", () => {
  it("si registrar rechaza, fallo resuelve y el log recibe [ERROR] sin el mensaje del error", async () => {
    const marca = secretoGenerado(12);
    const registrar = vi.fn(async () => {
      throw new Error(`no se pudo escribir ${marca}`);
    });
    const log = logFalso();
    const emisor = crearAvisadorConIncidencias({
      avisador: avisadorFalso(),
      registrar,
      secretos: [],
      ahora: () => AHORA,
      log,
    });

    await expect(emisor.fallo("scheduler", "Fallo del planificador")).resolves.toBeUndefined();

    expect(log.error).toHaveBeenCalledTimes(1);
    const linea = log.error.mock.calls[0][0];
    expect(linea).toContain("[ERROR]");
    expect(linea).not.toContain(marca);
  });

  it("el log de un registro fallido solo nombra la clase del error", async () => {
    class ErrorRegistroFalso extends Error {
      constructor(mensaje: string) {
        super(mensaje);
        this.name = "ErrorRegistroFalso";
      }
    }
    const registrar = vi.fn(async () => {
      throw new ErrorRegistroFalso("texto sensible de la oferta");
    });
    const log = logFalso();
    const emisor = crearAvisadorConIncidencias({
      avisador: avisadorFalso(),
      registrar,
      secretos: [],
      ahora: () => AHORA,
      log,
    });

    await emisor.fallo("bot", "Fallo del bot");

    const linea = log.error.mock.calls[0][0];
    expect(linea).toContain("ErrorRegistroFalso");
    expect(linea).not.toContain("texto sensible de la oferta");
  });

  it("un registrar que no resuelve no retrasa el aviso de Telegram", async () => {
    const avisador = avisadorFalso();
    const registrar = vi.fn(() => new Promise<unknown>(() => undefined));
    const emisor = crearAvisadorConIncidencias({
      avisador,
      registrar,
      secretos: [],
      ahora: () => AHORA,
      log: logFalso(),
    });

    void emisor.fallo("pasada_error", "Fallo con registro colgado");
    await unTurno();

    expect(avisador.fallo).toHaveBeenCalledWith("pasada_error", "Fallo con registro colgado");
  });

  it("un error con name que no es cadena no hace rechazar fallo", async () => {
    const error = Object.assign(new Error("x"), { name: 42 as unknown as string });
    const log = logFalso();
    const emisor = crearAvisadorConIncidencias({
      avisador: null,
      registrar: vi.fn(async () => {
        throw error;
      }),
      secretos: [],
      ahora: () => AHORA,
      log,
    });

    await expect(emisor.fallo("bot", "Fallo")).resolves.toBeUndefined();
    expect(log.error.mock.calls[0][0]).toContain("desconocido");
  });

  it("un log que lanza no hace rechazar fallo", async () => {
    const rechazar = async (): Promise<never> => {
      throw new Error("x");
    };
    const emisor = crearAvisadorConIncidencias({
      avisador: { fallo: rechazar, recuperada: rechazar },
      registrar: rechazar,
      secretos: [],
      ahora: () => AHORA,
      log: {
        error: () => {
          throw new Error("log roto");
        },
      },
    });

    await expect(emisor.fallo("bot", "Fallo")).resolves.toBeUndefined();
  });
});

describe("crearAvisadorConIncidencias: recuperada", () => {
  it("delega en avisador.recuperada y no registra", async () => {
    const avisador = avisadorFalso();
    const registrar = registrarFalso();
    const emisor = crearAvisadorConIncidencias({
      avisador,
      registrar,
      secretos: [],
      ahora: () => AHORA,
      log: logFalso(),
    });

    await emisor.recuperada("claude_fallos");

    expect(avisador.recuperada).toHaveBeenCalledWith("claude_fallos");
    expect(registrar).not.toHaveBeenCalled();
  });

  it("con avisador null no lanza", async () => {
    const emisor = crearAvisadorConIncidencias({
      avisador: null,
      registrar: registrarFalso(),
      secretos: [],
      ahora: () => AHORA,
      log: logFalso(),
    });

    await expect(emisor.recuperada("bot")).resolves.toBeUndefined();
  });
});
