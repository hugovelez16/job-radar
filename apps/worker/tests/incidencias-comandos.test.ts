import { describe, expect, it, vi } from "vitest";
import {
  AJUSTE_INCIDENCIAS_ACTIVO,
  ESTADOS_INCIDENCIA,
  type EstadoIncidencia,
  type Incidencia,
  type IncidenciaEvento,
  type ResumenConsumo,
} from "@job-radar/db";
import type { ClienteTelegram } from "../src/bot/telegram.js";
import { crearComandosIncidencias, interpretarComando } from "../src/incidencias/comandos.js";
import { AHORA, incidencia } from "./helpers/incidencias.js";

const CHAT_ID = "123456789";

function consumo(): ResumenConsumo {
  const cero = { llamadas: 0, tokensEntrada: 0, tokensSalida: 0 };
  const cribado = { llamadas: 7, tokensEntrada: 321, tokensSalida: 123 };
  return {
    ...cribado,
    tokensTotales: 444,
    porFinalidad: {
      extraccion: cero,
      cribado,
      asistente: cero,
      limpieza: cero,
      redaccion: cero,
    },
  };
}

function montar(
  opciones: { activo?: boolean; fila?: Incidencia | null; cerrado?: boolean } = {},
) {
  const enviarMensaje = vi.fn<ClienteTelegram["enviarMensaje"]>(async () => 1);
  const deps = {
    cliente: {
      enviarMensaje,
      obtenerActualizaciones: async () => [],
      responderCallback: async () => undefined,
      quitarBotones: async () => undefined,
    },
    chatId: CHAT_ID,
    secretos: [],
    obtenerIncidencia: vi.fn<(id: number) => Promise<Incidencia | null>>(
      async () => opciones.fila ?? null,
    ),
    listarEventos: vi.fn<(id: number) => Promise<IncidenciaEvento[]>>(async () => []),
    guardarAjuste: vi.fn<(clave: string, valor: string) => Promise<void>>(async () => undefined),
    leerActivo: vi.fn(async () => opciones.activo ?? true),
    contarPorEstado: vi.fn(async () => ({ nuevo: 3, escalada: 2 })),
    resumirConsumoDesde: vi.fn<(desde: Date) => Promise<ResumenConsumo>>(async () => consumo()),
    cerrarIncidencia: vi.fn<
      (incidencia: { id: number; estado: EstadoIncidencia }) => Promise<boolean>
    >(async () => opciones.cerrado ?? true),
    ahora: () => AHORA,
  };
  const comandos = crearComandosIncidencias(deps);
  const respuesta = (): string => {
    expect(enviarMensaje).toHaveBeenCalledTimes(1);
    expect(enviarMensaje.mock.calls[0][0]).toBe(CHAT_ID);
    return enviarMensaje.mock.calls[0][1];
  };
  return { comandos, deps, enviarMensaje, respuesta };
}

describe("interpretarComando", () => {
  it.each([
    "/incidencias",
    "/incidencias on",
    "/incidencias@job_radar_bot estado",
    "/incidencia 5",
    "/incidencia",
  ])("reconoce %s", (texto) => {
    expect(interpretarComando(texto)).not.toBeNull();
  });

  it.each(["hola", "/incidenciasx", "/incidenciaon", " /incidencias", "ver /incidencias", "/start"])(
    "devuelve null para %s",
    (texto) => {
      expect(interpretarComando(texto)).toBeNull();
    },
  );
});

describe("comandos de incidencias", () => {
  it("un texto que no es comando devuelve false sin responder", async () => {
    const { comandos, enviarMensaje } = montar();

    await expect(comandos.atender("hola")).resolves.toBe(false);
    expect(enviarMensaje).not.toHaveBeenCalled();
  });

  it.each([
    ["on", "1"],
    ["off", "0"],
  ])("/incidencias %s guarda el ajuste como %s y confirma", async (argumento, valor) => {
    const { comandos, deps, respuesta } = montar();

    await expect(comandos.atender(`/incidencias ${argumento}`)).resolves.toBe(true);

    expect(deps.guardarAjuste).toHaveBeenCalledTimes(1);
    expect(deps.guardarAjuste.mock.calls[0].slice(0, 2)).toEqual([AJUSTE_INCIDENCIAS_ACTIVO, valor]);
    expect(respuesta()).not.toBe("");
  });

  it.each([
    [true, /activo/i],
    [false, /apagado/i],
  ])("/incidencias estado con activo=%s muestra estado, recuento y consumo", async (activo, texto) => {
    const { comandos, deps, respuesta } = montar({ activo });

    await comandos.atender("/incidencias estado");

    const salida = respuesta();
    expect(salida).toMatch(texto);
    expect(salida).toMatch(/nuevo\D*3/);
    expect(salida).toMatch(/escalada\D*2/);
    expect(salida).toContain("7");
    expect(salida).toMatch(/444|321[\s\S]*123/);
    expect(salida).toMatch(/coste/i);
    expect(salida).toMatch(/no se registra/i);
    const [desde] = deps.resumirConsumoDesde.mock.calls[0];
    // Inicio del mes en curso, en la zona que sea.
    expect(desde.getTime()).toBeGreaterThanOrEqual(Date.parse("2026-11-30T12:00:00Z"));
    expect(desde.getTime()).toBeLessThanOrEqual(Date.parse("2026-12-01T12:00:00Z"));
    expect(deps.guardarAjuste).not.toHaveBeenCalled();
  });

  it.each(["/incidencias", "/incidencias borrar-todo-xyz"])(
    "%s responde con la ayuda sin repetir la entrada",
    async (texto) => {
      const { comandos, deps, respuesta } = montar();

      await expect(comandos.atender(texto)).resolves.toBe(true);

      const salida = respuesta();
      expect(salida).toContain("/incidencias");
      expect(salida).toContain("/incidencia");
      expect(salida).not.toContain("borrar-todo-xyz");
      expect(deps.guardarAjuste).not.toHaveBeenCalled();
    },
  );

  it.each(["1.5", "-1", "abc", "0", "1e3", "01", "2147483648", "9".repeat(40), "1 2", ""])(
    "/incidencia '%s' responde Id no valido sin consultar la base",
    async (argumento) => {
      const { comandos, deps, respuesta } = montar();

      await expect(comandos.atender(`/incidencia ${argumento}`.trim())).resolves.toBe(true);

      expect(respuesta()).toBe("Id no valido.");
      expect(deps.obtenerIncidencia).not.toHaveBeenCalled();
    },
  );

  it("admite el mayor id de 32 bits y avisa si no existe", async () => {
    const { comandos, deps, respuesta } = montar();

    await comandos.atender("/incidencia 2147483647");

    expect(deps.obtenerIncidencia).toHaveBeenCalledWith(2147483647);
    expect(respuesta()).toBe("Incidencia no encontrada.");
  });

  it("/incidencia <id> existente envia el detalle", async () => {
    const { comandos, deps, respuesta } = montar({
      fila: incidencia({ id: 5, causaProbable: "causa visible" }),
    });

    await comandos.atender("/incidencia@job_radar_bot 5");

    expect(deps.obtenerIncidencia).toHaveBeenCalledWith(5);
    expect(deps.listarEventos).toHaveBeenCalledWith(5);
    expect(respuesta()).toContain("causa visible");
  });
});

describe("/incidencia <id> resuelta", () => {
  const AYUDA_RESUELTA = "/incidencia <id> resuelta: cierra una incidencia en explicado o escalada";

  it.each(["explicado", "escalada"] as const)(
    "una incidencia en %s se cierra y responde la confirmacion",
    async (estado) => {
      const { comandos, deps, respuesta } = montar({
        fila: incidencia({ id: 5, estado }),
      });

      await expect(comandos.atender("/incidencia 5 resuelta")).resolves.toBe(true);

      expect(deps.obtenerIncidencia).toHaveBeenCalledWith(5);
      expect(deps.cerrarIncidencia).toHaveBeenCalledTimes(1);
      expect(deps.cerrarIncidencia).toHaveBeenCalledWith({ id: 5, estado });
      expect(respuesta()).toBe("Incidencia 5 resuelta.");
    },
  );

  it.each(
    ESTADOS_INCIDENCIA.filter((estado) => estado !== "explicado" && estado !== "escalada"),
  )("una incidencia en %s no se cierra y lo indica", async (estado) => {
    const { comandos, deps, respuesta } = montar({
      fila: incidencia({ id: 5, estado }),
    });

    await comandos.atender("/incidencia 5 resuelta");

    expect(deps.cerrarIncidencia).not.toHaveBeenCalled();
    expect(respuesta()).toBe(
      `La incidencia 5 esta en ${estado}: solo se puede cerrar desde explicado o escalada.`,
    );
  });

  it("inexistente responde Incidencia no encontrada sin cerrar", async () => {
    const { comandos, deps, respuesta } = montar({ fila: null });

    await comandos.atender("/incidencia 5 resuelta");

    expect(respuesta()).toBe("Incidencia no encontrada.");
    expect(deps.cerrarIncidencia).not.toHaveBeenCalled();
  });

  it("si cerrarIncidencia devuelve false avisa del cambio de estado y pide consultar el detalle", async () => {
    const { comandos, deps, respuesta } = montar({
      fila: incidencia({ id: 5, estado: "explicado" }),
      cerrado: false,
    });

    await comandos.atender("/incidencia 5 resuelta");

    expect(deps.cerrarIncidencia).toHaveBeenCalledTimes(1);
    expect(respuesta()).toBe("La incidencia 5 cambio de estado. Consulta /incidencia 5.");
  });

  it.each(["1.5", "-1", "abc", "0", "01", "2147483648", "1 2"])(
    "con id '%s' responde Id no valido sin consultar ni cerrar nada",
    async (argumento) => {
      const { comandos, deps, respuesta } = montar({
        fila: incidencia({ id: 5, estado: "explicado" }),
      });

      await expect(comandos.atender(`/incidencia ${argumento} resuelta`)).resolves.toBe(true);

      expect(respuesta()).toBe("Id no valido.");
      expect(deps.obtenerIncidencia).not.toHaveBeenCalled();
      expect(deps.cerrarIncidencia).not.toHaveBeenCalled();
    },
  );

  it.each([
    "/incidencia 3 ignorada",
    "/incidencia 3 resuelta ya",
    "/incidencia 3 resuelta resuelta",
    "/incidencia 3 cerrar",
  ])("%s responde la ayuda y no cambia nada", async (texto) => {
    const { comandos, deps, enviarMensaje } = montar({
      fila: incidencia({ id: 3, estado: "explicado" }),
    });

    await expect(comandos.atender(texto)).resolves.toBe(true);

    expect(enviarMensaje).toHaveBeenCalledTimes(1);
    expect(enviarMensaje.mock.calls[0][1]).toContain(AYUDA_RESUELTA);
    expect(deps.cerrarIncidencia).not.toHaveBeenCalled();
    expect(deps.guardarAjuste).not.toHaveBeenCalled();
  });

  it("la ayuda de /incidencias incluye la linea de cierre", async () => {
    const { comandos, respuesta } = montar();

    await comandos.atender("/incidencias");

    expect(respuesta()).toContain(AYUDA_RESUELTA);
  });

  it("/incidencia <id> sin segundo argumento sigue mostrando el detalle y no cierra", async () => {
    const { comandos, deps, respuesta } = montar({
      fila: incidencia({ id: 5, estado: "explicado", causaProbable: "causa visible" }),
    });

    await comandos.atender("/incidencia 5");

    expect(respuesta()).toContain("causa visible");
    expect(deps.cerrarIncidencia).not.toHaveBeenCalled();
  });
});
