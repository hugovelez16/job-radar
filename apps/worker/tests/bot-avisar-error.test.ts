import { describe, it, expect, vi } from "vitest";
import { randomUUID } from "node:crypto";
import {
  crearAvisador,
  ventanaAvisosMs,
  VENTANA_AVISOS_POR_DEFECTO_HORAS,
} from "../src/bot/avisar-error.js";
import type { ClienteTelegram } from "../src/bot/telegram.js";

const WEB = "https://web.invalid";
const CHAT_ID = "123456789";
const HORA_MS = 3600_000;
const VENTANA_MS = VENTANA_AVISOS_POR_DEFECTO_HORAS * HORA_MS;

// Reloj controlable: ahora() devuelve el instante actual y avanzar(ms) lo mueve.
function relojControlable(inicio: string) {
  let instante = new Date(inicio).getTime();
  return {
    ahora: () => new Date(instante),
    avanzar(ms: number) {
      instante += ms;
    },
  };
}

function clienteFalso() {
  return { enviarMensaje: vi.fn<ClienteTelegram["enviarMensaje"]>(async () => undefined) };
}

function textoEnviado(cliente: ReturnType<typeof clienteFalso>, indice: number): string {
  return cliente.enviarMensaje.mock.calls[indice][1] as string;
}

describe("crearAvisador", () => {
  it("envia un unico aviso por causa, sin botones, con prefijo [ERROR]", async () => {
    const cliente = clienteFalso();
    const reloj = relojControlable("2026-03-01T08:00:00.000Z");
    const avisador = crearAvisador({
      cliente,
      chatId: CHAT_ID,
      webBaseUrl: WEB,
      secretos: [],
      ventanaMs: VENTANA_MS,
      ahora: reloj.ahora,
    });

    await avisador.fallo("pasada_error", "timeout");

    expect(cliente.enviarMensaje).toHaveBeenCalledTimes(1);
    const [chatId, texto] = cliente.enviarMensaje.mock.calls[0];
    expect(chatId).toBe(CHAT_ID);
    expect(cliente.enviarMensaje.mock.calls[0]).toHaveLength(2);
    expect(texto.startsWith("[ERROR]")).toBe(true);
  });

  it("no reenvia la misma causa dentro de la ventana", async () => {
    const cliente = clienteFalso();
    const reloj = relojControlable("2026-03-01T08:00:00.000Z");
    const avisador = crearAvisador({
      cliente,
      chatId: CHAT_ID,
      webBaseUrl: WEB,
      secretos: [],
      ventanaMs: VENTANA_MS,
      ahora: reloj.ahora,
    });

    await avisador.fallo("claude_fallos");
    reloj.avanzar(HORA_MS);
    await avisador.fallo("claude_fallos");
    reloj.avanzar(VENTANA_MS - 2 * HORA_MS);
    await avisador.fallo("claude_fallos");

    expect(cliente.enviarMensaje).toHaveBeenCalledTimes(1);
  });

  it("reenvia tras la ventana y conserva la fecha 'desde' del primer fallo", async () => {
    const cliente = clienteFalso();
    const reloj = relojControlable("2026-03-01T08:00:00.000Z");
    const avisador = crearAvisador({
      cliente,
      chatId: CHAT_ID,
      webBaseUrl: WEB,
      secretos: [],
      ventanaMs: VENTANA_MS,
      ahora: reloj.ahora,
    });

    await avisador.fallo("tope_diario");
    reloj.avanzar(VENTANA_MS + 1);
    await avisador.fallo("tope_diario");

    expect(cliente.enviarMensaje).toHaveBeenCalledTimes(2);
    const segundo = textoEnviado(cliente, 1);
    expect(segundo.startsWith("[ERROR]")).toBe(true);
    expect(segundo).toContain("2026-03-01T08:00:00.000Z");
    expect(segundo).not.toContain("2026-03-01T14:00:00.001Z");
  });

  it("avisa por separado de causas distintas", async () => {
    const cliente = clienteFalso();
    const reloj = relojControlable("2026-03-01T08:00:00.000Z");
    const avisador = crearAvisador({
      cliente,
      chatId: CHAT_ID,
      webBaseUrl: WEB,
      secretos: [],
      ventanaMs: VENTANA_MS,
      ahora: reloj.ahora,
    });

    await avisador.fallo("migracion");
    await avisador.fallo("bd_inaccesible");

    expect(cliente.enviarMensaje).toHaveBeenCalledTimes(2);
    expect(textoEnviado(cliente, 0)).not.toEqual(textoEnviado(cliente, 1));
  });

  it("recuperada envia un OK que menciona la causa y olvida la causa activa", async () => {
    const cliente = clienteFalso();
    const reloj = relojControlable("2026-03-01T08:00:00.000Z");
    const avisador = crearAvisador({
      cliente,
      chatId: CHAT_ID,
      webBaseUrl: WEB,
      secretos: [],
      ventanaMs: VENTANA_MS,
      ahora: reloj.ahora,
    });

    await avisador.fallo("claude_sin_token");
    await avisador.recuperada("claude_sin_token");

    expect(cliente.enviarMensaje).toHaveBeenCalledTimes(2);
    const ok = textoEnviado(cliente, 1);
    expect(ok.startsWith("OK")).toBe(true);
    expect(ok).toMatch(/claude/i);

    // Tras recuperar, un fallo nuevo avisa de inmediato aunque no haya pasado la ventana.
    reloj.avanzar(HORA_MS);
    await avisador.fallo("claude_sin_token");
    expect(cliente.enviarMensaje).toHaveBeenCalledTimes(3);
    expect(textoEnviado(cliente, 2).startsWith("[ERROR]")).toBe(true);
  });

  it("recuperada sin fallo previo no envia nada", async () => {
    const cliente = clienteFalso();
    const reloj = relojControlable("2026-03-01T08:00:00.000Z");
    const avisador = crearAvisador({
      cliente,
      chatId: CHAT_ID,
      webBaseUrl: WEB,
      secretos: [],
      ventanaMs: VENTANA_MS,
      ahora: reloj.ahora,
    });

    await avisador.recuperada("scheduler");

    expect(cliente.enviarMensaje).not.toHaveBeenCalled();
  });

  it("sanea los secretos del detalle y del texto enviado", async () => {
    const cliente = clienteFalso();
    const reloj = relojControlable("2026-03-01T08:00:00.000Z");
    const token = `token-${randomUUID()}`;
    const contrasena = `clave-${randomUUID()}`;
    const avisador = crearAvisador({
      cliente,
      chatId: CHAT_ID,
      webBaseUrl: WEB,
      secretos: [token, contrasena],
      ventanaMs: VENTANA_MS,
      ahora: reloj.ahora,
    });

    await avisador.fallo("bot", `respuesta con ${token} y tambien ${contrasena}`);

    expect(cliente.enviarMensaje).toHaveBeenCalledTimes(1);
    const texto = textoEnviado(cliente, 0);
    expect(texto).not.toContain(token);
    expect(texto).not.toContain(contrasena);
    expect(texto).toContain("***");
  });

  it("trunca el detalle a 200 caracteres", async () => {
    const cliente = clienteFalso();
    const reloj = relojControlable("2026-03-01T08:00:00.000Z");
    const avisador = crearAvisador({
      cliente,
      chatId: CHAT_ID,
      webBaseUrl: WEB,
      secretos: [],
      ventanaMs: VENTANA_MS,
      ahora: reloj.ahora,
    });

    await avisador.fallo("scheduler", "x".repeat(500));

    const texto = textoEnviado(cliente, 0);
    expect(texto).toContain("x".repeat(200));
    expect(texto).not.toContain("x".repeat(201));
  });

  it("el mensaje incluye el enlace a /ejecuciones", async () => {
    const cliente = clienteFalso();
    const reloj = relojControlable("2026-03-01T08:00:00.000Z");
    const avisador = crearAvisador({
      cliente,
      chatId: CHAT_ID,
      webBaseUrl: WEB,
      secretos: [],
      ventanaMs: VENTANA_MS,
      ahora: reloj.ahora,
    });

    await avisador.fallo("pasada_error");

    expect(textoEnviado(cliente, 0)).toContain(`${WEB}/ejecuciones`);
  });

  it("si Telegram falla no rechaza, registra un error saneado y no reintenta", async () => {
    const token = `token-${randomUUID()}`;
    const contrasena = `clave-${randomUUID()}`;
    const cliente = {
      enviarMensaje: vi.fn<ClienteTelegram["enviarMensaje"]>(async () => {
        throw new Error(`HTTP 500 con ${token} y ${contrasena}`);
      }),
    };
    const log = { error: vi.fn() };
    const reloj = relojControlable("2026-03-01T08:00:00.000Z");
    const avisador = crearAvisador({
      cliente,
      chatId: CHAT_ID,
      webBaseUrl: WEB,
      secretos: [token, contrasena],
      ventanaMs: VENTANA_MS,
      ahora: reloj.ahora,
      log,
    });

    await expect(avisador.fallo("pasada_error", "detalle")).resolves.toBeUndefined();

    expect(log.error).toHaveBeenCalledTimes(1);
    const mensajeLog = log.error.mock.calls[0][0] as string;
    expect(mensajeLog.startsWith("[ERROR]")).toBe(true);
    expect(mensajeLog).toContain("pasada_error");
    expect(mensajeLog).not.toContain(token);
    expect(mensajeLog).not.toContain(contrasena);

    // Sin bucle: no se reintenta el envio, ni siquiera con otro fallo dentro de la ventana.
    expect(cliente.enviarMensaje).toHaveBeenCalledTimes(1);
    await avisador.fallo("pasada_error", "otra vez");
    expect(cliente.enviarMensaje).toHaveBeenCalledTimes(1);
  });
});

describe("ventanaAvisosMs", () => {
  it("convierte las horas configuradas en milisegundos", () => {
    expect(ventanaAvisosMs({ avisos: { errores: { ventana_horas: 2 } } })).toBe(2 * HORA_MS);
  });

  it("usa la ventana por defecto si falta el valor", () => {
    expect(ventanaAvisosMs({})).toBe(VENTANA_AVISOS_POR_DEFECTO_HORAS * HORA_MS);
    expect(ventanaAvisosMs({ avisos: { errores: {} } })).toBe(
      VENTANA_AVISOS_POR_DEFECTO_HORAS * HORA_MS,
    );
    expect(VENTANA_AVISOS_POR_DEFECTO_HORAS * HORA_MS).toBe(6 * HORA_MS);
  });
});
