import { describe, it, expect, vi } from "vitest";
import { enviarResumen } from "../src/bot/enviar-resumen.js";
import type { ClienteTelegram } from "../src/bot/telegram.js";
import { dividirResumen } from "../src/bot/resumen.js";
import type { OfertaResumen } from "../src/bot/resumen.js";

const WEB = "https://web.invalid";
const CHAT_ID = "123456789";

function oferta(id: number): OfertaResumen {
  return { id, titulo: `Ingeniero ${id}`, empresa: "Acme", ubicacion: "Madrid", sueldo: null };
}

function ofertaLarga(id: number): OfertaResumen {
  return {
    id,
    titulo: "T".repeat(5000),
    empresa: "E".repeat(5000),
    ubicacion: "U".repeat(5000),
    sueldo: "S".repeat(5000),
  };
}

function clienteFalso(): ClienteTelegram & { enviarMensaje: ReturnType<typeof vi.fn> } {
  return { enviarMensaje: vi.fn(async () => undefined) };
}

describe("enviarResumen", () => {
  it("envia un unico mensaje con el resumen al chatId recibido", async () => {
    const cliente = clienteFalso();
    const ofertas = [oferta(1), oferta(2)];

    const resultado = await enviarResumen({
      cliente,
      chatId: CHAT_ID,
      webBaseUrl: WEB,
      ofertas,
      sinOfertas: "mensaje",
    });

    const esperado = dividirResumen(ofertas, WEB);
    expect(cliente.enviarMensaje).toHaveBeenCalledTimes(esperado.length);
    expect(cliente.enviarMensaje).toHaveBeenCalledWith(CHAT_ID, esperado[0]);
    expect(resultado).toEqual({ mensajes: esperado.length });
  });

  it("envia cada parte en orden y siempre al mismo chatId", async () => {
    const cliente = clienteFalso();
    const ofertas = Array.from({ length: 120 }, (_, i) => ofertaLarga(i + 1));
    const esperado = dividirResumen(ofertas, WEB);

    const resultado = await enviarResumen({
      cliente,
      chatId: CHAT_ID,
      webBaseUrl: WEB,
      ofertas,
      sinOfertas: "mensaje",
    });

    expect(esperado.length).toBeGreaterThan(1);
    expect(cliente.enviarMensaje.mock.calls).toEqual(esperado.map((texto) => [CHAT_ID, texto]));
    expect(resultado).toEqual({ mensajes: esperado.length });
  });

  it("sin ofertas y con mensaje envia solo 'Sin ofertas nuevas.'", async () => {
    const cliente = clienteFalso();

    const resultado = await enviarResumen({
      cliente,
      chatId: CHAT_ID,
      webBaseUrl: WEB,
      ofertas: [],
      sinOfertas: "mensaje",
    });

    expect(cliente.enviarMensaje).toHaveBeenCalledTimes(1);
    expect(cliente.enviarMensaje).toHaveBeenCalledWith(CHAT_ID, "Sin ofertas nuevas.");
    expect(resultado).toEqual({ mensajes: 1 });
  });

  it("sin ofertas y con ninguno no envia nada y devuelve 0 mensajes", async () => {
    const cliente = clienteFalso();

    const resultado = await enviarResumen({
      cliente,
      chatId: CHAT_ID,
      webBaseUrl: WEB,
      ofertas: [],
      sinOfertas: "ninguno",
    });

    expect(cliente.enviarMensaje).not.toHaveBeenCalled();
    expect(resultado).toEqual({ mensajes: 0 });
  });

  it("propaga el error de un envio y no envia las partes siguientes", async () => {
    const error = new Error("[ERROR] Telegram sendMessage fallo: 500");
    const cliente = clienteFalso();
    cliente.enviarMensaje
      .mockImplementationOnce(async () => undefined)
      .mockImplementationOnce(async () => {
        throw error;
      })
      .mockImplementation(async () => undefined);
    const ofertas = Array.from({ length: 120 }, (_, i) => ofertaLarga(i + 1));
    expect(dividirResumen(ofertas, WEB).length).toBeGreaterThan(2);

    await expect(
      enviarResumen({
        cliente,
        chatId: CHAT_ID,
        webBaseUrl: WEB,
        ofertas,
        sinOfertas: "mensaje",
      }),
    ).rejects.toBe(error);

    expect(cliente.enviarMensaje).toHaveBeenCalledTimes(2);
  });
});
