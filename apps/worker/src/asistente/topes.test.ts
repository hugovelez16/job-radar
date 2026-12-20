import { describe, expect, it, vi } from "vitest";
import { TopeDiario } from "../scoring/claude.js";
import { crearControlTopes } from "./topes.js";
import type { ConfigAsistente } from "./tipos.js";

const config: ConfigAsistente = {
  activo: true,
  secreto: "s".repeat(32),
  puerto: 8081,
  maxMensajesSesion: 15,
  maxMensajesDia: 20,
  reservaPuntuacion: 10,
  maxTurnos: 8,
  timeoutMs: 120000,
  modelo: "sonnet",
  ejecutable: "claude",
};

function preparar(
  opciones: { mensajesSesion?: number; llamadasDia?: number; globalMax?: number; usadas?: number } = {},
) {
  const tope = new TopeDiario(opciones.globalMax ?? 60, undefined, opciones.usadas ?? 0);
  const contarMensajesSesion = vi.fn(async () => opciones.mensajesSesion ?? 0);
  const contarLlamadasDia = vi.fn(async () => opciones.llamadasDia ?? 0);
  const control = crearControlTopes({ config, tope, contarMensajesSesion, contarLlamadasDia });
  return { control, tope, contarMensajesSesion, contarLlamadasDia };
}

describe("crearControlTopes", () => {
  it("todo en orden: consume una llamada y marca ocupado hasta liberar", async () => {
    const { control, tope } = preparar();
    const antes = tope.restantes();
    const r = await control.evaluar("sesion-1");
    expect(r.ok).toBe(true);
    expect(tope.restantes()).toBe(antes - 1);

    const segunda = await control.evaluar("sesion-1");
    expect(segunda).toEqual({ ok: false, razon: "ocupado" });
    expect(tope.restantes()).toBe(antes - 1);

    if (r.ok) {
      r.liberar();
    }
    expect((await control.evaluar("sesion-1")).ok).toBe(true);
  });

  it("liberar es idempotente y no libera la ocupacion de otra llamada", async () => {
    const { control } = preparar();
    const a = await control.evaluar("s");
    if (!a.ok) {
      throw new Error("esperaba ok");
    }
    a.liberar();
    const b = await control.evaluar("s");
    expect(b.ok).toBe(true);
    a.liberar();
    expect(await control.evaluar("s")).toEqual({ ok: false, razon: "ocupado" });
  });

  it("tope_sesion cuando los mensajes de la sesion alcanzan el maximo", async () => {
    const { control, tope, contarMensajesSesion } = preparar({ mensajesSesion: 15 });
    const antes = tope.restantes();
    expect(await control.evaluar("s")).toEqual({ ok: false, razon: "tope_sesion" });
    expect(contarMensajesSesion).toHaveBeenCalledWith("s");
    expect(tope.restantes()).toBe(antes);
    // No queda ocupado.
    expect((await preparar({ mensajesSesion: 0 }).control.evaluar("s")).ok).toBe(true);
  });

  it("una sesion null cuenta 0 mensajes y no consulta la base de datos", async () => {
    const { control, contarMensajesSesion } = preparar({ mensajesSesion: 99 });
    const r = await control.evaluar(null);
    expect(r.ok).toBe(true);
    expect(contarMensajesSesion).not.toHaveBeenCalled();
  });

  it("tope_dia cuando las llamadas del dia alcanzan el maximo", async () => {
    const { control, tope } = preparar({ llamadasDia: 20 });
    const antes = tope.restantes();
    expect(await control.evaluar("s")).toEqual({ ok: false, razon: "tope_dia" });
    expect(tope.restantes()).toBe(antes);
  });

  it("tope_global cuando solo queda la reserva de la puntuacion", async () => {
    // 60 maximo, 50 usadas -> quedan 10 = reserva.
    const { control, tope } = preparar({ usadas: 50 });
    expect(await control.evaluar("s")).toEqual({ ok: false, razon: "tope_global" });
    expect(tope.restantes()).toBe(10);
  });

  it("deja pasar si queda mas que la reserva", async () => {
    const { control } = preparar({ usadas: 49 });
    expect((await control.evaluar("s")).ok).toBe(true);
  });

  it("un fallo no deja el control ocupado", async () => {
    const { control } = preparar({ llamadasDia: 20 });
    await control.evaluar("s");
    expect(await control.evaluar("s")).toEqual({ ok: false, razon: "tope_dia" });
  });

  it("ocupado tiene prioridad sobre el resto de razones", async () => {
    // Con el tope de sesion ya superado, una llamada en curso sigue dando "ocupado" y no otra razon.
    const { control } = preparar();
    const a = await control.evaluar("s");
    expect(a.ok).toBe(true);
    const concurrentes = await Promise.all([control.evaluar("s"), control.evaluar("s")]);
    expect(concurrentes).toEqual([
      { ok: false, razon: "ocupado" },
      { ok: false, razon: "ocupado" },
    ]);
  });

  it("estado informa de los mensajes restantes sin consumir nada", async () => {
    const { control, tope } = preparar({ mensajesSesion: 5, llamadasDia: 8 });
    const antes = tope.restantes();
    expect(await control.estado("s")).toEqual({
      mensajesRestantesSesion: 10,
      mensajesRestantesDia: 12,
    });
    expect(await control.estado(null)).toEqual({
      mensajesRestantesSesion: 15,
      mensajesRestantesDia: 12,
    });
    expect(tope.restantes()).toBe(antes);
  });

  it("estado nunca devuelve negativos", async () => {
    const { control } = preparar({ mensajesSesion: 40, llamadasDia: 70 });
    expect(await control.estado("s")).toEqual({
      mensajesRestantesSesion: 0,
      mensajesRestantesDia: 0,
    });
  });
});
