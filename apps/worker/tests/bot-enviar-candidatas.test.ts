import { describe, it, expect, vi } from "vitest";
import { enviarCandidatas, formatearCandidata } from "../src/bot/enviar-candidatas.js";
import type { CandidataMensaje } from "../src/bot/enviar-candidatas.js";
import type { ClienteTelegram } from "../src/bot/telegram.js";

const CHAT_ID = "123456789";

function candidata(id: number, overrides: Partial<CandidataMensaje> = {}): CandidataMensaje {
  return {
    id,
    nombre: `Empresa ${id}`,
    urlEmpleo: `https://boards.greenhouse.io/empresa${id}`,
    ats: "greenhouse",
    ...overrides,
  };
}

function clienteFalso() {
  return { enviarMensaje: vi.fn<ClienteTelegram["enviarMensaje"]>(async () => undefined) };
}

// Botones esperados para una empresa: formato de callback_data "emp:<id>:<a|d>".
function botonesDe(id: number) {
  return [
    { texto: "Aprobar", datos: `emp:${id}:a` },
    { texto: "Descartar", datos: `emp:${id}:d` },
  ];
}

describe("formatearCandidata", () => {
  it("incluye el nombre, la URL de empleo y el ATS", () => {
    const texto = formatearCandidata(
      candidata(3, {
        nombre: "Nimbus Ejemplo",
        urlEmpleo: "https://boards.greenhouse.io/nimbus",
        ats: "greenhouse",
      }),
    );

    expect(texto).toContain("Nimbus Ejemplo");
    expect(texto).toContain("https://boards.greenhouse.io/nimbus");
    expect(texto).toContain("greenhouse");
  });

  it("indica 'sin URL' cuando la URL de empleo es null", () => {
    const texto = formatearCandidata(candidata(3, { urlEmpleo: null }));

    expect(texto).toContain("sin URL");
    expect(texto).not.toContain("null");
  });

  it("indica 'ATS no detectado' cuando el ATS es null", () => {
    const texto = formatearCandidata(candidata(3, { ats: null }));

    expect(texto).toContain("ATS no detectado");
    expect(texto).not.toContain("null");
  });

  it("indica tanto 'sin URL' como 'ATS no detectado' si faltan ambos campos", () => {
    const texto = formatearCandidata(candidata(3, { urlEmpleo: null, ats: null }));

    expect(texto).toContain("sin URL");
    expect(texto).toContain("ATS no detectado");
  });

  it("no incluye la URL de empleo de otra candidata", () => {
    const texto = formatearCandidata(candidata(3));

    expect(texto).not.toContain("empresa4");
  });
});

describe("enviarCandidatas", () => {
  it("envia un mensaje por candidata, en el orden recibido, con el chatId recibido", async () => {
    const cliente = clienteFalso();
    const candidatas = [candidata(4), candidata(9)];

    const resultado = await enviarCandidatas({ cliente, chatId: CHAT_ID, candidatas });

    expect(cliente.enviarMensaje).toHaveBeenCalledTimes(2);
    expect(cliente.enviarMensaje.mock.calls[0][0]).toBe(CHAT_ID);
    expect(cliente.enviarMensaje.mock.calls[1][0]).toBe(CHAT_ID);
    expect(cliente.enviarMensaje.mock.calls[0][1]).toBe(formatearCandidata(candidatas[0]!));
    expect(cliente.enviarMensaje.mock.calls[1][1]).toBe(formatearCandidata(candidatas[1]!));
    expect(resultado).toEqual({ mensajes: 2 });
  });

  it("cada mensaje lleva los botones Aprobar y Descartar con su callback_data", async () => {
    const cliente = clienteFalso();

    await enviarCandidatas({
      cliente,
      chatId: CHAT_ID,
      candidatas: [candidata(4), candidata(9)],
    });

    expect(cliente.enviarMensaje.mock.calls[0][2]).toEqual(botonesDe(4));
    expect(cliente.enviarMensaje.mock.calls[1][2]).toEqual(botonesDe(9));
  });

  it("el texto de cada mensaje contiene los datos de la candidata correspondiente", async () => {
    const cliente = clienteFalso();

    await enviarCandidatas({
      cliente,
      chatId: CHAT_ID,
      candidatas: [
        candidata(1, { nombre: "Alfa SA", urlEmpleo: null, ats: null }),
        candidata(2, { nombre: "Beta SL", urlEmpleo: "https://jobs.lever.co/beta", ats: "lever" }),
      ],
    });

    const primero = cliente.enviarMensaje.mock.calls[0][1];
    const segundo = cliente.enviarMensaje.mock.calls[1][1];
    expect(primero).toContain("Alfa SA");
    expect(primero).toContain("sin URL");
    expect(primero).toContain("ATS no detectado");
    expect(segundo).toContain("Beta SL");
    expect(segundo).toContain("https://jobs.lever.co/beta");
    expect(segundo).toContain("lever");
  });

  it("con lista vacia no envia nada y devuelve 0 mensajes", async () => {
    const cliente = clienteFalso();

    const resultado = await enviarCandidatas({ cliente, chatId: CHAT_ID, candidatas: [] });

    expect(cliente.enviarMensaje).not.toHaveBeenCalled();
    expect(resultado).toEqual({ mensajes: 0 });
  });

  it("devuelve como mensajes el total enviado, uno por candidata", async () => {
    const cliente = clienteFalso();
    const candidatas = Array.from({ length: 15 }, (_, i) => candidata(i + 1));

    const resultado = await enviarCandidatas({ cliente, chatId: CHAT_ID, candidatas });

    expect(cliente.enviarMensaje).toHaveBeenCalledTimes(15);
    expect(resultado).toEqual({ mensajes: 15 });
  });

  it("propaga el error de un envio y no envia las candidatas siguientes", async () => {
    const error = new Error("[ERROR] Telegram sendMessage fallo: HTTP 500");
    const cliente = clienteFalso();
    cliente.enviarMensaje
      .mockImplementationOnce(async () => undefined)
      .mockImplementationOnce(async () => {
        throw error;
      })
      .mockImplementation(async () => undefined);

    await expect(
      enviarCandidatas({
        cliente,
        chatId: CHAT_ID,
        candidatas: [candidata(1), candidata(2), candidata(3)],
      }),
    ).rejects.toBe(error);

    expect(cliente.enviarMensaje).toHaveBeenCalledTimes(2);
  });
});
