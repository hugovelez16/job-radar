import { describe, it, expect, vi } from "vitest";
import {
  datosBotonCandidatura,
  parsearCallbackCandidatura,
  procesarActualizacion,
} from "../src/bot/callbacks.js";
import type { AccionesCandidatura, DepsCallback } from "../src/bot/callbacks.js";
import type { ActualizacionTelegram } from "../src/bot/autorizacion.js";
import type { ClienteTelegram } from "../src/bot/telegram.js";

const CHAT_ID = "123456789";
const CHAT_AJENO = 987654321;
const ID_CALLBACK = "cb-1";
const ID_MENSAJE = 42;

function candidaturasFalsas() {
  return {
    preparar: vi.fn<AccionesCandidatura["preparar"]>(async () => "Preparando"),
    enviar: vi.fn<AccionesCandidatura["enviar"]>(async () => "Enviado"),
    editar: vi.fn<AccionesCandidatura["editar"]>(async () => "Escribe el nuevo cuerpo"),
    descartar: vi.fn<AccionesCandidatura["descartar"]>(async () => "Borrador descartado"),
    recibirTexto: vi.fn<AccionesCandidatura["recibirTexto"]>(async () => "aplicado"),
  };
}

function depsFalsas(overrides: Partial<DepsCallback> = {}) {
  const cliente = {
    enviarMensaje: vi.fn<ClienteTelegram["enviarMensaje"]>(async () => undefined),
    obtenerActualizaciones: vi.fn<ClienteTelegram["obtenerActualizaciones"]>(async () => []),
    responderCallback: vi.fn<ClienteTelegram["responderCallback"]>(async () => undefined),
    quitarBotones: vi.fn<ClienteTelegram["quitarBotones"]>(async () => undefined),
  };
  const actualizarEstado = vi.fn<DepsCallback["actualizarEstado"]>(async () => true);
  const actualizarEmpresa = vi.fn<DepsCallback["actualizarEmpresa"]>(async () => true);
  const candidaturas = candidaturasFalsas();
  const deps: DepsCallback = {
    cliente,
    chatId: CHAT_ID,
    actualizarEstado,
    actualizarEmpresa,
    candidaturas,
    ...overrides,
  };
  return { deps, cliente, actualizarEstado, actualizarEmpresa, candidaturas };
}

function callback(
  datos: string | undefined,
  chatId: number | string = 123456789,
): ActualizacionTelegram {
  const callbackQuery: NonNullable<ActualizacionTelegram["callback_query"]> = {
    id: ID_CALLBACK,
    message: { message_id: ID_MENSAJE, chat: { id: chatId } },
  };
  if (datos !== undefined) {
    callbackQuery.data = datos;
  }
  return { update_id: 100, callback_query: callbackQuery };
}

function mensajeTexto(texto: string | undefined, chatId: number | string = 123456789) {
  const actualizacion: ActualizacionTelegram = {
    update_id: 200,
    message: { chat: { id: chatId }, ...(texto !== undefined ? { text: texto } : {}) },
  };
  return actualizacion;
}

describe("datosBotonCandidatura", () => {
  it.each([
    [7, "preparar", "cand:7:p"],
    [7, "enviar", "cand:7:s"],
    [7, "editar", "cand:7:e"],
    [7, "descartar", "cand:7:d"],
  ] as const)("codifica la oferta %i y la accion %s como %s", (id, accion, esperado) => {
    expect(datosBotonCandidatura(id, accion)).toBe(esperado);
  });

  it.each(["preparar", "enviar", "editar", "descartar"] as const)(
    "el resultado para %s se puede volver a parsear",
    (accion) => {
      expect(parsearCallbackCandidatura(datosBotonCandidatura(12, accion))).toEqual({
        ofertaId: 12,
        accion,
      });
    },
  );

  it("el dato mas largo posible cabe en 64 bytes", () => {
    const datos = datosBotonCandidatura(Number.MAX_SAFE_INTEGER, "preparar");

    expect(Buffer.byteLength(datos, "utf8")).toBeLessThanOrEqual(64);
  });

  it("enviar con version codifica la version tras el codigo s", () => {
    expect(datosBotonCandidatura(7, "enviar", 3)).toBe("cand:7:s:3");
  });

  it("enviar sin version conserva el formato anterior cand:<id>:s", () => {
    expect(datosBotonCandidatura(7, "enviar")).toBe("cand:7:s");
  });

  it("el dato de enviar con la version mas alta posible cabe en 64 bytes", () => {
    const datos = datosBotonCandidatura(Number.MAX_SAFE_INTEGER, "enviar", Number.MAX_SAFE_INTEGER);

    expect(Buffer.byteLength(datos, "utf8")).toBeLessThanOrEqual(64);
    expect(parsearCallbackCandidatura(datos)).toEqual({
      ofertaId: Number.MAX_SAFE_INTEGER,
      accion: "enviar",
      version: Number.MAX_SAFE_INTEGER,
    });
  });
});

describe("parsearCallbackCandidatura", () => {
  it.each([
    "cand:1:p",
    "cand:1:s",
    "cand:1:e",
    "cand:1:d",
    "cand:9007199254740991:s",
    "cand:1:s:1",
    "cand:1:s:42",
    "cand:9007199254740991:s:9007199254740991",
  ])("acepta %s", (datos) => {
    expect(parsearCallbackCandidatura(datos)).not.toBeNull();
  });

  it.each([
    "cand:1:s:0",
    "cand:1:s:01",
    "cand:1:s:",
    "cand:1:s:abc",
    "cand:1:s:-1",
    "cand:1:s:1.5",
    "cand:1:s:1:2",
    "cand:1:s:9007199254740993",
    "cand:1:p:2",
    "cand:1:e:2",
    "cand:1:d:2",
  ])("rechaza el dato con version invalida %s", (datos) => {
    expect(parsearCallbackCandidatura(datos)).toBeNull();
  });

  it("cand:<id>:s sin version no trae propiedad version", () => {
    const resultado = parsearCallbackCandidatura("cand:1:s");

    expect(resultado).toEqual({ ofertaId: 1, accion: "enviar" });
    expect(resultado).not.toHaveProperty("version");
  });

  it("cand:<id>:s:<n> devuelve la version como entero", () => {
    expect(parsearCallbackCandidatura("cand:5:s:3")).toEqual({
      ofertaId: 5,
      accion: "enviar",
      version: 3,
    });
  });

  it.each(["preparar", "enviar", "editar", "descartar"] as const)(
    "el resultado con version para %s se puede volver a parsear",
    (accion) => {
      const datos = accion === "enviar" ? datosBotonCandidatura(12, accion, 4) : datosBotonCandidatura(12, accion);
      const esperado = accion === "enviar" ? { ofertaId: 12, accion, version: 4 } : { ofertaId: 12, accion };

      expect(parsearCallbackCandidatura(datos)).toEqual(esperado);
    },
  );

  it.each([
    undefined,
    "",
    "cand",
    "cand:",
    "cand:1",
    "cand:1:",
    "cand:1:x",
    "cand:1:P",
    "cand:1:ps",
    "cand:0:p",
    "cand:-1:p",
    "cand:01:p",
    "cand:1.5:p",
    "cand:abc:p",
    "cand::p",
    "cand:1:p:extra",
    " cand:1:p",
    "cand:1:p ",
    "cand:1:p\n",
    "est:1:i",
    "emp:1:a",
    "cand:9007199254740993:p",
    `cand:${"9".repeat(80)}:p`,
  ])("rechaza %j", (datos) => {
    expect(parsearCallbackCandidatura(datos)).toBeNull();
  });

  it("rechaza datos de mas de 64 bytes aunque el formato sea correcto", () => {
    const datos = `cand:${"1".repeat(60)}:p`;
    expect(Buffer.byteLength(datos, "utf8")).toBeGreaterThan(64);

    expect(parsearCallbackCandidatura(datos)).toBeNull();
  });
});

describe("procesarActualizacion: familia cand", () => {
  it("preparar llama al gestor con la oferta y el mensaje de origen y responde con su texto", async () => {
    const { deps, cliente, candidaturas } = depsFalsas();

    const resultado = await procesarActualizacion(callback("cand:5:p"), deps);

    expect(candidaturas.preparar).toHaveBeenCalledWith(5, ID_MENSAJE);
    expect(cliente.responderCallback).toHaveBeenCalledWith(ID_CALLBACK, "Preparando");
    expect(resultado).toBe("actualizada");
  });

  it.each([
    ["cand:5:e", "editar", "Escribe el nuevo cuerpo"],
    ["cand:5:d", "descartar", "Borrador descartado"],
  ] as const)("%s llama a %s y responde con su texto", async (datos, metodo, texto) => {
    const { deps, cliente, candidaturas } = depsFalsas();

    const resultado = await procesarActualizacion(callback(datos), deps);

    expect(candidaturas[metodo]).toHaveBeenCalledWith(5);
    expect(cliente.responderCallback).toHaveBeenCalledWith(ID_CALLBACK, texto);
    expect(resultado).toBe("actualizada");
  });

  it("cand:5:s:3 llama a enviar con la oferta y la version 3", async () => {
    const { deps, cliente, candidaturas } = depsFalsas();

    const resultado = await procesarActualizacion(callback("cand:5:s:3"), deps);

    expect(candidaturas.enviar).toHaveBeenCalledWith(5, 3);
    expect(cliente.responderCallback).toHaveBeenCalledWith(ID_CALLBACK, "Enviado");
    expect(resultado).toBe("actualizada");
  });

  it("cand:5:s sin version llama a enviar con version 0, que nunca coincide", async () => {
    const { deps, cliente, candidaturas } = depsFalsas();

    const resultado = await procesarActualizacion(callback("cand:5:s"), deps);

    expect(candidaturas.enviar).toHaveBeenCalledTimes(1);
    expect(candidaturas.enviar).toHaveBeenCalledWith(5, 0);
    expect(cliente.responderCallback).toHaveBeenCalledWith(ID_CALLBACK, "Enviado");
    expect(resultado).toBe("actualizada");
  });

  it("no toca los estados de oferta ni de empresa", async () => {
    const { deps, actualizarEstado, actualizarEmpresa } = depsFalsas();

    await procesarActualizacion(callback("cand:5:s"), deps);

    expect(actualizarEstado).not.toHaveBeenCalled();
    expect(actualizarEmpresa).not.toHaveBeenCalled();
  });

  it.each([
    "cand:5:x",
    "cand:0:s",
    "cand:abc:s",
    `cand:${"1".repeat(60)}:s`,
    "cand:5:s:0",
    "cand:5:s:abc",
    "cand:5:s:9007199254740993",
  ])(
    "datos invalidos %s: responde 'Accion no valida' sin llamar al gestor",
    async (datos) => {
      const { deps, cliente, candidaturas } = depsFalsas();

      const resultado = await procesarActualizacion(callback(datos), deps);

      expect(resultado).toBe("invalida");
      expect(cliente.responderCallback).toHaveBeenCalledWith(ID_CALLBACK, "Accion no valida");
      expect(candidaturas.preparar).not.toHaveBeenCalled();
      expect(candidaturas.enviar).not.toHaveBeenCalled();
      expect(candidaturas.editar).not.toHaveBeenCalled();
      expect(candidaturas.descartar).not.toHaveBeenCalled();
    },
  );

  it.each(["cand:5:p", "cand:5:s", "cand:5:e", "cand:5:d"])(
    "%s desde un chat no autorizado se ignora sin ningun efecto",
    async (datos) => {
      const { deps, cliente, candidaturas, actualizarEstado } = depsFalsas();

      const resultado = await procesarActualizacion(callback(datos, CHAT_AJENO), deps);

      expect(resultado).toBe("ignorada");
      expect(cliente.responderCallback).not.toHaveBeenCalled();
      expect(cliente.quitarBotones).not.toHaveBeenCalled();
      expect(cliente.enviarMensaje).not.toHaveBeenCalled();
      expect(candidaturas.preparar).not.toHaveBeenCalled();
      expect(candidaturas.enviar).not.toHaveBeenCalled();
      expect(candidaturas.editar).not.toHaveBeenCalled();
      expect(candidaturas.descartar).not.toHaveBeenCalled();
      expect(actualizarEstado).not.toHaveBeenCalled();
    },
  );

  it("sin gestor de candidaturas (funcion desactivada) responde sin actuar", async () => {
    const { deps, cliente } = depsFalsas({ candidaturas: undefined });

    const resultado = await procesarActualizacion(callback("cand:5:s"), deps);

    expect(resultado).toBe("invalida");
    expect(cliente.responderCallback).toHaveBeenCalledTimes(1);
  });

  it("un error del gestor se propaga al llamador", async () => {
    const { deps, candidaturas } = depsFalsas();
    candidaturas.enviar.mockRejectedValueOnce(new Error("fallo de BD"));

    await expect(procesarActualizacion(callback("cand:5:s"), deps)).rejects.toThrow("fallo de BD");
  });

  it("las familias est: y emp: siguen funcionando", async () => {
    const { deps, actualizarEstado, actualizarEmpresa, candidaturas } = depsFalsas();

    await procesarActualizacion(callback("est:3:i"), deps);
    await procesarActualizacion(callback("emp:4:a"), deps);

    expect(actualizarEstado).toHaveBeenCalledWith(3, "interesa");
    expect(actualizarEmpresa).toHaveBeenCalledWith(4, "aprobada");
    expect(candidaturas.enviar).not.toHaveBeenCalled();
  });
});

describe("procesarActualizacion: mensajes de texto", () => {
  it("un texto del chat autorizado llega a recibirTexto", async () => {
    const { deps, candidaturas } = depsFalsas();

    const resultado = await procesarActualizacion(mensajeTexto("Nuevo cuerpo"), deps);

    expect(candidaturas.recibirTexto).toHaveBeenCalledTimes(1);
    expect(candidaturas.recibirTexto).toHaveBeenCalledWith("Nuevo cuerpo");
    expect(resultado).toBe("texto");
  });

  it("un texto de otro chat se ignora sin llamar a recibirTexto", async () => {
    const { deps, candidaturas, cliente } = depsFalsas();

    const resultado = await procesarActualizacion(mensajeTexto("Nuevo cuerpo", CHAT_AJENO), deps);

    expect(resultado).toBe("ignorada");
    expect(candidaturas.recibirTexto).not.toHaveBeenCalled();
    expect(cliente.enviarMensaje).not.toHaveBeenCalled();
  });

  it("un mensaje sin texto (foto, sticker) se ignora", async () => {
    const { deps, candidaturas } = depsFalsas();

    const resultado = await procesarActualizacion(mensajeTexto(undefined), deps);

    expect(resultado).toBe("ignorada");
    expect(candidaturas.recibirTexto).not.toHaveBeenCalled();
  });

  it("sin gestor de candidaturas el texto se ignora", async () => {
    const { deps } = depsFalsas({ candidaturas: undefined });

    await expect(procesarActualizacion(mensajeTexto("Hola"), deps)).resolves.toBe("ignorada");
  });

  it("un edited_message no se trata como texto nuevo", async () => {
    const { deps, candidaturas } = depsFalsas();

    const resultado = await procesarActualizacion(
      { update_id: 300, edited_message: { chat: { id: 123456789 } } },
      deps,
    );

    expect(resultado).toBe("ignorada");
    expect(candidaturas.recibirTexto).not.toHaveBeenCalled();
  });
});
