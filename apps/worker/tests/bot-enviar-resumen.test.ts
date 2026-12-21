import { describe, it, expect, vi } from "vitest";
import { enviarResumen } from "../src/bot/enviar-resumen.js";
import type { ClienteTelegram } from "../src/bot/telegram.js";
import { formatearOferta, ordenarParaResumen } from "../src/bot/resumen.js";
import type { OfertaResumen } from "../src/bot/resumen.js";

const WEB = "https://web.invalid";
const CHAT_ID = "123456789";
const UMBRAL = 80;

function oferta(id: number, overrides: Partial<OfertaResumen> = {}): OfertaResumen {
  return {
    id,
    titulo: `Ingeniero ${id}`,
    empresa: "Acme",
    ubicacion: "Madrid",
    sueldo: null,
    puntuacion: null,
    puedeCandidatar: false,
    ...overrides,
  };
}

function clienteFalso() {
  return { enviarMensaje: vi.fn<ClienteTelegram["enviarMensaje"]>(async () => undefined) };
}

// Botones esperados para una oferta: formato de callback_data "est:<id>:<i|a|d>".
function botonesDe(id: number) {
  return [
    { texto: "Interesa", datos: `est:${id}:i` },
    { texto: "Aplicada", datos: `est:${id}:a` },
    { texto: "Descartar", datos: `est:${id}:d` },
  ];
}

describe("enviarResumen", () => {
  it("envia primero la cabecera sin botones y despues una oferta por mensaje", async () => {
    const cliente = clienteFalso();
    const ofertas = [oferta(1), oferta(2)];

    const resultado = await enviarResumen({
      cliente,
      chatId: CHAT_ID,
      webBaseUrl: WEB,
      ofertas,
      sinOfertas: "mensaje",
      umbral: UMBRAL,
    });

    expect(cliente.enviarMensaje).toHaveBeenCalledTimes(3);
    const cabecera = cliente.enviarMensaje.mock.calls[0];
    expect(cabecera).toHaveLength(2);
    expect(cabecera).toEqual([CHAT_ID, "Ofertas nuevas: 2"]);
    expect(resultado).toEqual({ mensajes: 3 });
  });

  it("cada mensaje de oferta lleva los tres botones con su callback_data", async () => {
    const cliente = clienteFalso();

    await enviarResumen({
      cliente,
      chatId: CHAT_ID,
      webBaseUrl: WEB,
      ofertas: [oferta(4), oferta(9)],
      sinOfertas: "mensaje",
      umbral: UMBRAL,
    });

    const [, , primeraOferta] = cliente.enviarMensaje.mock.calls[1];
    const [, , segundaOferta] = cliente.enviarMensaje.mock.calls[2];
    expect(primeraOferta).toEqual(botonesDe(4));
    expect(segundaOferta).toEqual(botonesDe(9));
  });

  it("envia el texto de cada oferta con formatearOferta y el chatId recibido", async () => {
    const cliente = clienteFalso();
    const a = oferta(1, { sueldo: "40.000 EUR" });
    const b = oferta(2);

    await enviarResumen({
      cliente,
      chatId: CHAT_ID,
      webBaseUrl: WEB,
      ofertas: [a, b],
      sinOfertas: "mensaje",
      umbral: UMBRAL,
    });

    expect(cliente.enviarMensaje.mock.calls[1][0]).toBe(CHAT_ID);
    expect(cliente.enviarMensaje.mock.calls[1][1]).toBe(formatearOferta(a, WEB, UMBRAL));
    expect(cliente.enviarMensaje.mock.calls[2][1]).toBe(formatearOferta(b, WEB, UMBRAL));
  });

  it("envia las ofertas destacadas antes que el resto, por puntuacion descendente", async () => {
    const cliente = clienteFalso();
    const ofertas = [
      oferta(1, { puntuacion: 10 }),
      oferta(2, { puntuacion: 85 }),
      oferta(3, { puntuacion: null }),
      oferta(4, { puntuacion: 97 }),
    ];

    await enviarResumen({
      cliente,
      chatId: CHAT_ID,
      webBaseUrl: WEB,
      ofertas,
      sinOfertas: "mensaje",
      umbral: UMBRAL,
    });

    const ordenEsperado = ordenarParaResumen(ofertas, UMBRAL).map((o) => o.id);
    expect(ordenEsperado).toEqual([4, 2, 1, 3]);
    const idsEnviados = cliente.enviarMensaje.mock.calls
      .slice(1)
      .map(([, , botones]) => Number(botones?.[0]?.datos.split(":")[1]));
    expect(idsEnviados).toEqual(ordenEsperado);
  });

  it("marca la oferta destacada con [DESTACADA] en su mensaje", async () => {
    const cliente = clienteFalso();

    await enviarResumen({
      cliente,
      chatId: CHAT_ID,
      webBaseUrl: WEB,
      ofertas: [oferta(5, { puntuacion: 88 })],
      sinOfertas: "mensaje",
      umbral: UMBRAL,
    });

    expect(cliente.enviarMensaje.mock.calls[1][1]).toContain("[DESTACADA] Puntuacion: 88");
  });

  it("la cabecera refleja el recuento de destacadas con el umbral recibido", async () => {
    const cliente = clienteFalso();

    await enviarResumen({
      cliente,
      chatId: CHAT_ID,
      webBaseUrl: WEB,
      ofertas: [oferta(1, { puntuacion: 80 }), oferta(2, { puntuacion: 79 })],
      sinOfertas: "mensaje",
      umbral: UMBRAL,
    });

    expect(cliente.enviarMensaje.mock.calls[0][1]).toBe(
      "Ofertas nuevas: 2\nDestacadas (puntuacion >= 80): 1",
    );
  });

  it("sin ofertas y con mensaje envia solo 'Sin ofertas nuevas.' sin botones", async () => {
    const cliente = clienteFalso();

    const resultado = await enviarResumen({
      cliente,
      chatId: CHAT_ID,
      webBaseUrl: WEB,
      ofertas: [],
      sinOfertas: "mensaje",
      umbral: UMBRAL,
    });

    expect(cliente.enviarMensaje).toHaveBeenCalledTimes(1);
    expect(cliente.enviarMensaje.mock.calls[0]).toEqual([CHAT_ID, "Sin ofertas nuevas."]);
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
      umbral: UMBRAL,
    });

    expect(cliente.enviarMensaje).not.toHaveBeenCalled();
    expect(resultado).toEqual({ mensajes: 0 });
  });

  it("propaga el error de un envio de oferta y no envia las ofertas siguientes", async () => {
    const error = new Error("[ERROR] Telegram sendMessage fallo: HTTP 500");
    const cliente = clienteFalso();
    cliente.enviarMensaje
      .mockImplementationOnce(async () => undefined) // cabecera
      .mockImplementationOnce(async () => {
        throw error;
      }) // primera oferta
      .mockImplementation(async () => undefined);
    const ofertas = [oferta(1), oferta(2), oferta(3)];

    await expect(
      enviarResumen({
        cliente,
        chatId: CHAT_ID,
        webBaseUrl: WEB,
        ofertas,
        sinOfertas: "mensaje",
        umbral: UMBRAL,
      }),
    ).rejects.toBe(error);

    expect(cliente.enviarMensaje).toHaveBeenCalledTimes(2);
  });

  it("propaga el error si falla la cabecera y no envia ninguna oferta", async () => {
    const error = new Error("[ERROR] Telegram sendMessage fallo: HTTP 503");
    const cliente = clienteFalso();
    cliente.enviarMensaje.mockImplementationOnce(async () => {
      throw error;
    });

    await expect(
      enviarResumen({
        cliente,
        chatId: CHAT_ID,
        webBaseUrl: WEB,
        ofertas: [oferta(1)],
        sinOfertas: "mensaje",
        umbral: UMBRAL,
      }),
    ).rejects.toBe(error);

    expect(cliente.enviarMensaje).toHaveBeenCalledTimes(1);
  });

  it("devuelve como mensajes el total enviado: cabecera mas una por oferta", async () => {
    const cliente = clienteFalso();
    const ofertas = Array.from({ length: 120 }, (_, i) => oferta(i + 1));

    const resultado = await enviarResumen({
      cliente,
      chatId: CHAT_ID,
      webBaseUrl: WEB,
      ofertas,
      sinOfertas: "mensaje",
      umbral: UMBRAL,
    });

    expect(cliente.enviarMensaje).toHaveBeenCalledTimes(121);
    expect(resultado).toEqual({ mensajes: 121 });
  });
});
