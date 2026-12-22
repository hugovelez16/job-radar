import { describe, expect, it, vi } from "vitest";
import {
  AJUSTE_INCIDENCIAS_ACTIVO,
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

function montar(opciones: { activo?: boolean; fila?: Incidencia | null } = {}) {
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
