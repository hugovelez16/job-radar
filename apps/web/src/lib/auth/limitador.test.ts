import { describe, it, expect } from "vitest";
import { crearLimitador } from "./limitador";

const VENTANA_MS = 1_000;

describe("crearLimitador", () => {
  it("permite hasta max intentos dentro de la ventana y bloquea el siguiente", () => {
    const limitador = crearLimitador({ max: 3, ventanaMs: VENTANA_MS });

    expect(limitador.permitir("origen-a", 0)).toBe(true);
    expect(limitador.permitir("origen-a", 0)).toBe(true);
    expect(limitador.permitir("origen-a", 0)).toBe(true);
    expect(limitador.permitir("origen-a", 0)).toBe(false);
  });

  it("cuenta cada llamada a permitir como intento, aunque no se llame a exito", () => {
    const limitador = crearLimitador({ max: 2, ventanaMs: VENTANA_MS });

    limitador.permitir("origen-a", 0);
    limitador.permitir("origen-a", 100);

    expect(limitador.permitir("origen-a", 200)).toBe(false);
  });

  it("sigue bloqueado mientras dura la ventana y se libera al pasarla", () => {
    const limitador = crearLimitador({ max: 2, ventanaMs: VENTANA_MS });

    limitador.permitir("origen-a", 0);
    limitador.permitir("origen-a", 0);

    expect(limitador.permitir("origen-a", VENTANA_MS - 1)).toBe(false);
    expect(limitador.permitir("origen-a", VENTANA_MS + 1)).toBe(true);
  });

  it("las claves son independientes", () => {
    const limitador = crearLimitador({ max: 1, ventanaMs: VENTANA_MS });

    expect(limitador.permitir("origen-a", 0)).toBe(true);
    expect(limitador.permitir("origen-a", 0)).toBe(false);
    expect(limitador.permitir("origen-b", 0)).toBe(true);
  });

  it("exito reinicia el contador de la clave", () => {
    const limitador = crearLimitador({ max: 2, ventanaMs: VENTANA_MS });

    limitador.permitir("origen-a", 0);
    limitador.permitir("origen-a", 0);
    limitador.exito("origen-a");

    expect(limitador.permitir("origen-a", 0)).toBe(true);
  });

  it("exito no reinicia el contador de otras claves", () => {
    const limitador = crearLimitador({ max: 1, ventanaMs: VENTANA_MS });

    limitador.permitir("origen-a", 0);
    limitador.permitir("origen-b", 0);
    limitador.exito("origen-a");

    expect(limitador.permitir("origen-b", 0)).toBe(false);
  });

  it("purga las claves caducadas al permitir una nueva", () => {
    const limitador = crearLimitador({ max: 3, ventanaMs: VENTANA_MS });

    limitador.permitir("origen-a", 0);
    limitador.permitir("origen-b", 0);
    expect(limitador.tamano()).toBe(2);

    limitador.permitir("origen-c", VENTANA_MS + 1);

    expect(limitador.tamano()).toBe(1);
  });

  it("limita el tamano del mapa descartando las claves mas antiguas", () => {
    const limitador = crearLimitador({ max: 1, ventanaMs: VENTANA_MS, maxClaves: 3 });

    for (let i = 0; i < 6; i++) {
      limitador.permitir(`origen-${i}`, i);
    }

    expect(limitador.tamano()).toBe(3);
    // La mas antigua se descarto: vuelve a permitirse; la mas reciente sigue bloqueada.
    expect(limitador.permitir("origen-5", 10)).toBe(false);
    expect(limitador.permitir("origen-0", 10)).toBe(true);
  });

  it("bloqueado y registrar no alteran otras claves", () => {
    const limitador = crearLimitador({ max: 2, ventanaMs: VENTANA_MS });

    limitador.registrar("global", 0);
    expect(limitador.bloqueado("global", 0)).toBe(false);
    limitador.registrar("global", 0);

    expect(limitador.bloqueado("global", 0)).toBe(true);
    expect(limitador.bloqueado("otra", 0)).toBe(false);
  });
});
