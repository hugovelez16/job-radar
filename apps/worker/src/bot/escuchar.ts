// Bucle de recepcion de callback_query y mensajes de texto de Telegram (sondeo largo con getUpdates).
// Se ejecuta en el mismo proceso que el worker; detener() corta el bucle sin dejar
// una actualizacion a medias.
//
// Los fallos de sondeo se registran en cada intento (onError). El aviso de fallo
// persistente solo se emite tras varios fallos seguidos durante un tiempo minimo,
// para no avisar por fallos transitorios. Un conflicto 409 (otro proceso sondea
// con el mismo token) usa una pausa mas larga para no competir con ese proceso.

import type { ActualizacionTelegram } from "./autorizacion.js";
import { procesarActualizacion, type DepsCallback } from "./callbacks.js";
import type { ClienteTelegram } from "./telegram.js";

const TIMEOUT_SONDEO_SEGUNDOS = 30;
const PAUSA_TRAS_ERROR_MS = 5000;
const PAUSA_CONFLICTO_MS = 15000;
const FALLOS_SEGUIDOS_PERSISTENTE = 3;
const TIEMPO_PERSISTENTE_MS = 120000;

export interface OpcionesEscucha {
  cliente: ClienteTelegram;
  chatId: string;
  actualizarEstado: DepsCallback["actualizarEstado"];
  actualizarEmpresa: DepsCallback["actualizarEmpresa"];
  // Gestor de candidaturas por correo; ausente si la funcion esta desactivada.
  candidaturas?: DepsCallback["candidaturas"];
  // Comandos de incidencias.
  incidencias?: DepsCallback["incidencias"];
  onError: (error: unknown) => void;
  // Se llama una vez por racha de fallos seguidos que supera el umbral de persistencia.
  onFalloPersistente?: (error: unknown) => void;
  // Se llama cuando un sondeo vuelve a funcionar tras una racha que genero aviso persistente.
  onRecuperada?: () => void;
  esperar?: (ms: number) => Promise<void>;
  timeoutSegundos?: number;
  // Reloj en milisegundos para medir la duracion de la racha de fallos.
  ahora?: () => number;
}

export interface Escucha {
  /** Pide la parada y resuelve cuando el bucle ha terminado. */
  detener(): Promise<void>;
}

function esperarPorDefecto(ms: number): Promise<void> {
  return new Promise((resolver) => setTimeout(resolver, ms));
}

function esConflicto409(error: unknown): boolean {
  return error instanceof Error && error.message.includes("HTTP 409");
}

export function iniciarEscucha(opciones: OpcionesEscucha): Escucha {
  const { cliente, chatId, actualizarEstado, actualizarEmpresa, onError } = opciones;
  const esperar = opciones.esperar ?? esperarPorDefecto;
  const ahora = opciones.ahora ?? Date.now;
  const timeoutSegundos = opciones.timeoutSegundos ?? TIMEOUT_SONDEO_SEGUNDOS;
  const deps: DepsCallback = {
    cliente,
    chatId,
    actualizarEstado,
    actualizarEmpresa,
    candidaturas: opciones.candidaturas,
    incidencias: opciones.incidencias,
  };

  let detenido = false;
  let offset = 0;
  // Racha de fallos de sondeo en curso.
  let fallosSeguidos = 0;
  let primerFallo: number | null = null;
  let avisado = false;

  const bucle = async (): Promise<void> => {
    while (!detenido) {
      let actualizaciones: ActualizacionTelegram[];
      try {
        actualizaciones = await cliente.obtenerActualizaciones(offset, timeoutSegundos);
      } catch (error) {
        fallosSeguidos += 1;
        primerFallo ??= ahora();
        onError(error);
        if (
          !avisado &&
          fallosSeguidos >= FALLOS_SEGUIDOS_PERSISTENTE &&
          ahora() - primerFallo >= TIEMPO_PERSISTENTE_MS
        ) {
          avisado = true;
          opciones.onFalloPersistente?.(error);
        }
        // Tras un fallo se espera antes de reintentar, con el mismo offset.
        // Un 409 indica otro sondeo activo con el mismo token: se espera mas.
        if (!detenido) {
          await esperar(esConflicto409(error) ? PAUSA_CONFLICTO_MS : PAUSA_TRAS_ERROR_MS);
        }
        continue;
      }
      if (avisado) {
        opciones.onRecuperada?.();
      }
      fallosSeguidos = 0;
      primerFallo = null;
      avisado = false;

      for (const actualizacion of actualizaciones) {
        try {
          await procesarActualizacion(actualizacion, deps);
        } catch (error) {
          onError(error);
        }
        // El offset avanza aunque la actualizacion haya fallado, para no repetirla.
        offset = actualizacion.update_id + 1;
      }
    }
  };

  const fin = bucle();

  return {
    async detener(): Promise<void> {
      detenido = true;
      await fin;
    },
  };
}
