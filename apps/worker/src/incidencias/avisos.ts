// Avisos por Telegram del agente de incidencias: que hay que comunicar, envio idempotente
// y vigilancia periodica del registro.

import {
  RESULTADO_TOPE_HORA,
  TEXTO_REAPARICION,
  type Incidencia,
  type IncidenciaEvento,
} from "@job-radar/db";
import type { ClienteTelegram } from "../bot/telegram.js";
import type { Temporizador } from "../scheduler.js";
import {
  mensajeApagado,
  mensajeCambioEstado,
  mensajeEscalada,
  mensajeInforme,
  mensajeReaparicion,
  mensajeSinAtender,
  mensajeSinAvance,
  mensajeTope,
  type EstadoAvisado,
  type MensajeTelegram,
} from "./mensajes.js";
import { describirError } from "./paquete.js";

const HORA_MS = 3_600_000;
const DIA_MS = 24 * HORA_MS;
const CLAVE_TOPE = "tope";
const VENTANA_CERRADAS_MS = 7 * DIA_MS;
const MAX_MENSAJES_VUELTA = 10;
const INTERVALO_MS = 60_000;
const ESPERA_MAX_MIN_POR_DEFECTO = 60;
const TRANSICION = /^estado (\w+) -> (\w+)/;
const ESTADOS_AVISADOS: readonly string[] = ["issue_creada", "en_pr", "observando", "resuelta"];

export interface IncidenciaVigilada {
  incidencia: Incidencia;
  eventos: IncidenciaEvento[];
}

export interface AvisoPendiente {
  incidenciaId: number;
  clave: string;
  mensaje: MensajeTelegram;
  /** Solo en el aviso agrupado del tope: resto de incidencias que cubre, sin la de `incidenciaId`. */
  cubiertas?: number[];
}

export interface OpcionesAvisos {
  ahora: Date;
  esperaMaxMs: number;
  activo: boolean;
  secretos: readonly string[];
}

// Solo los eventos que escribe POST /estado de la web (lista blanca). El texto de un evento
// `diagnostico` es la causa probable del agente, no confiable: nunca se interpreta como transicion.
const TIPOS_TRANSICION: ReadonlySet<IncidenciaEvento["tipo"]> = new Set([
  "issue",
  "merge",
  "fallo",
  "escalada",
]);

function transicionDe(evento: IncidenciaEvento): { de: string; a: string } | null {
  const coincidencia = TIPOS_TRANSICION.has(evento.tipo) ? TRANSICION.exec(evento.texto) : null;
  return coincidencia === null ? null : { de: coincidencia[1]!, a: coincidencia[2]! };
}

function avisosDe(vigilada: IncidenciaVigilada, opciones: OpcionesAvisos): AvisoPendiente[] {
  const { incidencia, eventos } = vigilada;
  const { ahora, esperaMaxMs, activo, secretos } = opciones;
  const avisos: AvisoPendiente[] = [];
  const anadir = (clave: string, mensaje: MensajeTelegram): void => {
    avisos.push({ incidenciaId: incidencia.id, clave, mensaje });
  };
  // Ultima transicion hacia el estado actual.
  let entrada: IncidenciaEvento | undefined;
  for (const evento of eventos) {
    const cambio = transicionDe(evento);
    if (cambio === null) {
      continue;
    }
    if (ESTADOS_AVISADOS.includes(cambio.a)) {
      anadir(
        `estado:${evento.id}`,
        mensajeCambioEstado(incidencia, { de: cambio.de, a: cambio.a as EstadoAvisado }),
      );
    }
    if (
      cambio.a === incidencia.estado &&
      (entrada === undefined || evento.creadoEn >= entrada.creadoEn)
    ) {
      entrada = evento;
    }
  }

  for (const evento of eventos) {
    if (evento.tipo === "apagado") {
      anadir(`apagado:${evento.id}`, mensajeApagado(incidencia));
    }
  }

  // Las agrupadas por el tope por hora solo generan el aviso agrupado.
  if (incidencia.estado === "escalada" && incidencia.resultado !== RESULTADO_TOPE_HORA) {
    anadir("escalada", mensajeEscalada(incidencia, secretos));
  }
  // Reaparicion de una resuelta: un unico aviso (la clave se marca como enviada).
  if (
    incidencia.estado === "resuelta" &&
    eventos.some((evento) => evento.tipo === "fallo" && evento.texto === TEXTO_REAPARICION)
  ) {
    anadir("reaparicion", mensajeReaparicion(incidencia, secretos));
  }
  if (
    activo &&
    incidencia.estado === "nuevo" &&
    incidencia.clasificacion === null &&
    ahora.getTime() - incidencia.primeraVez.getTime() > esperaMaxMs
  ) {
    anadir("sin_atender", mensajeSinAtender(incidencia, secretos));
  }
  if (incidencia.estado === "en_pr" || incidencia.estado === "observando") {
    const desde = entrada?.creadoEn ?? incidencia.actualizadaEn;
    if (ahora.getTime() - desde.getTime() > DIA_MS) {
      anadir(
        `sin_avance:${entrada?.id ?? incidencia.estado}`,
        mensajeSinAvance(incidencia, secretos),
      );
    }
  }

  const enviados = new Set(
    eventos.filter((evento) => evento.tipo === "aviso").map((evento) => evento.texto),
  );
  return avisos.filter((aviso) => !enviados.has(aviso.clave));
}

// Un aviso por hora como mucho. Entran las agrupadas de las ultimas 24 h que aun no tienen su
// marca `tope`. Se ancla en la de menor id, que guarda la reclamacion; el resto van en `cubiertas`.
function avisoTope(
  vigiladas: readonly IncidenciaVigilada[],
  ahora: Date,
): AvisoPendiente | null {
  let ultimo = -Infinity;
  for (const { eventos } of vigiladas) {
    for (const evento of eventos) {
      if (evento.tipo === "aviso" && evento.texto === CLAVE_TOPE) {
        ultimo = Math.max(ultimo, evento.creadoEn.getTime());
      }
    }
  }
  if (ahora.getTime() - ultimo <= HORA_MS) {
    return null;
  }
  const ids = vigiladas
    .filter(
      ({ incidencia, eventos }) =>
        incidencia.estado === "escalada" &&
        incidencia.resultado === RESULTADO_TOPE_HORA &&
        ahora.getTime() - incidencia.primeraVez.getTime() <= DIA_MS &&
        !eventos.some((evento) => evento.tipo === "aviso" && evento.texto === CLAVE_TOPE),
    )
    .map(({ incidencia }) => incidencia.id)
    .sort((a, b) => a - b);
  const [ancla, ...cubiertas] = ids;
  if (ancla === undefined) {
    return null;
  }
  return {
    incidenciaId: ancla,
    clave: CLAVE_TOPE,
    mensaje: mensajeTope(ids.length),
    cubiertas,
  };
}

/** Avisos que faltan por enviar, ordenados por incidencia. */
export function avisosPendientes(
  vigiladas: readonly IncidenciaVigilada[],
  opciones: OpcionesAvisos,
): AvisoPendiente[] {
  const avisos = vigiladas.flatMap((vigilada) => avisosDe(vigilada, opciones));
  const tope = avisoTope(vigiladas, opciones.ahora);
  if (tope !== null) {
    avisos.push(tope);
  }
  return avisos.sort((a, b) => a.incidenciaId - b.incidenciaId);
}

export interface DepsAvisos {
  listarVigiladas: (desde: Date) => Promise<IncidenciaVigilada[]>;
  reclamarAviso: (datos: { incidenciaId: number; clave: string }) => Promise<boolean>;
  liberarAviso: (datos: { incidenciaId: number; clave: string }) => Promise<void>;
  reclamarInforme: (id: number) => Promise<boolean>;
  restaurarInforme: (id: number) => Promise<void>;
  leerActivo: () => Promise<boolean>;
  cliente: ClienteTelegram;
  chatId: string;
  secretos: readonly string[];
  esperaMaxMs: number;
  ahora: () => Date;
  log: { error: (mensaje: string) => void };
}

interface Entrega {
  incidenciaId: number;
  mensaje: MensajeTelegram;
  reclamar: () => Promise<boolean>;
  devolver: () => Promise<void>;
}

function registrarFallo(deps: DepsAvisos, contexto: string, error: unknown): void {
  deps.log.error(`[ERROR] ${contexto}: ${describirError(error, deps.secretos)}`);
}

// Reclama y envia; si el envio falla devuelve la reclamacion para reintentar en otra vuelta.
// Devuelve true si se intento el envio.
async function entregar(deps: DepsAvisos, entrega: Entrega): Promise<boolean> {
  const contexto = `No se pudo enviar el aviso de la incidencia ${entrega.incidenciaId}`;
  try {
    if (!(await entrega.reclamar())) {
      return false;
    }
  } catch (error) {
    registrarFallo(deps, contexto, error);
    return false;
  }
  try {
    const { texto, entidades } = entrega.mensaje;
    await deps.cliente.enviarMensaje(deps.chatId, texto, undefined, entidades);
  } catch (error) {
    registrarFallo(deps, contexto, error);
    await entrega.devolver().catch((fallo: unknown) => {
      registrarFallo(deps, contexto, fallo);
    });
  }
  return true;
}

// Reclama el ancla y despues la marca de cada cubierta. Si el ancla ya estaba reclamada no
// reclama nada mas. `reclamadas` recoge solo las claves que esta llamada reclamo de verdad.
// Si una reclamacion falla, deshace las ya hechas y propaga el error.
async function reclamarConCubiertas(
  deps: DepsAvisos,
  datos: {
    incidenciaId: number;
    clave: string;
    cubiertas: readonly number[];
    reclamadas: number[];
  },
): Promise<boolean> {
  const { incidenciaId, clave, cubiertas, reclamadas } = datos;
  if (!(await deps.reclamarAviso({ incidenciaId, clave }))) {
    return false;
  }
  reclamadas.push(incidenciaId);
  try {
    for (const id of cubiertas) {
      if (await deps.reclamarAviso({ incidenciaId: id, clave })) {
        reclamadas.push(id);
      }
    }
  } catch (error) {
    await liberarTodas(deps, reclamadas, clave);
    throw error;
  }
  return true;
}

async function liberarTodas(deps: DepsAvisos, ids: readonly number[], clave: string): Promise<void> {
  await Promise.all(ids.map((id) => deps.liberarAviso({ incidenciaId: id, clave })));
}

/** Una vuelta de avisos: primero los informes y despues el resto. Nunca rechaza. */
export async function enviarAvisosIncidencias(deps: DepsAvisos): Promise<void> {
  try {
    const ahora = deps.ahora();
    const vigiladas = await deps.listarVigiladas(new Date(ahora.getTime() - VENTANA_CERRADAS_MS));
    let intentos = 0;

    for (const { incidencia } of vigiladas) {
      if (intentos >= MAX_MENSAJES_VUELTA) {
        return;
      }
      if (!incidencia.avisoPendiente) {
        continue;
      }
      const intentado = await entregar(deps, {
        incidenciaId: incidencia.id,
        mensaje: mensajeInforme(incidencia, deps.secretos),
        reclamar: () => deps.reclamarInforme(incidencia.id),
        devolver: () => deps.restaurarInforme(incidencia.id),
      });
      intentos += intentado ? 1 : 0;
    }

    const avisos = avisosPendientes(vigiladas, {
      ahora,
      esperaMaxMs: deps.esperaMaxMs,
      activo: await deps.leerActivo(),
      secretos: deps.secretos,
    });
    for (const { incidenciaId, clave, mensaje, cubiertas = [] } of avisos) {
      if (intentos >= MAX_MENSAJES_VUELTA) {
        return;
      }
      const reclamadas: number[] = [];
      const intentado = await entregar(deps, {
        incidenciaId,
        mensaje,
        reclamar: () =>
          reclamarConCubiertas(deps, { incidenciaId, clave, cubiertas, reclamadas }),
        devolver: () => liberarTodas(deps, reclamadas, clave),
      });
      intentos += intentado ? 1 : 0;
    }
  } catch (error) {
    registrarFallo(deps, "Fallo la vuelta de avisos de incidencias", error);
  }
}

const temporizadorPorDefecto: Temporizador = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (manejador) => clearTimeout(manejador as ReturnType<typeof setTimeout>),
};

export interface OpcionesVigilancia {
  vuelta: () => Promise<void>;
  intervaloMs?: number;
  temporizador?: Temporizador;
  onError: (error: unknown) => void;
}

export interface Vigilancia {
  /** Cancela la siguiente vuelta y resuelve cuando termina la que este en curso. */
  detener(): Promise<void>;
}

/** Repite `vuelta` sin solaparlas: cada una se programa al terminar la anterior. */
export function iniciarVigilancia(opciones: OpcionesVigilancia): Vigilancia {
  const intervaloMs = opciones.intervaloMs ?? INTERVALO_MS;
  const temporizador = opciones.temporizador ?? temporizadorPorDefecto;
  let detenido = false;
  let pendiente: unknown;
  let enCurso: Promise<void> = Promise.resolve();

  function armar(): void {
    pendiente = temporizador.set(() => {
      enCurso = (async () => opciones.vuelta())()
        .catch((error: unknown) => {
          opciones.onError(error);
        })
        .finally(() => {
          if (!detenido) {
            armar();
          }
        });
    }, intervaloMs);
  }

  armar();

  return {
    async detener(): Promise<void> {
      detenido = true;
      temporizador.clear(pendiente);
      await enCurso;
    },
  };
}

/** Espera maxima antes de avisar de una incidencia sin atender (INCIDENCIAS_ESPERA_MAX_MIN). */
export function leerEsperaMaxMs(
  env: Readonly<Record<string, string | undefined>>,
  log: { warn: (mensaje: string) => void },
): number {
  const valor = env.INCIDENCIAS_ESPERA_MAX_MIN;
  if (valor !== undefined) {
    if (/^[1-9][0-9]*$/.test(valor)) {
      return Number(valor) * 60_000;
    }
    log.warn(
      `[WARNING] INCIDENCIAS_ESPERA_MAX_MIN no es un entero positivo; se usan ${ESPERA_MAX_MIN_POR_DEFECTO} minutos`,
    );
  }
  return ESPERA_MAX_MIN_POR_DEFECTO * 60_000;
}
