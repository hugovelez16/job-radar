import { describe, it, expect, vi } from "vitest";
import { iniciarEscucha } from "../src/bot/escuchar.js";
import type { OpcionesEscucha } from "../src/bot/escuchar.js";
import type { AccionesCandidatura } from "../src/bot/callbacks.js";
import type { ActualizacionTelegram } from "../src/bot/autorizacion.js";
import type { ClienteTelegram } from "../src/bot/telegram.js";

const CHAT_ID = "123456789";

function mensaje(updateId: number, texto: string, chatId: number | string = 123456789) {
  const actualizacion: ActualizacionTelegram = {
    update_id: updateId,
    message: { chat: { id: chatId }, text: texto },
  };
  return actualizacion;
}

function callback(updateId: number, datos: string, chatId: number | string = 123456789) {
  const actualizacion: ActualizacionTelegram = {
    update_id: updateId,
    callback_query: {
      id: `cb-${updateId}`,
      data: datos,
      message: { message_id: 10 + updateId, chat: { id: chatId } },
    },
  };
  return actualizacion;
}

function candidaturasFalsas() {
  return {
    preparar: vi.fn<AccionesCandidatura["preparar"]>(async () => "Preparando"),
    enviar: vi.fn<AccionesCandidatura["enviar"]>(async () => "Enviado"),
    editar: vi.fn<AccionesCandidatura["editar"]>(async () => "Editando"),
    descartar: vi.fn<AccionesCandidatura["descartar"]>(async () => "Descartado"),
    recibirTexto: vi.fn<AccionesCandidatura["recibirTexto"]>(async () => "aplicado"),
  };
}

// Ejecuta un sondeo de vaciado inicial (vacio) y luego un sondeo con el lote indicado; detiene el bucle.
async function ejecutarLote(lote: ActualizacionTelegram[]) {
  let llamadas = 0;
  const cliente: ClienteTelegram = {
    enviarMensaje: vi.fn<ClienteTelegram["enviarMensaje"]>(async () => undefined),
    obtenerActualizaciones: vi.fn<ClienteTelegram["obtenerActualizaciones"]>(async () => {
      llamadas += 1;
      if (llamadas === 1) {
        return [];
      }
      if (llamadas === 2) {
        return lote;
      }
      void escucha.detener();
      return [];
    }),
    responderCallback: vi.fn<ClienteTelegram["responderCallback"]>(async () => undefined),
    quitarBotones: vi.fn<ClienteTelegram["quitarBotones"]>(async () => undefined),
  };
  const candidaturas = candidaturasFalsas();
  const onError = vi.fn<OpcionesEscucha["onError"]>();
  const escucha = iniciarEscucha({
    cliente,
    chatId: CHAT_ID,
    actualizarEstado: vi.fn(async () => true),
    actualizarEmpresa: vi.fn(async () => true),
    candidaturas,
    onError,
    esperar: vi.fn(async () => undefined),
  });
  await vi.waitFor(() => expect(llamadas).toBeGreaterThan(2));
  await escucha.detener();
  return { cliente, candidaturas, onError };
}

describe("iniciarEscucha con mensajes de texto", () => {
  it("un message de texto del chat autorizado llega a recibirTexto", async () => {
    const { candidaturas, onError } = await ejecutarLote([mensaje(1, "Cuerpo nuevo")]);

    expect(candidaturas.recibirTexto).toHaveBeenCalledTimes(1);
    expect(candidaturas.recibirTexto).toHaveBeenCalledWith("Cuerpo nuevo");
    expect(onError).not.toHaveBeenCalled();
  });

  it("un message de otro chat se ignora", async () => {
    const { candidaturas, cliente } = await ejecutarLote([mensaje(1, "Cuerpo nuevo", 987654321)]);

    expect(candidaturas.recibirTexto).not.toHaveBeenCalled();
    expect(cliente.enviarMensaje).not.toHaveBeenCalled();
  });

  it("un boton cand: de otro chat no actua", async () => {
    const { candidaturas, cliente } = await ejecutarLote([callback(1, "cand:5:s", 987654321)]);

    expect(candidaturas.enviar).not.toHaveBeenCalled();
    expect(cliente.responderCallback).not.toHaveBeenCalled();
  });

  it("un boton cand: del chat autorizado llega al gestor", async () => {
    const { candidaturas } = await ejecutarLote([callback(1, "cand:5:s")]);

    expect(candidaturas.enviar).toHaveBeenCalledWith(5, 0);
  });

  it("procesa en orden un lote mixto de boton y texto", async () => {
    const { candidaturas } = await ejecutarLote([
      callback(1, "cand:5:e"),
      mensaje(2, "Nuevo cuerpo"),
    ]);

    expect(candidaturas.editar).toHaveBeenCalledWith(5);
    expect(candidaturas.recibirTexto).toHaveBeenCalledWith("Nuevo cuerpo");
    expect(candidaturas.editar.mock.invocationCallOrder[0]).toBeLessThan(
      candidaturas.recibirTexto.mock.invocationCallOrder[0],
    );
  });

  it("un fallo de recibirTexto se notifica con onError y no corta el bucle", async () => {
    let llamadas = 0;
    const candidaturas = candidaturasFalsas();
    candidaturas.recibirTexto.mockRejectedValueOnce(new Error("fallo de BD"));
    const onError = vi.fn<OpcionesEscucha["onError"]>();
    const lotes: ActualizacionTelegram[][] = [[mensaje(1, "uno"), mensaje(2, "dos")]];
    const cliente: ClienteTelegram = {
      enviarMensaje: vi.fn(async () => undefined),
      obtenerActualizaciones: vi.fn(async () => {
        const lote = lotes[llamadas] ?? [];
        llamadas += 1;
        if (llamadas > 1) {
          void escucha.detener();
        }
        return lote;
      }),
      responderCallback: vi.fn(async () => undefined),
      quitarBotones: vi.fn(async () => undefined),
    };
    const escucha = iniciarEscucha({
      cliente,
      chatId: CHAT_ID,
      actualizarEstado: vi.fn(async () => true),
      actualizarEmpresa: vi.fn(async () => true),
      candidaturas,
      onError,
      esperar: vi.fn(async () => undefined),
    });
    await vi.waitFor(() => expect(llamadas).toBeGreaterThan(1));
    await escucha.detener();

    expect(onError).toHaveBeenCalledTimes(1);
    expect(candidaturas.recibirTexto).toHaveBeenCalledTimes(2);
  });
});
