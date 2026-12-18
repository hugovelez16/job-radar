import { describe, it, expect } from "vitest";
import { esChatAutorizado } from "../src/bot/autorizacion.js";
import type { ActualizacionTelegram } from "../src/bot/autorizacion.js";

const CHAT_ID = "123456789";

describe("esChatAutorizado", () => {
  it("acepta un mensaje cuyo chat coincide con chatId", () => {
    const actualizacion: ActualizacionTelegram = {
      update_id: 1,
      message: { chat: { id: 123456789 } },
    };

    expect(esChatAutorizado(actualizacion, CHAT_ID)).toBe(true);
  });

  it("acepta un chat con id numerico negativo (grupo) que coincide con chatId", () => {
    const actualizacion: ActualizacionTelegram = {
      update_id: 2,
      message: { chat: { id: -1001234567890 } },
    };

    expect(esChatAutorizado(actualizacion, "-1001234567890")).toBe(true);
  });

  it("acepta un chat con id en forma de cadena que coincide con chatId", () => {
    const actualizacion: ActualizacionTelegram = {
      update_id: 3,
      message: { chat: { id: CHAT_ID } },
    };

    expect(esChatAutorizado(actualizacion, CHAT_ID)).toBe(true);
  });

  it("rechaza un mensaje de otro chat", () => {
    const actualizacion: ActualizacionTelegram = {
      update_id: 4,
      message: { chat: { id: 987654321 } },
    };

    expect(esChatAutorizado(actualizacion, CHAT_ID)).toBe(false);
  });

  it("rechaza un chat cuyo id solo empieza por chatId (no es coincidencia exacta)", () => {
    const actualizacion: ActualizacionTelegram = {
      update_id: 5,
      message: { chat: { id: 1234567891 } },
    };

    expect(esChatAutorizado(actualizacion, "123456789")).toBe(false);
  });

  it("acepta edited_message del chat autorizado", () => {
    const actualizacion: ActualizacionTelegram = {
      update_id: 6,
      edited_message: { chat: { id: 123456789 } },
    };

    expect(esChatAutorizado(actualizacion, CHAT_ID)).toBe(true);
  });

  it("acepta channel_post del chat autorizado", () => {
    const actualizacion: ActualizacionTelegram = {
      update_id: 7,
      channel_post: { chat: { id: 123456789 } },
    };

    expect(esChatAutorizado(actualizacion, CHAT_ID)).toBe(true);
  });

  it("acepta callback_query cuyo mensaje es del chat autorizado", () => {
    const actualizacion: ActualizacionTelegram = {
      update_id: 8,
      callback_query: {
        id: "cb-8",
        data: "est:1:i",
        message: { message_id: 50, chat: { id: 123456789 } },
      },
    };

    expect(esChatAutorizado(actualizacion, CHAT_ID)).toBe(true);
  });

  it("acepta callback_query cuyo chat tiene el id en forma de cadena", () => {
    const actualizacion: ActualizacionTelegram = {
      update_id: 12,
      callback_query: {
        id: "cb-12",
        data: "est:1:a",
        message: { message_id: 51, chat: { id: CHAT_ID } },
      },
    };

    expect(esChatAutorizado(actualizacion, CHAT_ID)).toBe(true);
  });

  it("rechaza callback_query de otro chat", () => {
    const actualizacion: ActualizacionTelegram = {
      update_id: 9,
      callback_query: {
        id: "cb-9",
        data: "est:1:i",
        message: { message_id: 52, chat: { id: 987654321 } },
      },
    };

    expect(esChatAutorizado(actualizacion, CHAT_ID)).toBe(false);
  });

  it("rechaza una actualizacion sin chat asociado", () => {
    const actualizacion: ActualizacionTelegram = { update_id: 10 };

    expect(esChatAutorizado(actualizacion, CHAT_ID)).toBe(false);
  });

  it("rechaza callback_query sin message", () => {
    const actualizacion: ActualizacionTelegram = {
      update_id: 11,
      callback_query: { id: "cb-11" },
    };

    expect(esChatAutorizado(actualizacion, CHAT_ID)).toBe(false);
  });
});
