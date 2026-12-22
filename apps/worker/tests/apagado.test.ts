import { afterEach, describe, expect, it, vi } from "vitest";
import { crearApagado } from "../src/apagado.js";

// Pasada que no termina nunca: simula un conector o una espera colgada.
function pasadaColgada(): Promise<void> {
  return new Promise<void>(() => undefined);
}

describe("crearApagado", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("la senal empieza sin abortar", () => {
    const apagado = crearApagado({ esperaMs: 50 });

    expect(apagado.senal.aborted).toBe(false);
  });

  it("interrumpir aborta la senal", async () => {
    const apagado = crearApagado({ esperaMs: 50 });

    await apagado.interrumpir(async () => undefined);

    expect(apagado.senal.aborted).toBe(true);
  });

  it("rastrear devuelve el resultado de la pasada", async () => {
    const apagado = crearApagado({ esperaMs: 50 });

    await expect(apagado.rastrear(Promise.resolve(7))).resolves.toBe(7);
  });

  it("rastrear propaga el rechazo de la pasada al que la espera", async () => {
    const apagado = crearApagado({ esperaMs: 50 });

    await expect(apagado.rastrear(Promise.reject(new Error("pasada rota")))).rejects.toThrow(
      "pasada rota",
    );
  });

  it("sin pasadas en curso no llama a cerrarPendientes", async () => {
    const apagado = crearApagado({ esperaMs: 50 });
    const cerrar = vi.fn(async () => undefined);

    await apagado.interrumpir(cerrar);

    expect(cerrar).not.toHaveBeenCalled();
  });

  it("la senal se aborta antes de esperar, para que las pasadas puedan cancelar", async () => {
    const apagado = crearApagado({ esperaMs: 1000 });
    apagado.rastrear(
      new Promise<void>((resolver) => {
        apagado.senal.addEventListener("abort", () => resolver());
      }),
    );
    const cerrar = vi.fn(async () => undefined);

    await apagado.interrumpir(cerrar);

    expect(cerrar).not.toHaveBeenCalled();
  });

  it("espera a las pasadas que terminan a tiempo y no llama a cerrarPendientes", async () => {
    const apagado = crearApagado({ esperaMs: 1000 });
    const termina = apagado.rastrear(
      new Promise<void>((resolver) => {
        apagado.senal.addEventListener("abort", () => setTimeout(resolver, 10));
      }),
    );
    const cerrar = vi.fn(async () => undefined);

    await apagado.interrumpir(cerrar);
    await termina;

    expect(cerrar).not.toHaveBeenCalled();
  });

  it("si una pasada no termina en esperaMs llama a cerrarPendientes una vez", async () => {
    const apagado = crearApagado({ esperaMs: 30 });
    apagado.rastrear(pasadaColgada());
    const cerrar = vi.fn(async () => undefined);

    await apagado.interrumpir(cerrar);

    expect(cerrar).toHaveBeenCalledTimes(1);
  });

  it("por defecto espera 5000 ms antes de llamar a cerrarPendientes", async () => {
    vi.useFakeTimers();
    const apagado = crearApagado();
    apagado.rastrear(pasadaColgada());
    const cerrar = vi.fn(async () => undefined);

    const interrumpido = apagado.interrumpir(cerrar);
    await vi.advanceTimersByTimeAsync(4999);
    expect(cerrar).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    await interrumpido;
    expect(cerrar).toHaveBeenCalledTimes(1);
  });

  it("una pasada que ya rechazo cuenta como terminada y no llama a cerrarPendientes", async () => {
    const apagado = crearApagado({ esperaMs: 1000 });
    apagado.rastrear(Promise.reject(new Error("pasada rota"))).catch(() => undefined);
    const cerrar = vi.fn(async () => undefined);

    await apagado.interrumpir(cerrar);

    expect(cerrar).not.toHaveBeenCalled();
  });

  it("nunca rechaza: si cerrarPendientes falla, interrumpir resuelve", async () => {
    const apagado = crearApagado({ esperaMs: 20 });
    apagado.rastrear(pasadaColgada());

    await expect(
      apagado.interrumpir(async () => {
        throw new Error("base de datos no disponible");
      }),
    ).resolves.toBeUndefined();
  });
});
