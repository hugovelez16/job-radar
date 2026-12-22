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
  fueraDeCode,
  incidencia,
  tramosCode,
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

describe("avisosPendientes: reaparicion de una incidencia resuelta", () => {
  const TEXTO_REAPARICION = "reaparicion tras resuelta";
  const reaparicion = (): ReturnType<typeof evento> =>
    evento({ tipo: "fallo", texto: TEXTO_REAPARICION });
  const resuelta = (datos: Partial<Parameters<typeof incidencia>[0]> = {}) =>
    incidencia({ estado: "resuelta", apariciones: 3, ...datos });
  const avisos = (vigiladas: Vigilada[]) =>
    avisosPendientes(vigiladas, {
      ahora: AHORA,
      esperaMaxMs: HORA_MS,
      activo: true,
      secretos: [],
    });

  it("una resuelta con el evento fallo de reaparicion genera el aviso reaparicion", () => {
    expect(claves([{ incidencia: resuelta(), eventos: [reaparicion()] }])).toEqual([
      "reaparicion",
    ]);
  });

  it("sin el evento de reaparicion una resuelta no genera ese aviso", () => {
    expect(claves([{ incidencia: resuelta(), eventos: [] }])).toEqual([]);
  });

  it("no repite el aviso si ya hay un evento aviso con texto reaparicion", () => {
    const eventos = [reaparicion(), evento({ tipo: "aviso", texto: "reaparicion" })];

    expect(claves([{ incidencia: resuelta(), eventos }])).toEqual([]);
  });

  it("el evento de reaparicion no se interpreta como transicion de estado", () => {
    const eventos = [reaparicion()];

    const claveEstado = claves([{ incidencia: resuelta(), eventos }]).filter((clave) =>
      clave.startsWith("estado:"),
    );
    expect(claveEstado).toEqual([]);
    expect(claves([{ incidencia: resuelta(), eventos }])).toEqual(["reaparicion"]);
  });

  it("el mensaje lleva el id, el componente dentro de code, las apariciones y /incidencia <id>", () => {
    const [aviso] = avisos([
      {
        incidencia: resuelta({
          id: 7,
          componente: "worker.pasada",
          apariciones: 4,
        }),
        eventos: [reaparicion()],
      },
    ]);
    const { texto, entidades } = aviso!.mensaje;

    expect(aviso!.incidenciaId).toBe(7);
    expect(texto).toMatch(/Incidencia 7\b/);
    expect(tramosCode(texto, entidades)).toContain("worker.pasada");
    expect(fueraDeCode(texto, entidades)).not.toContain("worker.pasada");
    expect(texto).toMatch(/apariciones\D*4\b/i);
    expect(texto).toContain("/incidencia 7");
  });

  it("el mensaje no contiene el paquete, la causa probable ni el resultado", () => {
    const [aviso] = avisos([
      {
        incidencia: resuelta({
          id: 7,
          causaProbable: "CAUSA-PRIVADA-XQ1",
          resultado: JSON.stringify({
            explicacion: "EXPLICACION-PRIVADA-XQ2",
            accionPropietario: "ACCION-PRIVADA-XQ3",
          }),
          paquete: { dato: "PAQUETE-PRIVADO-XQ4" },
        }),
        eventos: [reaparicion()],
      },
    ]);
    const { texto } = aviso!.mensaje;

    for (const privado of [
      "CAUSA-PRIVADA-XQ1",
      "EXPLICACION-PRIVADA-XQ2",
      "ACCION-PRIVADA-XQ3",
      "PAQUETE-PRIVADO-XQ4",
    ]) {
      expect(texto).not.toContain(privado);
    }
  });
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

const pendientes = (vigiladas: Vigilada[], activo = true) =>
  avisosPendientes(vigiladas, { ahora: AHORA, esperaMaxMs: HORA_MS, activo, secretos: [] });

describe("avisosPendientes: agente apagado por regresion", () => {
  const apagado = () => evento({ tipo: "apagado", texto: "apagado por regresion" });

  it.each(["nuevo", "explicado", "resuelta", "ignorada"] as const)(
    "un evento apagado genera el aviso apagado:<eventoId> en estado %s",
    (estado) => {
      const suceso = apagado();
      const fila = incidencia({ estado, clasificacion: "codigo" });

      expect(claves([{ incidencia: fila, eventos: [suceso] }])).toEqual([`apagado:${suceso.id}`]);
    },
  );

  it("avisa aunque el agente este apagado", () => {
    const suceso = apagado();
    const vigilada = { incidencia: incidencia(), eventos: [suceso] };

    expect(claves([vigilada], { activo: false })).toEqual([`apagado:${suceso.id}`]);
  });

  it("cada evento apagado tiene su propio aviso", () => {
    const primero = apagado();
    const segundo = apagado();

    expect(claves([{ incidencia: incidencia(), eventos: [primero, segundo] }])).toEqual([
      `apagado:${primero.id}`,
      `apagado:${segundo.id}`,
    ]);
  });

  it("no repite el aviso ya enviado", () => {
    const suceso = apagado();
    const eventos = [suceso, evento({ tipo: "aviso", texto: `apagado:${suceso.id}` })];

    expect(claves([{ incidencia: incidencia(), eventos }])).toEqual([]);
  });

  it("el mensaje indica que el agente esta apagado, como reactivarlo y la incidencia", () => {
    const [aviso] = pendientes([
      { incidencia: incidencia({ id: 42 }), eventos: [apagado()] },
    ]);

    expect(aviso?.incidenciaId).toBe(42);
    expect(aviso?.mensaje.texto).toMatch(/apagad/i);
    expect(aviso?.mensaje.texto).toContain("/incidencias on");
    expect(aviso?.mensaje.texto).toMatch(/\b42\b/);
  });
});

// Mismo texto que RESULTADO_TOPE_HORA de packages/db (su valor lo fija el test de ese paquete).
const RESULTADO_TOPE = "agrupada por el tope de incidencias nuevas por hora";

const agrupada = (
  id: number,
  datos: Parameters<typeof incidencia>[0] = {},
  eventos: Vigilada["eventos"] = [],
): Vigilada => ({
  incidencia: incidencia({ id, estado: "escalada", resultado: RESULTADO_TOPE, ...datos }),
  eventos,
});

const avisoTope = (creadoEn: Date) => evento({ tipo: "aviso", texto: "tope", creadoEn });

const soloTope = (vigiladas: Vigilada[]) =>
  pendientes(vigiladas).filter((aviso) => aviso.clave === "tope");

describe("avisosPendientes: aviso agrupado por el tope por hora", () => {
  it("las agrupadas no tienen aviso individual de escalada y las demas si", () => {
    const otra = { incidencia: incidencia({ id: 2, estado: "escalada" }), eventos: [] };

    const avisos = pendientes([agrupada(1), otra]);

    expect(avisos.map((a) => [a.incidenciaId, a.clave])).toEqual([
      [1, "tope"],
      [2, "escalada"],
    ]);
  });

  it("emite un unico aviso en la candidata de menor id con el numero de agrupadas", () => {
    const vigiladas = Array.from({ length: 13 }, (_, i) => agrupada(112 - i));

    const avisos = pendientes(vigiladas);

    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toMatchObject({ incidenciaId: 100, clave: "tope" });
    expect(avisos[0]?.mensaje.texto).toMatch(/\b13\b/);
  });

  it("el mensaje no incluye ningun texto de las incidencias", () => {
    const componente = `componente-${randomUUID()}`;
    const causa = `causa-${randomUUID()}`;
    const detalle = `detalle-${randomUUID()}`;
    const vigiladas = [1, 2].map((id) =>
      agrupada(id, { componente, causaProbable: causa, paquete: { detalle } }),
    );

    const [aviso] = soloTope(vigiladas);

    expect(aviso).toBeDefined();
    for (const texto of [componente, causa, detalle]) {
      expect(aviso?.mensaje.texto).not.toContain(texto);
    }
  });

  it("solo cuenta las agrupadas de las ultimas 24 h, con el limite incluido", () => {
    const recientes = Array.from({ length: 11 }, (_, i) => agrupada(i + 10));
    const enElLimite = agrupada(30, { primeraVez: hace(DIA_MS) });
    const antigua = agrupada(1, { primeraVez: hace(DIA_MS + MINUTO_MS) });

    const [aviso] = soloTope([antigua, enElLimite, ...recientes]);

    expect(aviso?.incidenciaId).toBe(10);
    expect(aviso?.mensaje.texto).toMatch(/\b12\b/);
  });

  it("sin candidatas no hay aviso", () => {
    const vigiladas = [
      agrupada(1, { primeraVez: hace(2 * DIA_MS) }),
      agrupada(2, { estado: "ignorada" }),
    ];

    expect(pendientes(vigiladas)).toEqual([]);
  });

  it.each([0, 30 * MINUTO_MS, HORA_MS])(
    "no repite el aviso si hubo otro hace %i ms, aunque sea de otra incidencia",
    (antiguedad) => {
      const anterior = {
        incidencia: incidencia({ id: 1, estado: "resuelta" }),
        eventos: [avisoTope(hace(antiguedad))],
      };

      expect(soloTope([anterior, agrupada(2)])).toEqual([]);
    },
  );

  it("pasada la hora entra toda agrupada sin marca tope, aunque sea anterior al ultimo aviso", () => {
    const yaComunicada = agrupada(1, { primeraVez: hace(3 * HORA_MS) }, [
      avisoTope(hace(5 * HORA_MS)),
      avisoTope(hace(2 * HORA_MS)),
    ]);
    const intermedia = agrupada(2, { primeraVez: hace(4 * HORA_MS) });
    const nuevas = Array.from({ length: 12 }, (_, i) =>
      agrupada(i + 20, { primeraVez: hace(30 * MINUTO_MS) }),
    );

    const avisos = pendientes([yaComunicada, intermedia, ...nuevas]);

    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toMatchObject({ incidenciaId: 2, clave: "tope" });
    expect(avisos[0]?.mensaje.texto).toMatch(/\b13\b/);
    expect(avisos[0]?.cubiertas).toEqual(expect.arrayContaining(nuevas.map((n) => n.incidencia.id)));
    expect(avisos[0]?.cubiertas).toHaveLength(12);
    expect(avisos[0]?.cubiertas).not.toContain(1);
  });

  it("las agrupadas que ya tienen su marca tope no vuelven a entrar", () => {
    const marcadas = [1, 2].map((id) =>
      agrupada(id, { primeraVez: hace(3 * HORA_MS) }, [avisoTope(hace(2 * HORA_MS))]),
    );

    expect(pendientes(marcadas)).toEqual([]);
  });

  it("el aviso tope usa la de menor id como ancla y lleva en cubiertas el resto de ids incluidos", () => {
    const [aviso] = pendientes([agrupada(5), agrupada(3), agrupada(9)]).filter(
      (a) => a.clave === "tope",
    );

    expect(aviso).toMatchObject({ incidenciaId: 3, clave: "tope" });
    expect(aviso?.cubiertas).toHaveLength(2);
    expect(aviso?.cubiertas).toEqual(expect.arrayContaining([5, 9]));
  });

  it("con una sola agrupada incluida cubiertas es una lista vacia", () => {
    const [aviso] = soloTope([agrupada(7)]);

    expect(aviso?.cubiertas).toEqual([]);
  });

  it("los avisos que no son tope no llevan el campo cubiertas", () => {
    const avisos = pendientes([escalada(1)]);

    expect(avisos).toHaveLength(1);
    expect(avisos[0]).not.toHaveProperty("cubiertas");
  });

  it("pasada la hora sin agrupadas nuevas no hay aviso", () => {
    const comunicada = agrupada(1, { primeraVez: hace(3 * HORA_MS) }, [
      avisoTope(hace(2 * HORA_MS)),
    ]);

    expect(pendientes([comunicada])).toEqual([]);
  });

  it("enviado el aviso, otra agrupada no genera un segundo mensaje hasta pasada la hora", async () => {
    const vigiladas = [agrupada(1, { primeraVez: hace(MINUTO_MS) })];
    const { deps, enviarMensaje } = montar(vigiladas);

    await enviarAvisosIncidencias(deps);
    vigiladas.push(agrupada(2, { primeraVez: new Date(AHORA.getTime() + MINUTO_MS) }));
    await enviarAvisosIncidencias(deps);

    expect(enviarMensaje).toHaveBeenCalledTimes(1);
    expect(deps.reclamarAviso).toHaveBeenCalledWith({ incidenciaId: 1, clave: "tope" });

    deps.ahora = () => new Date(AHORA.getTime() + HORA_MS + MINUTO_MS);
    await enviarAvisosIncidencias(deps);

    expect(enviarMensaje).toHaveBeenCalledTimes(2);
    expect(deps.reclamarAviso).toHaveBeenLastCalledWith({ incidenciaId: 2, clave: "tope" });
  });

  it("el envio agrupado reclama la marca tope de cada cubierta antes de enviar", async () => {
    const { deps, enviarMensaje } = montar([agrupada(1), agrupada(2), agrupada(3)]);

    await enviarAvisosIncidencias(deps);

    for (const id of [1, 2, 3]) {
      expect(deps.reclamarAviso).toHaveBeenCalledWith({ incidenciaId: id, clave: "tope" });
    }
    expect(enviarMensaje).toHaveBeenCalledTimes(1);
    const ultimaReclamacion = Math.max(
      ...deps.reclamarAviso.mock.invocationCallOrder,
    );
    expect(ultimaReclamacion).toBeLessThan(enviarMensaje.mock.invocationCallOrder[0]!);
  });

  it("tras el envio agrupado las cubiertas no se reenvian en la siguiente vuelta", async () => {
    const { deps, enviarMensaje } = montar([agrupada(1), agrupada(2), agrupada(3)]);

    await enviarAvisosIncidencias(deps);
    await enviarAvisosIncidencias(deps);

    expect(enviarMensaje).toHaveBeenCalledTimes(1);
  });

  it("si el envio agrupado falla libera el ancla y todas las cubiertas y se reintenta", async () => {
    const { deps, enviarMensaje } = montar([agrupada(1), agrupada(2), agrupada(3)]);
    enviarMensaje.mockRejectedValueOnce(new Error("fallo de envio"));

    await enviarAvisosIncidencias(deps);
    for (const id of [1, 2, 3]) {
      expect(deps.liberarAviso).toHaveBeenCalledWith({ incidenciaId: id, clave: "tope" });
    }
    await enviarAvisosIncidencias(deps);

    expect(enviarMensaje).toHaveBeenCalledTimes(2);
  });

  it("si otro proceso ya reclamo el ancla no reclama las cubiertas ni envia", async () => {
    const { deps, enviarMensaje } = montar([agrupada(1), agrupada(2)]);
    deps.reclamarAviso.mockResolvedValueOnce(false);

    await enviarAvisosIncidencias(deps);

    expect(deps.reclamarAviso).toHaveBeenCalledTimes(1);
    expect(deps.reclamarAviso).toHaveBeenCalledWith({ incidenciaId: 1, clave: "tope" });
    expect(enviarMensaje).not.toHaveBeenCalled();
  });
});

describe("enviarAvisosIncidencias: liberacion de reclamos del aviso agrupado", () => {
  it("si el envio falla libera solo las cubiertas que esta llamada reclamo", async () => {
    const { deps, enviarMensaje } = montar([agrupada(1), agrupada(2), agrupada(3)]);
    deps.reclamarAviso
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    enviarMensaje.mockRejectedValueOnce(new Error("fallo de envio"));

    await enviarAvisosIncidencias(deps);

    expect(deps.liberarAviso).toHaveBeenCalledTimes(2);
    expect(deps.liberarAviso).toHaveBeenCalledWith({ incidenciaId: 1, clave: "tope" });
    expect(deps.liberarAviso).toHaveBeenCalledWith({ incidenciaId: 3, clave: "tope" });
    expect(deps.liberarAviso).not.toHaveBeenCalledWith({ incidenciaId: 2, clave: "tope" });
  });

  it("si reclamarAviso rechaza en la segunda cubierta libera las ya reclamadas y no envia", async () => {
    const { deps, enviarMensaje } = montar([agrupada(1), agrupada(2), agrupada(3)]);
    deps.reclamarAviso
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(true)
      .mockRejectedValueOnce(new Error("fallo de reclamo"));

    await enviarAvisosIncidencias(deps);

    expect(deps.liberarAviso).toHaveBeenCalledTimes(2);
    expect(deps.liberarAviso).toHaveBeenCalledWith({ incidenciaId: 1, clave: "tope" });
    expect(deps.liberarAviso).toHaveBeenCalledWith({ incidenciaId: 2, clave: "tope" });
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
