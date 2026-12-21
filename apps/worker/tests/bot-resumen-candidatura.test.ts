import { describe, it, expect, vi } from "vitest";
import { enviarResumen } from "../src/bot/enviar-resumen.js";
import type { ClienteTelegram } from "../src/bot/telegram.js";
import type { OfertaResumen } from "../src/bot/resumen.js";

const WEB = "https://web.invalid";
const CHAT_ID = "123456789";
const UMBRAL = 80;

function oferta(id: number, puedeCandidatar: boolean): OfertaResumen {
  return {
    id,
    titulo: `Ingeniero ${id}`,
    empresa: "Acme",
    ubicacion: "Madrid",
    sueldo: null,
    puntuacion: null,
    puedeCandidatar,
  };
}

async function enviar(ofertas: OfertaResumen[]) {
  const cliente = { enviarMensaje: vi.fn<ClienteTelegram["enviarMensaje"]>(async () => undefined) };
  await enviarResumen({
    cliente,
    chatId: CHAT_ID,
    webBaseUrl: WEB,
    ofertas,
    sinOfertas: "mensaje",
    umbral: UMBRAL,
  });
  // Mensajes de oferta: todos menos la cabecera.
  return cliente.enviarMensaje.mock.calls.slice(1);
}

describe("enviarResumen: boton Preparar candidatura", () => {
  it("anade el boton con datos cand:<id>:p si puedeCandidatar es true", async () => {
    const [mensaje] = await enviar([oferta(4, true)]);

    expect(mensaje[2]).toEqual(
      expect.arrayContaining([{ texto: "Preparar candidatura", datos: "cand:4:p" }]),
    );
  });

  it("no anade el boton si puedeCandidatar es false", async () => {
    const [mensaje] = await enviar([oferta(4, false)]);

    expect(mensaje[2]).toBeDefined();
    expect(mensaje[2]?.some((boton) => boton.datos.startsWith("cand:"))).toBe(false);
  });

  it("mantiene los tres botones de estado con y sin candidatura", async () => {
    const mensajes = await enviar([oferta(1, true), oferta(2, false)]);

    for (const [, , botones] of mensajes) {
      const datos = (botones ?? []).map((boton) => boton.datos);
      expect(datos).toEqual(expect.arrayContaining([expect.stringMatching(/^est:\d+:i$/)]));
      expect(datos).toEqual(expect.arrayContaining([expect.stringMatching(/^est:\d+:a$/)]));
      expect(datos).toEqual(expect.arrayContaining([expect.stringMatching(/^est:\d+:d$/)]));
    }
  });

  it("solo la oferta con correo lleva el boton cuando el lote es mixto", async () => {
    const mensajes = await enviar([oferta(1, true), oferta(2, false)]);

    const conBoton = mensajes.filter(([, , botones]) =>
      (botones ?? []).some((boton) => boton.datos.startsWith("cand:")),
    );
    expect(conBoton).toHaveLength(1);
    expect(conBoton[0][1]).toContain("/ofertas/1");
  });
});
