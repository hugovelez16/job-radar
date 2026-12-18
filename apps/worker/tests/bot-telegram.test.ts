import { randomUUID } from "node:crypto";
import { describe, it, expect, vi } from "vitest";
import { crearClienteTelegram } from "../src/bot/telegram.js";
import type { FetchLike, RespuestaHttp } from "../src/bot/telegram.js";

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
});
