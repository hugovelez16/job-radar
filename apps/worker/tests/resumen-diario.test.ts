import { randomUUID } from "node:crypto";
import { describe, it, expect, vi } from "vitest";
import { enviarResumenDiario } from "../src/resumen-diario.js";
import type { ConfigBot } from "../src/bot/config.js";
import type { ClienteTelegram } from "../src/bot/telegram.js";
import type { OfertaResumen } from "../src/bot/resumen.js";

const INICIO = new Date("2026-12-17T23:00:00Z");

function configBot(token: string, sinOfertas: ConfigBot["sinOfertas"]): ConfigBot {
  return {
    token,
    chatId: "123456789",
    webBaseUrl: "https://web.invalid",
    sinOfertas,
    umbralDestacada: 80,
  };
}

function loggerFalso() {
  return {
    info: vi.fn<(mensaje: string) => void>(),
    warn: vi.fn<(mensaje: string) => void>(),
    error: vi.fn<(mensaje: string) => void>(),
  };
}

function clienteFalso() {
  return { enviarMensaje: vi.fn<ClienteTelegram["enviarMensaje"]>(async () => undefined) };
}

function oferta(id: number): OfertaResumen {
  return {
    id,
    titulo: `Ingeniero ${id}`,
    empresa: "Acme",
    ubicacion: "Madrid",
    sueldo: null,
    puntuacion: null,
    puedeCandidatar: false,
  };
}

describe("enviarResumenDiario", () => {
  it("sin ofertas y con 'ninguno' no envia ningun mensaje", async () => {
    const cliente = clienteFalso();
    const crearCliente = vi.fn<(token: string) => ClienteTelegram>(() => cliente as unknown as ClienteTelegram);

    await enviarResumenDiario(
      {
        configBot: configBot(randomUUID(), "ninguno"),
        listarOfertasNuevasDesde: vi.fn(async () => []),
        crearCliente,
        log: loggerFalso(),
      },
      INICIO,
    );

    expect(cliente.enviarMensaje).not.toHaveBeenCalled();
  });

  it("sin ofertas y con 'mensaje' envia un unico mensaje", async () => {
    const cliente = clienteFalso();

    await enviarResumenDiario(
      {
        configBot: configBot(randomUUID(), "mensaje"),
        listarOfertasNuevasDesde: vi.fn(async () => []),
        crearCliente: () => cliente as unknown as ClienteTelegram,
        log: loggerFalso(),
      },
      INICIO,
    );

    expect(cliente.enviarMensaje).toHaveBeenCalledTimes(1);
    expect(cliente.enviarMensaje.mock.calls[0]?.[0]).toBe("123456789");
  });

  it("consulta las ofertas desde el inicio indicado y envia cabecera mas una por oferta", async () => {
    const cliente = clienteFalso();
    const listar = vi.fn<(desde: Date) => Promise<ReturnType<typeof oferta>[]>>(async () => [oferta(1), oferta(2)]);

    await enviarResumenDiario(
      {
        configBot: configBot(randomUUID(), "ninguno"),
        listarOfertasNuevasDesde: listar,
        crearCliente: () => cliente as unknown as ClienteTelegram,
        log: loggerFalso(),
      },
      INICIO,
    );

    expect(listar).toHaveBeenCalledWith(INICIO);
    expect(cliente.enviarMensaje).toHaveBeenCalledTimes(3);
  });

  it("crea el cliente con el token de la configuracion", async () => {
    const token = randomUUID();
    const crearCliente = vi.fn<(token: string) => ClienteTelegram>(() => clienteFalso() as unknown as ClienteTelegram);

    await enviarResumenDiario(
      {
        configBot: configBot(token, "mensaje"),
        listarOfertasNuevasDesde: vi.fn(async () => []),
        crearCliente,
        log: loggerFalso(),
      },
      INICIO,
    );

    expect(crearCliente).toHaveBeenCalledWith(token);
  });

  it("un error del cliente no lanza y se registra con [ERROR] sin el token", async () => {
    const token = randomUUID();
    const log = loggerFalso();
    const cliente = clienteFalso();
    cliente.enviarMensaje.mockRejectedValue(
      new Error(`fallo al llamar a https://api.telegram.invalid/bot${token}/sendMessage`),
    );

    await expect(
      enviarResumenDiario(
        {
          configBot: configBot(token, "mensaje"),
          listarOfertasNuevasDesde: vi.fn(async () => [oferta(1)]),
          crearCliente: () => cliente as unknown as ClienteTelegram,
          log,
        },
        INICIO,
      ),
    ).resolves.toBeUndefined();

    expect(log.error).toHaveBeenCalledTimes(1);
    const mensaje = log.error.mock.calls[0]?.[0] ?? "";
    expect(mensaje).toContain("[ERROR]");
    expect(mensaje).not.toContain(token);
  });

  it("un error al listar ofertas tampoco lanza y se registra con [ERROR]", async () => {
    const log = loggerFalso();

    await expect(
      enviarResumenDiario(
        {
          configBot: configBot(randomUUID(), "mensaje"),
          listarOfertasNuevasDesde: vi.fn(async () => {
            throw new Error("base de datos no disponible");
          }),
          crearCliente: () => clienteFalso() as unknown as ClienteTelegram,
          log,
        },
        INICIO,
      ),
    ).resolves.toBeUndefined();

    expect(log.error).toHaveBeenCalledTimes(1);
    expect(log.error.mock.calls[0]?.[0]).toContain("[ERROR]");
  });
});
