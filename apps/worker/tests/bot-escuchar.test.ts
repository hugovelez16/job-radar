import { describe, it, expect, vi } from "vitest";
import { iniciarEscucha } from "../src/bot/escuchar.js";
import type { OpcionesEscucha } from "../src/bot/escuchar.js";
import type { DepsCallback } from "../src/bot/callbacks.js";
import type { ActualizacionTelegram } from "../src/bot/autorizacion.js";
import type { ClienteTelegram } from "../src/bot/telegram.js";

const CHAT_ID = "123456789";
const PAUSA_ERROR_MS = 5000;

// Un paso del guion del cliente: un lote de actualizaciones o un fallo de getUpdates.
type Paso = ActualizacionTelegram[] | Error;

function callbackValido(updateId: number, datos: string): ActualizacionTelegram {
  return {
    update_id: updateId,
    callback_query: {
      id: `cb-${updateId}`,
      data: datos,
      message: { message_id: 10 + updateId, chat: { id: 123456789 } },
    },
  };
}

function diferido<T>() {
  let resolver!: (valor: T) => void;
  const promesa = new Promise<T>((resolve) => {
    resolver = resolve;
  });
  return { promesa, resolver };
}

function clienteFalso(obtenerActualizaciones: ClienteTelegram["obtenerActualizaciones"]) {
  const cliente: ClienteTelegram = {
    enviarMensaje: vi.fn<ClienteTelegram["enviarMensaje"]>(async () => undefined),
    obtenerActualizaciones: vi.fn<ClienteTelegram["obtenerActualizaciones"]>(
      obtenerActualizaciones,
    ),
    responderCallback: vi.fn<ClienteTelegram["responderCallback"]>(async () => undefined),
    quitarBotones: vi.fn<ClienteTelegram["quitarBotones"]>(async () => undefined),
  };
  return cliente;
}

// Ejecuta el bucle con un guion de respuestas. Cuando el guion se agota, el propio
// cliente pide detener la escucha, de modo que el bucle termina sin temporizadores.
async function ejecutarConGuion(guion: Paso[], overrides: Partial<OpcionesEscucha> = {}) {
  let llamadas = 0;
  const cliente = clienteFalso(async () => {
    const paso = guion[llamadas];
    llamadas += 1;
    if (paso === undefined) {
      void escucha.detener();
      return [];
    }
    if (paso instanceof Error) {
      throw paso;
    }
    return paso;
  });
  const actualizarEstado = vi.fn<DepsCallback["actualizarEstado"]>(async () => true);
  const actualizarEmpresa = vi.fn<DepsCallback["actualizarEmpresa"]>(async () => true);
  const onError = vi.fn<OpcionesEscucha["onError"]>();
  const esperar = vi.fn<NonNullable<OpcionesEscucha["esperar"]>>(async () => undefined);

  const escucha = iniciarEscucha({
    cliente,
    chatId: CHAT_ID,
    actualizarEstado,
    actualizarEmpresa,
    onError,
    esperar,
    ...overrides,
  });

  await vi.waitFor(() => expect(llamadas).toBeGreaterThan(guion.length));
  await escucha.detener();

  return {
    obtener: vi.mocked(cliente.obtenerActualizaciones),
    actualizarEstado,
    actualizarEmpresa,
    onError,
    esperar,
    cliente,
  };
}

describe("iniciarEscucha", () => {
  it("la primera consulta usa offset 0 y el timeout de 30 segundos por defecto", async () => {
    const { obtener } = await ejecutarConGuion([[]]);

    expect(obtener.mock.calls[0]).toEqual([0, 30]);
  });

  it("usa el timeoutSegundos recibido en las opciones", async () => {
    const { obtener } = await ejecutarConGuion([[]], { timeoutSegundos: 5 });

    expect(obtener.mock.calls[0]).toEqual([0, 5]);
  });

  it("avanza el offset a update_id + 1 de la ultima actualizacion del lote", async () => {
    const { obtener } = await ejecutarConGuion([
      [callbackValido(5, "est:1:i"), callbackValido(7, "est:2:a")],
    ]);

    expect(obtener.mock.calls[1][0]).toBe(8);
  });

  it("procesa cada actualizacion del lote en orden y actualiza el estado de cada oferta", async () => {
    const { actualizarEstado, onError } = await ejecutarConGuion([
      [callbackValido(1, "est:1:i"), callbackValido(2, "est:2:d")],
    ]);

    expect(actualizarEstado.mock.calls).toEqual([
      [1, "interesa"],
      [2, "descartada"],
    ]);
    expect(onError).not.toHaveBeenCalled();
  });

  it("un callback emp:5:a recibido por el bucle llama a actualizarEmpresa(5, 'aprobada')", async () => {
    const { actualizarEmpresa, actualizarEstado, onError } = await ejecutarConGuion([
      [callbackValido(1, "emp:5:a")],
    ]);

    expect(actualizarEmpresa.mock.calls).toEqual([[5, "aprobada"]]);
    expect(actualizarEstado).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });

  it("ignora sin error las actualizaciones que no son callback_query y avanza el offset", async () => {
    const mensaje: ActualizacionTelegram = {
      update_id: 3,
      message: { chat: { id: 123456789 } },
    };
    const { actualizarEstado, onError, obtener } = await ejecutarConGuion([[mensaje]]);

    expect(actualizarEstado).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    expect(obtener.mock.calls[1][0]).toBe(4);
  });

  it("un error al procesar una actualizacion se notifica y se siguen procesando las demas", async () => {
    const error = new Error("[ERROR] fallo de base de datos");
    const guion: Paso[] = [[callbackValido(1, "est:1:i"), callbackValido(2, "est:2:a")]];
    let llamadasEstado = 0;
    const actualizarEstado = vi.fn<DepsCallback["actualizarEstado"]>(async () => {
      llamadasEstado += 1;
      if (llamadasEstado === 1) {
        throw error;
      }
      return true;
    });

    const { onError, obtener } = await ejecutarConGuion(guion, { actualizarEstado });

    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(error);
    expect(actualizarEstado).toHaveBeenCalledTimes(2);
    expect(actualizarEstado).toHaveBeenLastCalledWith(2, "aplicada");
    expect(obtener.mock.calls[1][0]).toBe(3);
  });

  it("un fallo de getUpdates se notifica, espera 5000 ms y reintenta con el mismo offset", async () => {
    const error = new Error("[ERROR] Telegram getUpdates fallo: HTTP 500");
    const { onError, esperar, obtener } = await ejecutarConGuion([
      [callbackValido(4, "est:1:i")],
      error,
      [],
    ]);

    expect(onError).toHaveBeenCalledWith(error);
    expect(esperar).toHaveBeenCalledWith(PAUSA_ERROR_MS);
    expect(obtener.mock.calls[1][0]).toBe(5);
    expect(obtener.mock.calls[2][0]).toBe(5);
    const ordenEspera = esperar.mock.invocationCallOrder[0];
    expect(ordenEspera).toBeGreaterThan(obtener.mock.invocationCallOrder[1]);
    expect(ordenEspera).toBeLessThan(obtener.mock.invocationCallOrder[2]);
  });

  it("onRecuperada se llama una vez cuando un sondeo funciona tras fallar, y no sin fallo previo", async () => {
    const onRecuperada = vi.fn();
    await ejecutarConGuion([[], new Error("[ERROR] Telegram getUpdates fallo: HTTP 500"), [], []], {
      onRecuperada,
    });

    expect(onRecuperada).toHaveBeenCalledTimes(1);
  });

  it("no vuelve a consultar hasta que termina la espera tras un fallo", async () => {
    const espera = diferido<void>();
    let llamadas = 0;
    const cliente = clienteFalso(async () => {
      llamadas += 1;
      if (llamadas === 1) {
        throw new Error("[ERROR] Telegram getUpdates fallo: HTTP 502");
      }
      // Segunda consulta: se pide la parada para no girar sobre microtareas sin fin.
      void escucha.detener();
      return [];
    });
    const esperar = vi.fn<NonNullable<OpcionesEscucha["esperar"]>>(() => espera.promesa);
    const escucha = iniciarEscucha({
      cliente,
      chatId: CHAT_ID,
      actualizarEstado: vi.fn(async () => true),
      actualizarEmpresa: vi.fn(async () => true),
      onError: vi.fn(),
      esperar,
    });

    await vi.waitFor(() => expect(esperar).toHaveBeenCalledTimes(1));
    expect(llamadas).toBe(1);

    espera.resolver();
    await vi.waitFor(() => expect(llamadas).toBe(2));
    await escucha.detener();
    expect(llamadas).toBe(2);
  });

  it("detener() deja terminar la iteracion en curso, la procesa y resuelve sin nuevas consultas", async () => {
    const respuesta = diferido<ActualizacionTelegram[]>();
    const cliente = clienteFalso(() => respuesta.promesa);
    const actualizarEstado = vi.fn<DepsCallback["actualizarEstado"]>(async () => true);
    const escucha = iniciarEscucha({
      cliente,
      chatId: CHAT_ID,
      actualizarEstado,
      actualizarEmpresa: vi.fn(async () => true),
      onError: vi.fn(),
      esperar: vi.fn(async () => undefined),
    });

    await vi.waitFor(() => expect(cliente.obtenerActualizaciones).toHaveBeenCalledTimes(1));
    const fin = escucha.detener();
    respuesta.resolver([callbackValido(1, "est:1:i")]);
    await fin;

    expect(cliente.obtenerActualizaciones).toHaveBeenCalledTimes(1);
    expect(actualizarEstado).toHaveBeenCalledWith(1, "interesa");
  });

  it("detener() durante la espera tras un fallo evita el reintento", async () => {
    const espera = diferido<void>();
    const cliente = clienteFalso(async () => {
      throw new Error("[ERROR] Telegram getUpdates fallo: HTTP 503");
    });
    const esperar = vi.fn<NonNullable<OpcionesEscucha["esperar"]>>(() => espera.promesa);
    const escucha = iniciarEscucha({
      cliente,
      chatId: CHAT_ID,
      actualizarEstado: vi.fn(async () => true),
      actualizarEmpresa: vi.fn(async () => true),
      onError: vi.fn(),
      esperar,
    });

    await vi.waitFor(() => expect(esperar).toHaveBeenCalledTimes(1));
    const fin = escucha.detener();
    espera.resolver();
    await fin;

    expect(cliente.obtenerActualizaciones).toHaveBeenCalledTimes(1);
  });
});
