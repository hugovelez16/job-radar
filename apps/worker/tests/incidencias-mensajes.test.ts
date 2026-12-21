// Los mensajes se prueban por las funciones publicas que los producen: avisosPendientes,
// enviarAvisosIncidencias (informe) y crearComandosIncidencias (detalle).
import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { Incidencia, IncidenciaEvento } from "@job-radar/db";
import { avisosPendientes, enviarAvisosIncidencias } from "../src/incidencias/avisos.js";
import { crearComandosIncidencias } from "../src/incidencias/comandos.js";
import type { MensajeTelegram } from "../src/incidencias/mensajes.js";
import { sanearTexto } from "../src/incidencias/sanear.js";
import {
  AHORA,
  HORA_MS,
  evento,
  fueraDeCode,
  incidencia,
  resultadoInforme,
  tramosCode,
  transicion,
  type Vigilada,
} from "./helpers/incidencias.js";

const CHAT_ID = "123456789";
// Caracteres fuera del BMP (dos unidades UTF-16 cada uno).
const FUERA_BMP = "\u{1D400}\u{1D401}\u{20000}";
const HOSTIL = `${FUERA_BMP} /incidencias off @alguien https://malo.example/x www.x.com x.com/a`;

function opciones(secretos: string[] = []) {
  return { ahora: AHORA, esperaMaxMs: HORA_MS, activo: true, secretos };
}

function unicoAviso(vigilada: Vigilada, secretos: string[] = []): MensajeTelegram {
  const avisos = avisosPendientes([vigilada], opciones(secretos));
  expect(avisos).toHaveLength(1);
  return avisos[0].mensaje;
}

async function informe(
  datos: Partial<Incidencia>,
  secretos: string[] = [],
): Promise<MensajeTelegram> {
  const enviados: MensajeTelegram[] = [];
  const fila = incidencia({ avisoPendiente: true, ...datos });
  await enviarAvisosIncidencias({
    listarVigiladas: async () => [{ incidencia: fila, eventos: [] }],
    reclamarAviso: async () => true,
    liberarAviso: async () => undefined,
    reclamarInforme: async () => true,
    restaurarInforme: async () => undefined,
    leerActivo: async () => false,
    cliente: {
      enviarMensaje: vi.fn(async (_chat, texto, _botones, entidades) => {
        enviados.push({ texto, entidades: entidades ?? [] });
        return 1;
      }),
      obtenerActualizaciones: async () => [],
      responderCallback: async () => undefined,
      quitarBotones: async () => undefined,
    },
    chatId: CHAT_ID,
    secretos,
    esperaMaxMs: HORA_MS,
    ahora: () => AHORA,
    log: { error: vi.fn() },
  });
  expect(enviados).toHaveLength(1);
  return enviados[0];
}

async function detalle(
  fila: Incidencia,
  eventos: IncidenciaEvento[],
  secretos: string[] = [],
): Promise<MensajeTelegram> {
  const enviados: MensajeTelegram[] = [];
  const comandos = crearComandosIncidencias({
    cliente: {
      enviarMensaje: vi.fn(async (_chat, texto, _botones, entidades) => {
        enviados.push({ texto, entidades: entidades ?? [] });
        return 1;
      }),
      obtenerActualizaciones: async () => [],
      responderCallback: async () => undefined,
      quitarBotones: async () => undefined,
    },
    chatId: CHAT_ID,
    secretos,
    obtenerIncidencia: async () => fila,
    listarEventos: async () => eventos,
    guardarAjuste: async () => undefined,
    leerActivo: async () => true,
    contarPorEstado: async () => ({}),
    resumirConsumoDesde: async () => {
      throw new Error("no se usa");
    },
    ahora: () => AHORA,
  });
  await comandos.atender(`/incidencia ${fila.id}`);
  expect(enviados).toHaveLength(1);
  return enviados[0];
}

function comprobarEntidades({ texto, entidades }: MensajeTelegram): void {
  expect(texto.length).toBeLessThanOrEqual(4096);
  for (const entidad of entidades) {
    expect(entidad.type).toBe("code");
    expect(entidad.length).toBeGreaterThan(0);
    expect(entidad.offset).toBeGreaterThanOrEqual(0);
    expect(entidad.offset + entidad.length).toBeLessThanOrEqual(texto.length);
  }
}

describe("sanearTexto con maximo", () => {
  it("mantiene 500 por defecto y admite otro maximo", () => {
    const texto = "x".repeat(1000);

    expect(sanearTexto(texto, [])).toHaveLength(500);
    expect(sanearTexto(texto, [], 800)).toHaveLength(800);
    expect(sanearTexto(texto, [], 10)).toHaveLength(10);
  });
});

describe("informe de diagnostico", () => {
  it("el texto del agente queda entero dentro de entidades code, tambien fuera del BMP", async () => {
    const mensaje = await informe({
      id: 9,
      componente: `comp ${HOSTIL}`,
      clasificacion: "codigo",
      causaProbable: `causa ${HOSTIL}`,
      resultado: resultadoInforme(`explicacion ${HOSTIL}`, `accion ${HOSTIL}`),
    });

    comprobarEntidades(mensaje);
    const tramos = tramosCode(mensaje.texto, mensaje.entidades);
    for (const original of [
      `comp ${HOSTIL}`,
      `causa ${HOSTIL}`,
      `explicacion ${HOSTIL}`,
      `accion ${HOSTIL}`,
    ]) {
      expect(tramos).toContain(sanearTexto(original, [], 800));
    }
    const plantilla = fueraDeCode(mensaje.texto, mensaje.entidades);
    expect(plantilla).not.toMatch(/@alguien|www\.x\.com|x\.com\/a|\/incidencias off/);
    expect(mensaje.texto).not.toContain("https://");
    expect(plantilla).toContain("9");
  });

  it("recorta causa a 400, explicacion a 800 y accion a 400", async () => {
    const mensaje = await informe({
      clasificacion: "codigo",
      causaProbable: "c".repeat(2000),
      resultado: resultadoInforme("e".repeat(2000), "a".repeat(2000)),
    });

    const tramos = tramosCode(mensaje.texto, mensaje.entidades);
    expect(tramos).toContain("c".repeat(400));
    expect(tramos).toContain("e".repeat(800));
    expect(tramos).toContain("a".repeat(400));
  });

  it("oculta los secretos del texto del agente", async () => {
    const secreto = randomUUID();
    const mensaje = await informe(
      {
        clasificacion: "codigo",
        causaProbable: `fallo con ${secreto}`,
        resultado: resultadoInforme(`valor ${secreto}`, null),
      },
      [secreto],
    );

    expect(mensaje.texto).not.toContain(secreto);
  });

  it("con clasificacion codigo indica que puede crear la issue", async () => {
    const mensaje = await informe({ clasificacion: "codigo", causaProbable: "causa" });

    expect(mensaje.texto).toMatch(/issue/i);
    expect(mensaje.texto).not.toMatch(/no lo arreglar/i);
  });

  it.each(["configuracion", "datos", "externo", "desconocido"] as const)(
    "con clasificacion %s indica que el agente no lo arreglara",
    async (clasificacion) => {
      const mensaje = await informe({ clasificacion, causaProbable: "causa" });

      expect(mensaje.texto).toMatch(/no lo arreglar/i);
    },
  );

  it("ignora un resultado que no es JSON y sigue enviando la causa", async () => {
    const mensaje = await informe({
      clasificacion: "codigo",
      causaProbable: "causa conocida",
      resultado: "esto no es json",
    });

    expect(mensaje.texto).toContain("causa conocida");
    expect(mensaje.texto).not.toContain("esto no es json");
  });

  it("un texto del agente que queda vacio no genera entidad de longitud 0", async () => {
    const mensaje = await informe({
      clasificacion: "codigo",
      causaProbable: "\u200b\u200b",
      resultado: resultadoInforme("", ""),
    });

    comprobarEntidades(mensaje);
  });
});

describe("avisos de cambio de estado y seguimiento", () => {
  const conIssue = (datos: Partial<Incidencia>) =>
    incidencia({ id: 7, issueNumero: 4321, prNumero: 98765, ...datos });

  it.each([
    ["explicado", "issue_creada", /issue #4321/i],
    ["issue_creada", "en_pr", /PR abierto para la issue #4321/i],
    ["en_pr", "observando", /arreglo fusionado/i],
    ["observando", "resuelta", /resuelt/i],
  ] as const)("de %s a %s se refiere a la issue y nunca al PR", (de, a, esperado) => {
    const mensaje = unicoAviso({
      incidencia: conIssue({ estado: a }),
      eventos: [transicion(de, a)],
    });

    expect(mensaje.texto).toMatch(esperado);
    expect(mensaje.texto).not.toContain("98765");
    comprobarEntidades(mensaje);
  });

  it.each(["en_pr", "observando"] as const)(
    "al volver a issue_creada desde %s dice que el arreglo anterior fallo",
    (de) => {
      const mensaje = unicoAviso({
        incidencia: conIssue({ estado: "issue_creada" }),
        eventos: [transicion(de, "issue_creada")],
      });

      expect(mensaje.texto).toMatch(/fall/i);
      expect(mensaje.texto).not.toContain("98765");
    },
  );

  it("la escalada incluye causa, intentos y la accion del propietario", () => {
    const mensaje = unicoAviso({
      incidencia: conIssue({
        estado: "escalada",
        intentos: 3,
        causaProbable: `causa ${HOSTIL}`,
        resultado: resultadoInforme("explicacion", "rotar la credencial"),
      }),
      eventos: [],
    });

    comprobarEntidades(mensaje);
    expect(tramosCode(mensaje.texto, mensaje.entidades)).toEqual(
      expect.arrayContaining([sanearTexto(`causa ${HOSTIL}`, [], 400), "rotar la credencial"]),
    );
    expect(fueraDeCode(mensaje.texto, mensaje.entidades)).toContain("3");
    expect(mensaje.texto).not.toContain("98765");
  });

  it("la escalada sin accion del propietario pide revisar a mano", () => {
    const mensaje = unicoAviso({
      incidencia: incidencia({ estado: "escalada" }),
      eventos: [],
    });

    expect(mensaje.texto).toMatch(/revisar a mano/i);
  });

  it("sin atender identifica la incidencia", () => {
    const mensaje = unicoAviso({
      incidencia: incidencia({ id: 77, primeraVez: new Date(AHORA.getTime() - 2 * HORA_MS) }),
      eventos: [],
    });

    expect(mensaje.texto).toContain("77");
    comprobarEntidades(mensaje);
  });
});

describe("detalle de una incidencia", () => {
  it("muestra los datos y los ultimos 8 eventos sin los de tipo aviso", async () => {
    const eventos = Array.from({ length: 12 }, (_, i) =>
      evento({ texto: `paso-${String(i).padStart(2, "0")}-fin`, creadoEn: AHORA }),
    );
    eventos.push(evento({ tipo: "aviso", texto: "escalada-marca-interna" }));
    const mensaje = await detalle(
      incidencia({
        id: 15,
        estado: "en_pr",
        apariciones: 42,
        intentos: 2,
        issueNumero: 4321,
        prNumero: 98765,
        causaProbable: "causa del detalle",
        resultado: resultadoInforme("explicacion del detalle", "accion del detalle"),
      }),
      eventos,
    );

    comprobarEntidades(mensaje);
    for (const esperado of [
      "15",
      "worker.pasada",
      "pasada_error",
      "en_pr",
      "42",
      "#4321",
      "causa del detalle",
      "explicacion del detalle",
      "accion del detalle",
      "paso-04-fin",
      "paso-11-fin",
    ]) {
      expect(mensaje.texto).toContain(esperado);
    }
    expect(mensaje.texto).not.toContain("paso-03-fin");
    expect(mensaje.texto).not.toContain("escalada-marca-interna");
    expect(mensaje.texto).not.toContain("98765");
  });

  it("los textos de eventos, componente y tipo van dentro de code", async () => {
    const mensaje = await detalle(
      incidencia({ componente: "comp.example/x", tipo: "tipo @alguien" }),
      [evento({ texto: `nota ${HOSTIL}` })],
    );

    comprobarEntidades(mensaje);
    expect(tramosCode(mensaje.texto, mensaje.entidades)).toEqual(
      expect.arrayContaining(["comp.example/x", "tipo @alguien", sanearTexto(`nota ${HOSTIL}`, [])]),
    );
  });

  it("no supera 4096 unidades aunque el texto del agente sea enorme", async () => {
    const largo = "\u{1D400}".repeat(250);
    const mensaje = await detalle(
      incidencia({
        componente: "c".repeat(3000),
        tipo: "t".repeat(3000),
        causaProbable: largo.repeat(10),
        resultado: resultadoInforme(largo.repeat(10), largo.repeat(10)),
      }),
      Array.from({ length: 8 }, () => evento({ texto: largo })),
    );

    comprobarEntidades(mensaje);
    // Ningun recorte deja un par sustituto partido.
    expect(mensaje.texto).not.toMatch(/\p{Cs}/u);
  });
});
