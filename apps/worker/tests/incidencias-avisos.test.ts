import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ClienteTelegram } from "../src/bot/telegram.js";
import {
  avisosPendientes,
  enviarAvisosIncidencias,
  iniciarVigilancia,
  leerEsperaMaxMs,
} from "../src/incidencias/avisos.js";
import {
  AHORA,
  HORA_MS,
  MINUTO_MS,
  evento,
  incidencia,
  transicion,
  type Vigilada,
} from "./helpers/incidencias.js";

const CHAT_ID = "123456789";
const DIA_MS = 24 * HORA_MS;

const hace = (ms: number): Date => new Date(AHORA.getTime() - ms);

function claves(vigiladas: Vigilada[], extra: { activo?: boolean } = {}): string[] {
  return avisosPendientes(vigiladas, {
    ahora: AHORA,
    esperaMaxMs: HORA_MS,
    activo: extra.activo ?? true,
    secretos: [],
  }).map((aviso) => aviso.clave);
}

describe("avisosPendientes: cambios de estado y escalada", () => {
  it.each(["issue_creada", "en_pr", "observando", "resuelta"] as const)(
    "una transicion a %s genera el aviso estado:<eventoId>",
    (destino) => {
      const cambio = transicion("explicado", destino);
      const fila = incidencia({ estado: destino, actualizadaEn: AHORA });

      expect(claves([{ incidencia: fila, eventos: [cambio] }])).toEqual([`estado:${cambio.id}`]);
    },
  );

  it("ignora transiciones a otros estados, textos libres y eventos aviso", () => {
    const eventos = [
      transicion("nuevo", "diagnosticando"),
      transicion("diagnosticando", "explicado"),
      evento({ texto: "causa: estado en_pr -> resuelta" }),
      evento({ tipo: "aviso", texto: "estado explicado -> issue_creada" }),
    ];

    expect(claves([{ incidencia: incidencia({ estado: "explicado" }), eventos }])).toEqual([]);
  });

  it("un evento diagnostico o arreglo_lanzado con texto de transicion no genera aviso de estado", () => {
    const eventos = [
      evento({ tipo: "diagnostico", texto: "estado en_pr -> resuelta" }),
      evento({ tipo: "arreglo_lanzado", texto: "estado en_pr -> resuelta" }),
    ];

    expect(claves([{ incidencia: incidencia({ estado: "resuelta" }), eventos }])).toEqual([]);
  });

  it("escalada genera el aviso una vez segun el estado actual", () => {
    const fila = incidencia({ estado: "escalada" });

    expect(claves([{ incidencia: fila, eventos: [] }])).toEqual(["escalada"]);
  });

  it("no repite los avisos ya marcados con un evento aviso", () => {
    const cambio = transicion("explicado", "issue_creada");
    const eventos = [
      cambio,
      evento({ tipo: "aviso", texto: `estado:${cambio.id}` }),
      evento({ tipo: "aviso", texto: "escalada" }),
    ];

    expect(claves([{ incidencia: incidencia({ estado: "escalada" }), eventos }])).toEqual([]);
  });

  it("devuelve el id de la incidencia y ordena por id", () => {
    const avisos = avisosPendientes(
      [
        { incidencia: incidencia({ id: 8, estado: "escalada" }), eventos: [] },
        { incidencia: incidencia({ id: 3, estado: "escalada" }), eventos: [] },
      ],
      { ahora: AHORA, esperaMaxMs: HORA_MS, activo: true, secretos: [] },
    );

    expect(avisos.map((aviso) => aviso.incidenciaId)).toEqual([3, 8]);
  });

  it("sin incidencias no hay avisos", () => {
    expect(claves([])).toEqual([]);
  });
});

describe("avisosPendientes: sin atender y sin avance", () => {
  const sinAtender = (datos: Parameters<typeof incidencia>[0] = {}): Vigilada => ({
    incidencia: incidencia({ primeraVez: hace(HORA_MS + MINUTO_MS), ...datos }),
    eventos: [],
  });

  it("avisa de una incidencia nueva sin clasificar pasada la espera", () => {
    expect(claves([sinAtender()])).toEqual(["sin_atender"]);
  });

  it("no avisa justo al cumplirse la espera", () => {
    expect(claves([sinAtender({ primeraVez: hace(HORA_MS) })])).toEqual([]);
  });

  it("no avisa con el agente apagado", () => {
    expect(claves([sinAtender()], { activo: false })).toEqual([]);
  });

  it("no avisa si ya esta clasificada o ha salido de nuevo", () => {
    expect(claves([sinAtender({ clasificacion: "codigo" })])).toEqual([]);
    expect(claves([sinAtender({ estado: "diagnosticando" })])).toEqual([]);
  });

  it.each(["en_pr", "observando"] as const)(
    "avisa si lleva mas de 24 h en %s desde la ultima transicion",
    (estado) => {
      const antigua = transicion("issue_creada", estado, { creadoEn: hace(3 * DIA_MS) });
      const ultima = transicion("issue_creada", estado, { creadoEn: hace(DIA_MS + MINUTO_MS) });
      const eventos = [
        antigua,
        evento({ tipo: "aviso", texto: `estado:${antigua.id}` }),
        ultima,
        evento({ tipo: "aviso", texto: `estado:${ultima.id}` }),
      ];

      expect(claves([{ incidencia: incidencia({ estado }), eventos }])).toEqual([
        `sin_avance:${ultima.id}`,
      ]);
    },
  );

  it("no avisa sin avance si la ultima transicion tiene 24 h o menos", () => {
    const cambio = transicion("issue_creada", "en_pr", { creadoEn: hace(DIA_MS) });
    const eventos = [cambio, evento({ tipo: "aviso", texto: `estado:${cambio.id}` })];
    const fila = incidencia({ estado: "en_pr", actualizadaEn: hace(5 * DIA_MS) });

    expect(claves([{ incidencia: fila, eventos }])).toEqual([]);
  });

  it("sin evento de transicion usa actualizadaEn y la clave lleva el estado", () => {
    const fila = incidencia({ estado: "observando", actualizadaEn: hace(DIA_MS + MINUTO_MS) });

    expect(claves([{ incidencia: fila, eventos: [] }])).toEqual(["sin_avance:observando"]);
  });
});

// Almacen en memoria con la misma semantica que las consultas de packages/db.
function montar(vigiladas: Vigilada[], opciones: { activo?: boolean } = {}) {
  const orden: string[] = [];
  const enviarMensaje = vi.fn<ClienteTelegram["enviarMensaje"]>(async (_chat, texto) => {
    orden.push(texto);
    return orden.length;
  });
  const reclamarAviso = vi.fn(
    async ({ incidenciaId, clave }: { incidenciaId: number; clave: string }) => {
      const fila = vigiladas.find((v) => v.incidencia.id === incidenciaId);
      if (!fila || fila.eventos.some((e) => e.tipo === "aviso" && e.texto === clave)) {
        return false;
      }
      fila.eventos.push(evento({ incidenciaId, tipo: "aviso", texto: clave }));
      return true;
    },
  );
  const liberarAviso = vi.fn(
    async ({ incidenciaId, clave }: { incidenciaId: number; clave: string }) => {
      const fila = vigiladas.find((v) => v.incidencia.id === incidenciaId);
      if (fila) {
        fila.eventos = fila.eventos.filter((e) => !(e.tipo === "aviso" && e.texto === clave));
      }
    },
  );
  const ponerPendiente = (id: number, valor: boolean): boolean => {
    const fila = vigiladas.find((v) => v.incidencia.id === id);
    if (!fila || fila.incidencia.avisoPendiente === valor) {
      return false;
    }
    fila.incidencia = { ...fila.incidencia, avisoPendiente: valor };
    return true;
  };
  const listarVigiladas = vi.fn<(desde: Date) => Promise<Vigilada[]>>(async () =>
    vigiladas.map((v) => ({ incidencia: v.incidencia, eventos: [...v.eventos] })),
  );
  const log = { error: vi.fn<(mensaje: string) => void>() };
  const secreto = randomUUID();
  const deps = {
    listarVigiladas,
    reclamarAviso,
    liberarAviso,
    reclamarInforme: vi.fn(async (id: number) => ponerPendiente(id, false)),
    restaurarInforme: vi.fn(async (id: number) => {
      ponerPendiente(id, true);
    }),
    leerActivo: vi.fn(async () => opciones.activo ?? true),
    cliente: {
      enviarMensaje,
      obtenerActualizaciones: async () => [],
      responderCallback: async () => undefined,
      quitarBotones: async () => undefined,
    },
    chatId: CHAT_ID,
    secretos: [secreto],
    esperaMaxMs: HORA_MS,
    ahora: () => AHORA,
    log,
  };
  return { deps, enviarMensaje, orden, log, secreto };
}

const escalada = (id: number): Vigilada => ({
  incidencia: incidencia({ id, estado: "escalada" }),
  eventos: [],
});

const conInforme = (id: number): Vigilada => ({
  incidencia: incidencia({
    id,
    estado: "explicado",
    clasificacion: "externo",
    causaProbable: "causa-del-informe",
    avisoPendiente: true,
  }),
  eventos: [],
});

describe("enviarAvisosIncidencias", () => {
  it("dos vueltas seguidas no reenvian ni el aviso ni el informe", async () => {
    const { deps, enviarMensaje } = montar([escalada(1), conInforme(2)]);

    await enviarAvisosIncidencias(deps);
    await enviarAvisosIncidencias(deps);

    expect(enviarMensaje).toHaveBeenCalledTimes(2);
    expect(enviarMensaje.mock.calls.every(([chat]) => chat === CHAT_ID)).toBe(true);
  });

  it("envia los informes antes que el resto", async () => {
    const { deps, orden } = montar([escalada(1), conInforme(2)]);

    await enviarAvisosIncidencias(deps);

    expect(orden).toHaveLength(2);
    expect(orden[0]).toContain("causa-del-informe");
  });

  it("consulta las incidencias desde hace 7 dias", async () => {
    const { deps } = montar([]);

    await enviarAvisosIncidencias(deps);

    expect(deps.listarVigiladas).toHaveBeenCalledWith(hace(7 * DIA_MS));
  });

  it("un aviso que falla se libera y se reintenta en la siguiente vuelta", async () => {
    const { deps, enviarMensaje } = montar([escalada(1)]);
    enviarMensaje.mockRejectedValueOnce(new Error("fallo de envio"));

    await enviarAvisosIncidencias(deps);
    expect(deps.liberarAviso).toHaveBeenCalledWith(
      expect.objectContaining({ incidenciaId: 1, clave: "escalada" }),
    );
    await enviarAvisosIncidencias(deps);
    await enviarAvisosIncidencias(deps);

    expect(enviarMensaje).toHaveBeenCalledTimes(2);
  });

  it("un informe que falla se restaura y se reintenta", async () => {
    const { deps, enviarMensaje } = montar([conInforme(2)]);
    enviarMensaje.mockRejectedValueOnce(new Error("fallo de envio"));

    await enviarAvisosIncidencias(deps);
    expect(deps.restaurarInforme).toHaveBeenCalledWith(2);
    await enviarAvisosIncidencias(deps);
    await enviarAvisosIncidencias(deps);

    expect(enviarMensaje).toHaveBeenCalledTimes(2);
  });

  it("un fallo no rechaza, se registra con [ERROR] sin secretos y no corta los demas", async () => {
    const { deps, enviarMensaje, log, secreto } = montar([escalada(1), escalada(2)]);
    enviarMensaje.mockRejectedValueOnce(new Error(`fallo con ${secreto}`));

    await expect(enviarAvisosIncidencias(deps)).resolves.toBeUndefined();

    expect(enviarMensaje).toHaveBeenCalledTimes(2);
    expect(log.error).toHaveBeenCalled();
    const registrado = log.error.mock.calls.flat().join(" ");
    expect(registrado).toContain("[ERROR]");
    expect(registrado).not.toContain(secreto);
  });

  it("no envia si otro proceso ya reclamo el aviso o el informe", async () => {
    const { deps, enviarMensaje } = montar([escalada(1), conInforme(2)]);
    deps.reclamarAviso.mockResolvedValue(false);
    deps.reclamarInforme.mockResolvedValue(false);

    await enviarAvisosIncidencias(deps);

    expect(enviarMensaje).not.toHaveBeenCalled();
  });

  it("envia como mucho 10 mensajes por vuelta y el resto en la siguiente", async () => {
    const vigiladas = [
      ...Array.from({ length: 4 }, (_, i) => conInforme(i + 1)),
      ...Array.from({ length: 9 }, (_, i) => escalada(i + 100)),
    ];
    const { deps, enviarMensaje } = montar(vigiladas);

    await enviarAvisosIncidencias(deps);
    expect(enviarMensaje).toHaveBeenCalledTimes(10);

    await enviarAvisosIncidencias(deps);
    expect(enviarMensaje).toHaveBeenCalledTimes(13);
  });

  it("con el agente apagado no avisa de incidencias sin atender", async () => {
    const vieja = {
      incidencia: incidencia({ primeraVez: hace(2 * HORA_MS) }),
      eventos: [],
    };
    const { deps, enviarMensaje } = montar([vieja], { activo: false });

    await enviarAvisosIncidencias(deps);

    expect(enviarMensaje).not.toHaveBeenCalled();
  });
});

describe("iniciarVigilancia", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("no solapa vueltas y detener espera la vuelta en curso", async () => {
    vi.useFakeTimers();
    let terminar: () => void = () => undefined;
    const vuelta = vi.fn(
      () =>
        new Promise<void>((resolver) => {
          terminar = resolver;
        }),
    );
    const vigilancia = iniciarVigilancia({ vuelta, intervaloMs: 1000, onError: vi.fn() });

    await vi.advanceTimersByTimeAsync(5000);
    expect(vuelta).toHaveBeenCalledTimes(1);

    let detenida = false;
    const parada = vigilancia.detener().then(() => {
      detenida = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(detenida).toBe(false);

    terminar();
    await parada;
    await vi.advanceTimersByTimeAsync(5000);
    expect(vuelta).toHaveBeenCalledTimes(1);
  });

  it("un fallo de la vuelta llega a onError y la vigilancia continua", async () => {
    vi.useFakeTimers();
    const fallo = new Error("fallo de BD");
    const vuelta = vi.fn<() => Promise<void>>(async () => undefined);
    vuelta.mockRejectedValueOnce(fallo);
    const onError = vi.fn();
    const vigilancia = iniciarVigilancia({ vuelta, intervaloMs: 1000, onError });

    await vi.advanceTimersByTimeAsync(3000);
    await vigilancia.detener();

    expect(onError).toHaveBeenCalledWith(fallo);
    expect(vuelta.mock.calls.length).toBeGreaterThan(1);
  });

  it("el intervalo por defecto es de un minuto", async () => {
    vi.useFakeTimers();
    const vuelta = vi.fn(async () => undefined);
    const vigilancia = iniciarVigilancia({ vuelta, onError: vi.fn() });

    await vi.advanceTimersByTimeAsync(10 * MINUTO_MS);
    await vigilancia.detener();

    expect(vuelta.mock.calls.length).toBeGreaterThanOrEqual(9);
    expect(vuelta.mock.calls.length).toBeLessThanOrEqual(11);
  });
});

describe("leerEsperaMaxMs", () => {
  it("por defecto son 60 minutos sin aviso en el log", () => {
    const log = { warn: vi.fn() };

    expect(leerEsperaMaxMs({}, log)).toBe(60 * MINUTO_MS);
    expect(log.warn).not.toHaveBeenCalled();
  });

  it("admite un entero positivo en minutos", () => {
    expect(leerEsperaMaxMs({ INCIDENCIAS_ESPERA_MAX_MIN: "15" }, { warn: vi.fn() })).toBe(
      15 * MINUTO_MS,
    );
  });

  it.each(["0", "-5", "1.5", "abc"])("con %s avisa con [WARNING] y usa 60", (valor) => {
    const log = { warn: vi.fn() };

    expect(leerEsperaMaxMs({ INCIDENCIAS_ESPERA_MAX_MIN: valor }, log)).toBe(60 * MINUTO_MS);
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining("[WARNING]"));
  });
});
