import { randomUUID } from "node:crypto";
import { describe, it, expect, vi } from "vitest";
import { crearClienteTelegram } from "../src/bot/telegram.js";
import type { ClienteTelegram, FetchLike, RespuestaHttp } from "../src/bot/telegram.js";

const TOKEN = `t${randomUUID()}:fake`;
const CHAT_ID = "123456789";
const PREFIJO_ERROR = "[ERROR] Telegram sendMessage fallo:";

function respuesta(status: number, cuerpo = ""): RespuestaHttp {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => cuerpo,
  };
}

async function capturarError(operacion: Promise<unknown>): Promise<Error> {
  try {
    await operacion;
  } catch (error) {
    if (error instanceof Error) {
      return error;
    }
    throw new Error("[ERROR] el rechazo no es una instancia de Error", { cause: error });
  }
  throw new Error("[ERROR] la operacion debia fallar y termino correctamente");
}

// Cada metodo del cliente con una llamada valida, para probar el mismo comportamiento
// de error (status, timeout, token) en todos ellos.
const OPERACIONES: Record<
  "enviarMensaje" | "obtenerActualizaciones" | "responderCallback" | "quitarBotones",
  (cliente: ClienteTelegram) => Promise<unknown>
> = {
  enviarMensaje: (cliente) => cliente.enviarMensaje(CHAT_ID, "Hola"),
  obtenerActualizaciones: (cliente) => cliente.obtenerActualizaciones(0, 30),
  responderCallback: (cliente) => cliente.responderCallback("callback-prueba", "Estado: Interesa"),
  quitarBotones: (cliente) => cliente.quitarBotones(CHAT_ID, 42),
};

describe("crearClienteTelegram", () => {
  it("envia un POST a la API de sendMessage con el token en la URL", async () => {
    const fetchFalso = vi.fn<FetchLike>(async () => respuesta(200, '{"ok":true}'));
    const cliente = crearClienteTelegram({ token: TOKEN, fetch: fetchFalso });

    await cliente.enviarMensaje(CHAT_ID, "Hola");

    expect(fetchFalso).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFalso.mock.calls[0];
    expect(url).toBe(`https://api.telegram.org/bot${TOKEN}/sendMessage`);
    expect(init.method).toBe("POST");
  });

  it("envia cabecera application/json y cuerpo con chat_id, text y disable_web_page_preview", async () => {
    const fetchFalso = vi.fn<FetchLike>(async () => respuesta(200, '{"ok":true}'));
    const cliente = crearClienteTelegram({ token: TOKEN, fetch: fetchFalso });

    await cliente.enviarMensaje(CHAT_ID, "Texto de prueba");

    const [, init] = fetchFalso.mock.calls[0];
    expect(init.headers["content-type"]).toBe("application/json");
    expect(JSON.parse(init.body)).toEqual({
      chat_id: CHAT_ID,
      text: "Texto de prueba",
      disable_web_page_preview: true,
    });
  });

  it("resuelve sin error cuando la respuesta es ok", async () => {
    const fetchFalso = vi.fn<FetchLike>(async () => respuesta(200, '{"ok":true}'));
    const cliente = crearClienteTelegram({ token: TOKEN, fetch: fetchFalso });

    await expect(cliente.enviarMensaje(CHAT_ID, "Hola")).resolves.toBeUndefined();
  });

  it("devuelve el message_id del mensaje enviado cuando la respuesta lo incluye", async () => {
    const fetchFalso = vi.fn<FetchLike>(async () =>
      respuesta(200, '{"ok":true,"result":{"message_id":321}}'),
    );
    const cliente = crearClienteTelegram({ token: TOKEN, fetch: fetchFalso });

    await expect(cliente.enviarMensaje(CHAT_ID, "Hola")).resolves.toBe(321);
  });

  it("devuelve undefined si la respuesta no trae un message_id valido", async () => {
    const fetchFalso = vi.fn<FetchLike>(async () =>
      respuesta(200, '{"ok":true,"result":{"message_id":"no-numero"}}'),
    );
    const cliente = crearClienteTelegram({ token: TOKEN, fetch: fetchFalso });

    await expect(cliente.enviarMensaje(CHAT_ID, "Hola")).resolves.toBeUndefined();
  });

  it.each([400, 401, 404, 429, 500, 503])(
    "rechaza con mensaje de error que incluye el status %i y no incluye el token",
    async (status) => {
      const cuerpo = JSON.stringify({ ok: false, description: `Bad Request ${TOKEN}` });
      const fetchFalso = vi.fn<FetchLike>(async () => respuesta(status, cuerpo));
      const cliente = crearClienteTelegram({ token: TOKEN, fetch: fetchFalso });

      const error = await capturarError(cliente.enviarMensaje(CHAT_ID, "Hola"));

      expect(error.message.startsWith(PREFIJO_ERROR)).toBe(true);
      expect(error.message).toContain(String(status));
      expect(error.message).not.toContain(TOKEN);
    },
  );

  it("no incluye el token en el mensaje cuando fetch lanza un error que lo contiene", async () => {
    const fetchFalso = vi.fn<FetchLike>(async () => {
      throw new Error(`connect ECONNREFUSED https://api.telegram.org/bot${TOKEN}/sendMessage`);
    });
    const cliente = crearClienteTelegram({ token: TOKEN, fetch: fetchFalso });

    const error = await capturarError(cliente.enviarMensaje(CHAT_ID, "Hola"));

    expect(error).toBeInstanceOf(Error);
    expect(error.message).not.toContain(TOKEN);
  });

  it("propaga un tiempo de espera agotado como error sin el token", async () => {
    const fetchFalso = vi.fn<FetchLike>(async () => {
      throw new DOMException(`The operation timed out for bot${TOKEN}`, "TimeoutError");
    });
    const cliente = crearClienteTelegram({ token: TOKEN, fetch: fetchFalso });

    const error = await capturarError(cliente.enviarMensaje(CHAT_ID, "Hola"));

    expect(error).toBeInstanceOf(Error);
    expect(error.message).not.toContain(TOKEN);
  });

  describe("sendMessage con botones", () => {
    const botones = [
      { texto: "Interesa", datos: "est:7:i" },
      { texto: "Aplicada", datos: "est:7:a" },
      { texto: "Descartar", datos: "est:7:d" },
    ];

    it("envia reply_markup con una sola fila de botones inline y sus callback_data", async () => {
      const fetchFalso = vi.fn<FetchLike>(async () => respuesta(200, '{"ok":true}'));
      const cliente = crearClienteTelegram({ token: TOKEN, fetch: fetchFalso });

      await cliente.enviarMensaje(CHAT_ID, "Oferta", botones);

      const [, init] = fetchFalso.mock.calls[0];
      expect(JSON.parse(init.body)).toEqual({
        chat_id: CHAT_ID,
        text: "Oferta",
        disable_web_page_preview: true,
        reply_markup: {
          inline_keyboard: [
            [
              { text: "Interesa", callback_data: "est:7:i" },
              { text: "Aplicada", callback_data: "est:7:a" },
              { text: "Descartar", callback_data: "est:7:d" },
            ],
          ],
        },
      });
    });

    it("no envia reply_markup cuando no se pasan botones", async () => {
      const fetchFalso = vi.fn<FetchLike>(async () => respuesta(200, '{"ok":true}'));
      const cliente = crearClienteTelegram({ token: TOKEN, fetch: fetchFalso });

      await cliente.enviarMensaje(CHAT_ID, "Sin botones");

      const [, init] = fetchFalso.mock.calls[0];
      expect(JSON.parse(init.body)).not.toHaveProperty("reply_markup");
    });
  });

  describe("obtenerActualizaciones", () => {
    it("envia POST a getUpdates con offset, timeout y allowed_updates de callback_query y message", async () => {
      const fetchFalso = vi.fn<FetchLike>(async () => respuesta(200, '{"ok":true,"result":[]}'));
      const cliente = crearClienteTelegram({ token: TOKEN, fetch: fetchFalso });

      await cliente.obtenerActualizaciones(5, 30);

      const [url, init] = fetchFalso.mock.calls[0];
      expect(url).toBe(`https://api.telegram.org/bot${TOKEN}/getUpdates`);
      expect(init.method).toBe("POST");
      expect(init.headers["content-type"]).toBe("application/json");
      expect(JSON.parse(init.body)).toEqual({
        offset: 5,
        timeout: 30,
        allowed_updates: ["callback_query", "message"],
      });
    });

    it("devuelve el campo result de la respuesta", async () => {
      const actualizaciones = [
        {
          update_id: 10,
          callback_query: {
            id: "cb-1",
            data: "est:3:i",
            message: { message_id: 99, chat: { id: 123456789 } },
          },
        },
      ];
      const fetchFalso = vi.fn<FetchLike>(async () =>
        respuesta(200, JSON.stringify({ ok: true, result: actualizaciones })),
      );
      const cliente = crearClienteTelegram({ token: TOKEN, fetch: fetchFalso });

      await expect(cliente.obtenerActualizaciones(0, 30)).resolves.toEqual(actualizaciones);
    });

    it("devuelve un array vacio cuando no hay actualizaciones", async () => {
      const fetchFalso = vi.fn<FetchLike>(async () => respuesta(200, '{"ok":true,"result":[]}'));
      const cliente = crearClienteTelegram({ token: TOKEN, fetch: fetchFalso });

      await expect(cliente.obtenerActualizaciones(0, 30)).resolves.toEqual([]);
    });

    it("lanza el error exacto de getUpdates con el status HTTP, sin token ni cuerpo", async () => {
      const cuerpo = JSON.stringify({ ok: false, description: `Conflict ${TOKEN}` });
      const fetchFalso = vi.fn<FetchLike>(async () => respuesta(409, cuerpo));
      const cliente = crearClienteTelegram({ token: TOKEN, fetch: fetchFalso });

      const error = await capturarError(cliente.obtenerActualizaciones(0, 30));

      expect(error.message).toBe("[ERROR] Telegram getUpdates fallo: HTTP 409");
      expect(error.message).not.toContain(TOKEN);
    });
  });

  describe("responderCallback", () => {
    it("envia POST a answerCallbackQuery con callback_query_id y text", async () => {
      const fetchFalso = vi.fn<FetchLike>(async () => respuesta(200, '{"ok":true}'));
      const cliente = crearClienteTelegram({ token: TOKEN, fetch: fetchFalso });

      await cliente.responderCallback("cb-1", "Estado: Interesa");

      const [url, init] = fetchFalso.mock.calls[0];
      expect(url).toBe(`https://api.telegram.org/bot${TOKEN}/answerCallbackQuery`);
      expect(init.method).toBe("POST");
      expect(JSON.parse(init.body)).toEqual({
        callback_query_id: "cb-1",
        text: "Estado: Interesa",
      });
    });

    it("resuelve sin valor cuando la respuesta es ok", async () => {
      const fetchFalso = vi.fn<FetchLike>(async () => respuesta(200, '{"ok":true}'));
      const cliente = crearClienteTelegram({ token: TOKEN, fetch: fetchFalso });

      await expect(cliente.responderCallback("cb-1", "Listo")).resolves.toBeUndefined();
    });
  });

  describe("quitarBotones", () => {
    it("envia POST a editMessageReplyMarkup con un teclado inline vacio", async () => {
      const fetchFalso = vi.fn<FetchLike>(async () => respuesta(200, '{"ok":true}'));
      const cliente = crearClienteTelegram({ token: TOKEN, fetch: fetchFalso });

      await cliente.quitarBotones(CHAT_ID, 42);

      const [url, init] = fetchFalso.mock.calls[0];
      expect(url).toBe(`https://api.telegram.org/bot${TOKEN}/editMessageReplyMarkup`);
      expect(init.method).toBe("POST");
      expect(JSON.parse(init.body)).toEqual({
        chat_id: CHAT_ID,
        message_id: 42,
        reply_markup: { inline_keyboard: [] },
      });
    });

    it("resuelve sin valor cuando la respuesta es ok", async () => {
      const fetchFalso = vi.fn<FetchLike>(async () => respuesta(200, '{"ok":true}'));
      const cliente = crearClienteTelegram({ token: TOKEN, fetch: fetchFalso });

      await expect(cliente.quitarBotones(CHAT_ID, 42)).resolves.toBeUndefined();
    });
  });

  describe("saneado de errores en todos los metodos", () => {
    const METODOS = Object.keys(OPERACIONES) as (keyof typeof OPERACIONES)[];

    it.each(METODOS)("%s rechaza con status HTTP 4xx/5xx sin el token ni el cuerpo", async (metodo) => {
      for (const status of [400, 403, 500]) {
        const cuerpo = JSON.stringify({ ok: false, description: `secreto ${TOKEN}` });
        const fetchFalso = vi.fn<FetchLike>(async () => respuesta(status, cuerpo));
        const cliente = crearClienteTelegram({ token: TOKEN, fetch: fetchFalso });

        const error = await capturarError(OPERACIONES[metodo](cliente));

        expect(error).toBeInstanceOf(Error);
        expect(error.message.startsWith("[ERROR]")).toBe(true);
        expect(error.message).toContain(String(status));
        expect(error.message).not.toContain(TOKEN);
        expect(error.message).not.toContain("secreto");
      }
    });

    it.each(METODOS)("%s rechaza con un timeout agotado sin el token", async (metodo) => {
      const fetchFalso = vi.fn<FetchLike>(async () => {
        throw new DOMException(`The operation timed out for bot${TOKEN}`, "TimeoutError");
      });
      const cliente = crearClienteTelegram({ token: TOKEN, fetch: fetchFalso });

      const error = await capturarError(OPERACIONES[metodo](cliente));

      expect(error).toBeInstanceOf(Error);
      expect(error.message).not.toContain(TOKEN);
    });

    it.each(METODOS)("%s rechaza sin el token cuando fetch lanza un error que lo contiene", async (metodo) => {
      const fetchFalso = vi.fn<FetchLike>(async () => {
        throw new Error(`connect ECONNRESET https://api.telegram.org/bot${TOKEN}/x`);
      });
      const cliente = crearClienteTelegram({ token: TOKEN, fetch: fetchFalso });

      const error = await capturarError(OPERACIONES[metodo](cliente));

      expect(error.message).not.toContain(TOKEN);
    });
  });
});
