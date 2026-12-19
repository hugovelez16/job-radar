// Bucle de recepcion de callback_query de Telegram (sondeo largo con getUpdates).
// Se ejecuta en el mismo proceso que el worker; detener() corta el bucle sin dejar
// una actualizacion a medias.

import type { ActualizacionTelegram } from "./autorizacion.js";
import { procesarActualizacion, type DepsCallback } from "./callbacks.js";
import type { ClienteTelegram } from "./telegram.js";

const TIMEOUT_SONDEO_SEGUNDOS = 30;
const PAUSA_TRAS_ERROR_MS = 5000;

export interface OpcionesEscucha {
  cliente: ClienteTelegram;
  chatId: string;
  actualizarEstado: DepsCallback["actualizarEstado"];
  actualizarEmpresa: DepsCallback["actualizarEmpresa"];
  onError: (error: unknown) => void;
  // Se llama cuando un sondeo vuelve a funcionar tras haber fallado.
  onRecuperada?: () => void;
  esperar?: (ms: number) => Promise<void>;
  timeoutSegundos?: number;
}

export interface Escucha {
  /** Pide la parada y resuelve cuando el bucle ha terminado. */
  detener(): Promise<void>;
}

function esperarPorDefecto(ms: number): Promise<void> {
  return new Promise((resolver) => setTimeout(resolver, ms));
}

export function iniciarEscucha(opciones: OpcionesEscucha): Escucha {
  const { cliente, chatId, actualizarEstado, actualizarEmpresa, onError } = opciones;
  const esperar = opciones.esperar ?? esperarPorDefecto;
  const timeoutSegundos = opciones.timeoutSegundos ?? TIMEOUT_SONDEO_SEGUNDOS;
  const deps: DepsCallback = { cliente, chatId, actualizarEstado, actualizarEmpresa };

  let detenido = false;
  let offset = 0;
  let fallando = false;

  const bucle = async (): Promise<void> => {
    while (!detenido) {
      let actualizaciones: ActualizacionTelegram[];
      try {
        actualizaciones = await cliente.obtenerActualizaciones(offset, timeoutSegundos);
      } catch (error) {
        fallando = true;
        onError(error);
        // Tras un fallo se espera antes de reintentar, con el mismo offset.
        if (!detenido) {
          await esperar(PAUSA_TRAS_ERROR_MS);
        }
        continue;
      }
      if (fallando) {
        fallando = false;
        opciones.onRecuperada?.();
      }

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
