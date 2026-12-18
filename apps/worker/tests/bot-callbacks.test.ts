import { describe, it, expect, vi } from "vitest";
import {
  datosBoton,
  datosBotonEmpresa,
  parsearCallback,
  parsearCallbackEmpresa,
  procesarActualizacion,
} from "../src/bot/callbacks.js";
import type { DepsCallback } from "../src/bot/callbacks.js";
import type { ActualizacionTelegram } from "../src/bot/autorizacion.js";
import type { ClienteTelegram } from "../src/bot/telegram.js";

const CHAT_ID = "123456789";
const CHAT_AJENO = 987654321;
const ID_CALLBACK = "cb-1";
const ID_MENSAJE = 42;

function clienteFalso() {
  return {
    enviarMensaje: vi.fn<ClienteTelegram["enviarMensaje"]>(async () => undefined),
    obtenerActualizaciones: vi.fn<ClienteTelegram["obtenerActualizaciones"]>(async () => []),
    responderCallback: vi.fn<ClienteTelegram["responderCallback"]>(async () => undefined),
    quitarBotones: vi.fn<ClienteTelegram["quitarBotones"]>(async () => undefined),
  };
}

function depsFalsas(overrides: Partial<DepsCallback> = {}) {
  const cliente = clienteFalso();
  const actualizarEstado = vi.fn<DepsCallback["actualizarEstado"]>(async () => true);
  const actualizarEmpresa = vi.fn<DepsCallback["actualizarEmpresa"]>(async () => true);
  const deps: DepsCallback = {
    cliente,
    chatId: CHAT_ID,
    actualizarEstado,
    actualizarEmpresa,
    ...overrides,
  };
  return { deps, cliente, actualizarEstado, actualizarEmpresa };
}

// Actualizacion de tipo callback_query con los datos indicados. Si `datos` es
// undefined, la actualizacion llega sin campo data.
function actualizacionCallback(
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

describe("datosBoton", () => {
  it.each([
    [7, "interesa", "est:7:i"],
    [7, "aplicada", "est:7:a"],
    [7, "descartada", "est:7:d"],
  ] as const)("codifica la oferta %i y el estado %s como %s", (id, estado, esperado) => {
    expect(datosBoton(id, estado)).toBe(esperado);
  });

  it.each(["interesa", "aplicada", "descartada"] as const)(
    "el resultado para %s se puede volver a parsear",
    (estado) => {
      expect(parsearCallback(datosBoton(12, estado))).toEqual({ ofertaId: 12, estado });
    },
  );
});

describe("parsearCallback", () => {
  it.each([
    ["est:1:i", 1, "interesa"],
    ["est:42:a", 42, "aplicada"],
    ["est:7:d", 7, "descartada"],
  ] as const)("interpreta %s como oferta %i y estado %s", (datos, ofertaId, estado) => {
    expect(parsearCallback(datos)).toEqual({ ofertaId, estado });
  });

  it("devuelve null cuando no hay datos", () => {
    expect(parsearCallback(undefined)).toBeNull();
  });

  it.each([
    ["cadena vacia", ""],
    ["solo prefijo", "est:"],
    ["sin accion", "est:1"],
    ["accion vacia", "est:1:"],
    ["accion desconocida", "est:1:x"],
    ["accion en mayusculas", "est:1:I"],
    ["campo de mas", "est:1:i:extra"],
    ["prefijo desconocido", "xyz:1:i"],
    ["id cero", "est:0:i"],
    ["id negativo", "est:-3:a"],
    ["id decimal", "est:1.5:i"],
    ["id no numerico", "est:abc:d"],
    ["id con sufijo", "est:01x:i"],
    ["id con espacio", "est: 1:i"],
  ])("devuelve null para el formato invalido: %s", (_nombre, datos) => {
    expect(parsearCallback(datos)).toBeNull();
  });

  it("devuelve null cuando los datos superan 64 bytes", () => {
    const datos = `est:${"9".repeat(100)}:i`;

    expect(datos.length).toBeGreaterThan(64);
    expect(parsearCallback(datos)).toBeNull();
  });

  it("devuelve null para un texto largo sin formato valido", () => {
    expect(parsearCallback("x".repeat(5000))).toBeNull();
  });

  it("devuelve null para datos de empresa (prefijo emp), que los gestiona parsearCallbackEmpresa", () => {
    expect(parsearCallback("emp:5:a")).toBeNull();
    expect(parsearCallback("emp:5:d")).toBeNull();
  });
});

describe("datosBotonEmpresa", () => {
  it.each([
    [5, "aprobar", "emp:5:a"],
    [5, "descartar", "emp:5:d"],
  ] as const)("codifica la empresa %i con la accion %s como %s", (id, accion, esperado) => {
    expect(datosBotonEmpresa(id, accion)).toBe(esperado);
  });

  it.each(["aprobar", "descartar"] as const)(
    "el resultado para %s se puede volver a parsear",
    (accion) => {
      expect(parsearCallbackEmpresa(datosBotonEmpresa(31, accion))).toEqual({
        empresaId: 31,
        accion,
      });
    },
  );
});

describe("parsearCallbackEmpresa", () => {
  it.each([
    ["emp:1:a", 1, "aprobar"],
    ["emp:42:d", 42, "descartar"],
  ] as const)("interpreta %s como empresa %i con accion %s", (datos, empresaId, accion) => {
    expect(parsearCallbackEmpresa(datos)).toEqual({ empresaId, accion });
  });

  it("devuelve null cuando no hay datos", () => {
    expect(parsearCallbackEmpresa(undefined)).toBeNull();
  });

  it.each([
    ["cadena vacia", ""],
    ["solo prefijo", "emp:"],
    ["sin accion", "emp:1"],
    ["accion vacia", "emp:1:"],
    ["accion desconocida", "emp:1:x"],
    ["accion de oferta (i)", "emp:1:i"],
    ["accion en mayusculas", "emp:1:A"],
    ["campo de mas", "emp:1:a:extra"],
    ["prefijo desconocido", "xyz:1:a"],
    ["id cero", "emp:0:a"],
    ["id negativo", "emp:-3:d"],
    ["id decimal", "emp:1.5:a"],
    ["id no numerico", "emp:abc:a"],
    ["id con ceros a la izquierda", "emp:01:a"],
    ["id con sufijo", "emp:01x:a"],
    ["id con espacio", "emp: 1:a"],
    ["id mayor que entero seguro", "emp:9007199254740993:a"],
  ])("devuelve null para el formato invalido: %s", (_nombre, datos) => {
    expect(parsearCallbackEmpresa(datos)).toBeNull();
  });

  it("devuelve null cuando los datos superan 64 bytes", () => {
    const datos = `emp:${"9".repeat(100)}:a`;

    expect(datos.length).toBeGreaterThan(64);
    expect(parsearCallbackEmpresa(datos)).toBeNull();
  });

  it("devuelve null para datos de oferta (prefijo est)", () => {
    expect(parsearCallbackEmpresa("est:5:a")).toBeNull();
    expect(parsearCallbackEmpresa("est:5:d")).toBeNull();
  });
});

describe("procesarActualizacion", () => {
  describe("guarda de chat y forma de la actualizacion", () => {
    it("ignora una callback_query de un chat no autorizado sin tocar cliente ni BD", async () => {
      const { deps, cliente, actualizarEstado } = depsFalsas();

      const resultado = await procesarActualizacion(
        actualizacionCallback("est:1:i", CHAT_AJENO),
        deps,
      );

      expect(resultado).toBe("ignorada");
      expect(actualizarEstado).not.toHaveBeenCalled();
      expect(cliente.responderCallback).not.toHaveBeenCalled();
      expect(cliente.quitarBotones).not.toHaveBeenCalled();
      expect(cliente.enviarMensaje).not.toHaveBeenCalled();
    });

    it("ignora una callback_query de otro chat aunque los datos sean invalidos", async () => {
      const { deps, cliente, actualizarEstado } = depsFalsas();

      const resultado = await procesarActualizacion(
        actualizacionCallback("basura", CHAT_AJENO),
        deps,
      );

      expect(resultado).toBe("ignorada");
      expect(actualizarEstado).not.toHaveBeenCalled();
      expect(cliente.responderCallback).not.toHaveBeenCalled();
    });

    it("ignora una actualizacion de mensaje sin callback_query", async () => {
      const { deps, cliente, actualizarEstado } = depsFalsas();
      const actualizacion: ActualizacionTelegram = {
        update_id: 101,
        message: { chat: { id: 123456789 } },
      };

      const resultado = await procesarActualizacion(actualizacion, deps);

      expect(resultado).toBe("ignorada");
      expect(actualizarEstado).not.toHaveBeenCalled();
      expect(cliente.responderCallback).not.toHaveBeenCalled();
      expect(cliente.quitarBotones).not.toHaveBeenCalled();
    });

    it("ignora una callback_query sin message (sin chat asociado)", async () => {
      const { deps, cliente, actualizarEstado } = depsFalsas();
      const actualizacion: ActualizacionTelegram = {
        update_id: 102,
        callback_query: { id: ID_CALLBACK, data: "est:1:i" },
      };

      const resultado = await procesarActualizacion(actualizacion, deps);

      expect(resultado).toBe("ignorada");
      expect(actualizarEstado).not.toHaveBeenCalled();
      expect(cliente.responderCallback).not.toHaveBeenCalled();
    });

    it("autoriza un chat cuyo id numerico coincide con el chatId configurado en texto", async () => {
      const { deps, actualizarEstado } = depsFalsas();

      const resultado = await procesarActualizacion(actualizacionCallback("est:5:i", 123456789), deps);

      expect(resultado).toBe("actualizada");
      expect(actualizarEstado).toHaveBeenCalledWith(5, "interesa");
    });
  });

  describe("datos manipulados o no validos", () => {
    it.each([
      ["sin campo data", undefined],
      ["cadena vacia", ""],
      ["id cero", "est:0:i"],
      ["id negativo", "est:-3:a"],
      ["id no numerico", "est:abc:d"],
      ["id decimal", "est:1.5:i"],
      ["accion desconocida", "est:1:x"],
      ["prefijo desconocido", "xyz:1:i"],
      ["sin accion", "est:1"],
      ["campo de mas", "est:1:i:extra"],
      ["id muy largo", `est:${"9".repeat(100)}:i`],
      ["texto largo", "x".repeat(5000)],
    ])("responde 'Accion no valida' y no toca la BD con datos invalidos: %s", async (_nombre, datos) => {
      const { deps, cliente, actualizarEstado } = depsFalsas();

      const resultado = await procesarActualizacion(actualizacionCallback(datos), deps);

      expect(resultado).toBe("invalida");
      expect(cliente.responderCallback).toHaveBeenCalledTimes(1);
      expect(cliente.responderCallback).toHaveBeenCalledWith(ID_CALLBACK, "Accion no valida");
      expect(actualizarEstado).not.toHaveBeenCalled();
      expect(cliente.quitarBotones).not.toHaveBeenCalled();
    });
  });

  describe("oferta inexistente", () => {
    it("responde 'Oferta no encontrada' y no quita los botones", async () => {
      const actualizarEstado = vi.fn<DepsCallback["actualizarEstado"]>(async () => false);
      const { deps, cliente } = depsFalsas({ actualizarEstado });

      const resultado = await procesarActualizacion(actualizacionCallback("est:999:i"), deps);

      expect(resultado).toBe("inexistente");
      expect(actualizarEstado).toHaveBeenCalledWith(999, "interesa");
      expect(cliente.responderCallback).toHaveBeenCalledWith(ID_CALLBACK, "Oferta no encontrada");
      expect(cliente.quitarBotones).not.toHaveBeenCalled();
    });
  });

  describe("actualizacion correcta", () => {
    it("actualiza el estado con el id y el estado del callback", async () => {
      const { deps, actualizarEstado } = depsFalsas();

      await procesarActualizacion(actualizacionCallback("est:7:a"), deps);

      expect(actualizarEstado).toHaveBeenCalledTimes(1);
      expect(actualizarEstado).toHaveBeenCalledWith(7, "aplicada");
    });

    it.each([
      ["est:3:i", "Estado: Interesa"],
      ["est:3:a", "Estado: Aplicada"],
      ["est:3:d", "Estado: Descartada"],
    ])("responde al callback con el texto de estado para %s", async (datos, textoEsperado) => {
      const { deps, cliente } = depsFalsas();

      const resultado = await procesarActualizacion(actualizacionCallback(datos), deps);

      expect(resultado).toBe("actualizada");
      expect(cliente.responderCallback).toHaveBeenCalledWith(ID_CALLBACK, textoEsperado);
    });

    it("quita los botones del mensaje en el chat del mensaje, tras responder al callback", async () => {
      const { deps, cliente } = depsFalsas();

      await procesarActualizacion(actualizacionCallback("est:3:d"), deps);

      expect(cliente.quitarBotones).toHaveBeenCalledTimes(1);
      expect(cliente.quitarBotones).toHaveBeenCalledWith(CHAT_ID, ID_MENSAJE);
      const ordenRespuesta = cliente.responderCallback.mock.invocationCallOrder[0];
      const ordenQuitar = cliente.quitarBotones.mock.invocationCallOrder[0];
      expect(ordenRespuesta).toBeLessThan(ordenQuitar);
    });

    it("no envia mensajes nuevos al chat", async () => {
      const { deps, cliente } = depsFalsas();

      await procesarActualizacion(actualizacionCallback("est:3:i"), deps);

      expect(cliente.enviarMensaje).not.toHaveBeenCalled();
    });
  });

  describe("callbacks de empresa (emp:)", () => {
    it("aprobar llama a actualizarEmpresa con estado aprobada y no toca las ofertas", async () => {
      const { deps, actualizarEstado, actualizarEmpresa } = depsFalsas();

      const resultado = await procesarActualizacion(actualizacionCallback("emp:5:a"), deps);

      expect(resultado).toBe("actualizada");
      expect(actualizarEmpresa).toHaveBeenCalledTimes(1);
      expect(actualizarEmpresa).toHaveBeenCalledWith(5, "aprobada");
      expect(actualizarEstado).not.toHaveBeenCalled();
    });

    it("descartar llama a actualizarEmpresa con estado descartada", async () => {
      const { deps, actualizarEmpresa } = depsFalsas();

      const resultado = await procesarActualizacion(actualizacionCallback("emp:12:d"), deps);

      expect(resultado).toBe("actualizada");
      expect(actualizarEmpresa).toHaveBeenCalledWith(12, "descartada");
    });

    it("tras actualizar responde 'Empresa aprobada' y quita los botones del mensaje", async () => {
      const { deps, cliente } = depsFalsas();

      await procesarActualizacion(actualizacionCallback("emp:5:a"), deps);

      expect(cliente.responderCallback).toHaveBeenCalledTimes(1);
      expect(cliente.responderCallback).toHaveBeenCalledWith(ID_CALLBACK, "Empresa aprobada");
      expect(cliente.quitarBotones).toHaveBeenCalledTimes(1);
      expect(cliente.quitarBotones).toHaveBeenCalledWith(CHAT_ID, ID_MENSAJE);
      const ordenRespuesta = cliente.responderCallback.mock.invocationCallOrder[0];
      const ordenQuitar = cliente.quitarBotones.mock.invocationCallOrder[0];
      expect(ordenRespuesta).toBeLessThan(ordenQuitar);
    });

    it("tras descartar responde 'Empresa descartada'", async () => {
      const { deps, cliente } = depsFalsas();

      await procesarActualizacion(actualizacionCallback("emp:5:d"), deps);

      expect(cliente.responderCallback).toHaveBeenCalledWith(ID_CALLBACK, "Empresa descartada");
    });

    it("empresa inexistente o ya decidida: responde 'Empresa no disponible' sin quitar botones", async () => {
      const actualizarEmpresa = vi.fn<DepsCallback["actualizarEmpresa"]>(async () => false);
      const { deps, cliente } = depsFalsas({ actualizarEmpresa });

      const resultado = await procesarActualizacion(actualizacionCallback("emp:999:a"), deps);

      expect(resultado).toBe("inexistente");
      expect(actualizarEmpresa).toHaveBeenCalledWith(999, "aprobada");
      expect(cliente.responderCallback).toHaveBeenCalledWith(ID_CALLBACK, "Empresa no disponible");
      expect(cliente.quitarBotones).not.toHaveBeenCalled();
    });

    it.each([
      ["id cero", "emp:0:a"],
      ["accion desconocida", "emp:1:x"],
      ["id no numerico", "emp:abc:a"],
      ["accion de oferta", "emp:1:i"],
      ["id muy largo", `emp:${"9".repeat(100)}:a`],
    ])("datos de empresa invalidos (%s): responde 'Accion no valida' y no llama a actualizarEmpresa", async (_nombre, datos) => {
      const { deps, cliente, actualizarEmpresa, actualizarEstado } = depsFalsas();

      const resultado = await procesarActualizacion(actualizacionCallback(datos), deps);

      expect(resultado).toBe("invalida");
      expect(cliente.responderCallback).toHaveBeenCalledTimes(1);
      expect(cliente.responderCallback).toHaveBeenCalledWith(ID_CALLBACK, "Accion no valida");
      expect(actualizarEmpresa).not.toHaveBeenCalled();
      expect(actualizarEstado).not.toHaveBeenCalled();
      expect(cliente.quitarBotones).not.toHaveBeenCalled();
    });

    it("chat ajeno con callback emp: se ignora sin llamar a actualizarEmpresa ni responder", async () => {
      const { deps, cliente, actualizarEmpresa } = depsFalsas();

      const resultado = await procesarActualizacion(
        actualizacionCallback("emp:5:a", CHAT_AJENO),
        deps,
      );

      expect(resultado).toBe("ignorada");
      expect(actualizarEmpresa).not.toHaveBeenCalled();
      expect(cliente.responderCallback).not.toHaveBeenCalled();
      expect(cliente.quitarBotones).not.toHaveBeenCalled();
    });

    it("un callback est: nunca llega a actualizarEmpresa", async () => {
      const { deps, actualizarEstado, actualizarEmpresa } = depsFalsas();

      await procesarActualizacion(actualizacionCallback("est:5:a"), deps);

      expect(actualizarEstado).toHaveBeenCalledWith(5, "aplicada");
      expect(actualizarEmpresa).not.toHaveBeenCalled();
    });

    it("un callback emp: nunca llega a actualizarEstado", async () => {
      const { deps, actualizarEstado, actualizarEmpresa } = depsFalsas();

      await procesarActualizacion(actualizacionCallback("emp:5:d"), deps);

      expect(actualizarEmpresa).toHaveBeenCalledWith(5, "descartada");
      expect(actualizarEstado).not.toHaveBeenCalled();
    });

    it("propaga el error de actualizarEmpresa y no responde ni quita botones", async () => {
      const error = new Error("[ERROR] fallo de base de datos");
      const actualizarEmpresa = vi.fn<DepsCallback["actualizarEmpresa"]>(async () => {
        throw error;
      });
      const { deps, cliente } = depsFalsas({ actualizarEmpresa });

      await expect(procesarActualizacion(actualizacionCallback("emp:5:a"), deps)).rejects.toBe(
        error,
      );

      expect(cliente.responderCallback).not.toHaveBeenCalled();
      expect(cliente.quitarBotones).not.toHaveBeenCalled();
    });
  });
});
