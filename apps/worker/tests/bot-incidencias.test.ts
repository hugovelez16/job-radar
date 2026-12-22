// Comandos de incidencias en el bot: remitente autorizado, entidades del mensaje y
// enrutado previo a las candidaturas.
import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { esRemitenteAutorizado, type ActualizacionTelegram } from "../src/bot/autorizacion.js";
import { procesarActualizacion, type DepsCallback } from "../src/bot/callbacks.js";
import { iniciarEscucha } from "../src/bot/escuchar.js";
import { crearClienteTelegram, type ClienteTelegram, type FetchLike } from "../src/bot/telegram.js";

const CHAT_ID = "123456789";
const PROPIO = 123456789;
const AJENO = 987654321;

function mensaje(texto: string, chat: number = PROPIO, from?: number): ActualizacionTelegram {
  return {
    update_id: 1,
    message: { chat: { id: chat }, text: texto, ...(from !== undefined && { from: { id: from } }) },
  };
}

function clienteFalso(): ClienteTelegram {
  return {
    enviarMensaje: vi.fn(async () => undefined),
    obtenerActualizaciones: vi.fn(async () => []),
    responderCallback: vi.fn(async () => undefined),
    quitarBotones: vi.fn(async () => undefined),
  };
}

function montar(conCandidaturas = true) {
  const atender = vi.fn<(texto: string) => Promise<boolean>>(async () => true);
  const recibirTexto = vi.fn(async () => "aplicado" as const);
  const deps: DepsCallback = {
    cliente: clienteFalso(),
    chatId: CHAT_ID,
    actualizarEstado: vi.fn(async () => true),
    actualizarEmpresa: vi.fn(async () => true),
    incidencias: { atender },
    ...(conCandidaturas && {
      candidaturas: {
        preparar: vi.fn(async () => ""),
        enviar: vi.fn(async () => ""),
        editar: vi.fn(async () => ""),
        descartar: vi.fn(async () => ""),
        recibirTexto,
      },
    }),
  };
  return { deps, atender, recibirTexto };
}

describe("esRemitenteAutorizado", () => {
  it("exige que chat y from coincidan con chatId", () => {
    expect(esRemitenteAutorizado(mensaje("x", PROPIO, PROPIO), CHAT_ID)).toBe(true);
    expect(esRemitenteAutorizado(mensaje("x", PROPIO, AJENO), CHAT_ID)).toBe(false);
    expect(esRemitenteAutorizado(mensaje("x", AJENO, PROPIO), CHAT_ID)).toBe(false);
    expect(esRemitenteAutorizado(mensaje("x", PROPIO), CHAT_ID)).toBe(false);
    expect(esRemitenteAutorizado({ update_id: 1 }, CHAT_ID)).toBe(false);
  });
});

describe("procesarActualizacion con comandos de incidencias", () => {
  it.each(["/incidencias on", "/incidencia 4", "/incidencias@job_radar_bot estado"])(
    "%s del propietario va a atender y no a recibirTexto",
    async (texto) => {
      const { deps, atender, recibirTexto } = montar();

      await expect(procesarActualizacion(mensaje(texto, PROPIO, PROPIO), deps)).resolves.toBe(
        "texto",
      );

      expect(atender).toHaveBeenCalledWith(texto);
      expect(recibirTexto).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["chat ajeno", AJENO, PROPIO],
    ["from ajeno", PROPIO, AJENO],
    ["sin from", PROPIO, undefined],
  ])("con %s se ignora sin llamar a atender ni a recibirTexto", async (_caso, chat, from) => {
    const { deps, atender, recibirTexto } = montar();

    await expect(
      procesarActualizacion(mensaje("/incidencias off", chat, from), deps),
    ).resolves.toBe("ignorada");

    expect(atender).not.toHaveBeenCalled();
    expect(recibirTexto).not.toHaveBeenCalled();
  });

  it.each([
    ["chat ajeno", AJENO, PROPIO],
    ["from ajeno", PROPIO, AJENO],
    ["sin from", PROPIO, undefined],
  ])(
    "/incidencia 1 resuelta con %s se ignora sin cerrar nada ni responder",
    async (_caso, chat, from) => {
      const { deps, atender, recibirTexto } = montar();

      await expect(
        procesarActualizacion(mensaje("/incidencia 1 resuelta", chat, from), deps),
      ).resolves.toBe("ignorada");

      expect(atender).not.toHaveBeenCalled();
      expect(recibirTexto).not.toHaveBeenCalled();
    },
  );

  it("funciona con las candidaturas desactivadas", async () => {
    const { deps, atender } = montar(false);

    await procesarActualizacion(mensaje("/incidencias", PROPIO, PROPIO), deps);

    expect(atender).toHaveBeenCalledWith("/incidencias");
  });

  it("un texto corriente sigue yendo a recibirTexto", async () => {
    const { deps, atender, recibirTexto } = montar();

    await procesarActualizacion(mensaje("Cuerpo nuevo", PROPIO, PROPIO), deps);

    expect(recibirTexto).toHaveBeenCalledWith("Cuerpo nuevo");
    expect(atender).not.toHaveBeenCalled();
  });

  it("un edited_message con un comando se ignora", async () => {
    const { deps, atender } = montar();
    const actualizacion = {
      update_id: 1,
      edited_message: { chat: { id: PROPIO }, from: { id: PROPIO }, text: "/incidencias on" },
    } as ActualizacionTelegram;

    await expect(procesarActualizacion(actualizacion, deps)).resolves.toBe("ignorada");
    expect(atender).not.toHaveBeenCalled();
  });
});

describe("iniciarEscucha con incidencias", () => {
  it("pasa el gestor de incidencias al procesado", async () => {
    const atender = vi.fn<(texto: string) => Promise<boolean>>(async () => true);
    const cliente = clienteFalso();
    let llamadas = 0;
    cliente.obtenerActualizaciones = vi.fn(async () => {
      llamadas += 1;
      if (llamadas === 1) {
        return [mensaje("/incidencias estado", PROPIO, PROPIO)];
      }
      void escucha.detener();
      return [];
    });
    const escucha = iniciarEscucha({
      cliente,
      chatId: CHAT_ID,
      actualizarEstado: vi.fn(async () => true),
      actualizarEmpresa: vi.fn(async () => true),
      incidencias: { atender },
      onError: vi.fn(),
      esperar: vi.fn(async () => undefined),
    });
    await vi.waitFor(() => expect(llamadas).toBeGreaterThan(1));
    await escucha.detener();

    expect(atender).toHaveBeenCalledWith("/incidencias estado");
  });
});

describe("enviarMensaje con entidades", () => {
  async function cuerpoEnviado(
    ...args: Parameters<ClienteTelegram["enviarMensaje"]>
  ): Promise<Record<string, unknown>> {
    const fetchFalso = vi.fn<FetchLike>(async () => ({
      ok: true,
      status: 200,
      text: async () => '{"ok":true}',
    }));
    const cliente = crearClienteTelegram({ token: `t${randomUUID()}`, fetch: fetchFalso });
    await cliente.enviarMensaje(...args);
    return JSON.parse(fetchFalso.mock.calls[0][1].body) as Record<string, unknown>;
  }

  it("envia entities y nunca parse_mode", async () => {
    const entidades = [{ type: "code" as const, offset: 0, length: 4 }];

    const cuerpo = await cuerpoEnviado(CHAT_ID, "Hola", undefined, entidades);

    expect(cuerpo.entities).toEqual(entidades);
    expect(cuerpo).not.toHaveProperty("parse_mode");
    expect(cuerpo).not.toHaveProperty("reply_markup");
  });

  it("sin entidades no incluye entities", async () => {
    const cuerpo = await cuerpoEnviado(CHAT_ID, "Hola");

    expect(cuerpo).not.toHaveProperty("entities");
    expect(cuerpo).not.toHaveProperty("parse_mode");
  });
});
