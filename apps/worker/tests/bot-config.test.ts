import { randomUUID } from "node:crypto";
import { describe, it, expect } from "vitest";
import { leerConfigBot } from "../src/bot/config.js";

const TOKEN = `t${randomUUID()}:fake`;
const CHAT_ID = "123456789";
const WEB = "https://web.invalid";

function entornoValido(overrides: Record<string, string | undefined> = {}) {
  return {
    TELEGRAM_BOT_TOKEN: TOKEN,
    TELEGRAM_CHAT_ID: CHAT_ID,
    WEB_BASE_URL: WEB,
    ...overrides,
  };
}

function capturarMensaje(operacion: () => unknown): string {
  try {
    operacion();
  } catch (error) {
    if (error instanceof Error) {
      return error.message;
    }
    throw new Error("[ERROR] el error lanzado no es una instancia de Error", { cause: error });
  }
  throw new Error("[ERROR] la operacion debia lanzar un error y no lo hizo");
}

describe("leerConfigBot", () => {
  it("devuelve null cuando el token y el chat estan ausentes (bot desactivado)", () => {
    expect(leerConfigBot({})).toBeNull();
  });

  it("devuelve null cuando el token y el chat estan vacios", () => {
    expect(
      leerConfigBot({ TELEGRAM_BOT_TOKEN: "", TELEGRAM_CHAT_ID: "", WEB_BASE_URL: WEB }),
    ).toBeNull();
  });

  it("devuelve la configuracion completa con sinOfertas por defecto 'mensaje'", () => {
    const config = leerConfigBot(entornoValido());

    expect(config).toEqual({
      token: TOKEN,
      chatId: CHAT_ID,
      webBaseUrl: WEB,
      sinOfertas: "mensaje",
    });
  });

  it("acepta RESUMEN_SIN_OFERTAS=ninguno", () => {
    const config = leerConfigBot(entornoValido({ RESUMEN_SIN_OFERTAS: "ninguno" }));

    expect(config?.sinOfertas).toBe("ninguno");
  });

  it("acepta RESUMEN_SIN_OFERTAS=mensaje", () => {
    const config = leerConfigBot(entornoValido({ RESUMEN_SIN_OFERTAS: "mensaje" }));

    expect(config?.sinOfertas).toBe("mensaje");
  });

  it("quita la barra final de WEB_BASE_URL", () => {
    const config = leerConfigBot(entornoValido({ WEB_BASE_URL: `${WEB}/` }));

    expect(config?.webBaseUrl).toBe(WEB);
  });

  it("lanza un error [ERROR] cuando solo el token esta definido, sin exponer el token", () => {
    const mensaje = capturarMensaje(() =>
      leerConfigBot(entornoValido({ TELEGRAM_CHAT_ID: "" })),
    );

    expect(mensaje.startsWith("[ERROR]")).toBe(true);
    expect(mensaje).not.toContain(TOKEN);
  });

  it("lanza un error [ERROR] cuando solo el chat esta definido", () => {
    const mensaje = capturarMensaje(() =>
      leerConfigBot(entornoValido({ TELEGRAM_BOT_TOKEN: "" })),
    );

    expect(mensaje.startsWith("[ERROR]")).toBe(true);
  });

  it("lanza un error [ERROR] cuando falta WEB_BASE_URL con el bot activo", () => {
    const mensaje = capturarMensaje(() =>
      leerConfigBot(entornoValido({ WEB_BASE_URL: undefined })),
    );

    expect(mensaje.startsWith("[ERROR]")).toBe(true);
    expect(mensaje).not.toContain(TOKEN);
  });

  it("lanza un error [ERROR] cuando RESUMEN_SIN_OFERTAS tiene un valor no valido, sin exponer el token", () => {
    const mensaje = capturarMensaje(() =>
      leerConfigBot(entornoValido({ RESUMEN_SIN_OFERTAS: "siempre" })),
    );

    expect(mensaje.startsWith("[ERROR]")).toBe(true);
    expect(mensaje).not.toContain(TOKEN);
  });
});
