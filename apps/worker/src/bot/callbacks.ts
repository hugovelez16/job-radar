// Botones de estado de las ofertas en Telegram. El callback_data tiene el formato
// "est:<ofertaId>:<i|a|d>" (64 bytes como mucho, limite de Telegram) y se valida antes
// de tocar la BD: cualquier dato manipulado se responde sin efectos.

import type { EstadoAccion } from "@job-radar/db";
import { esChatAutorizado, type ActualizacionTelegram } from "./autorizacion.js";
import type { ClienteTelegram } from "./telegram.js";

const MAX_BYTES_DATOS = 64;
const FORMATO_DATOS = /^est:([1-9][0-9]*):([iad])$/;

const CODIGO_POR_ESTADO: Record<EstadoAccion, "i" | "a" | "d"> = {
  interesa: "i",
  aplicada: "a",
  descartada: "d",
};

const ESTADO_POR_CODIGO: Record<"i" | "a" | "d", EstadoAccion> = {
  i: "interesa",
  a: "aplicada",
  d: "descartada",
};

const ETIQUETA_ESTADO: Record<EstadoAccion, string> = {
  interesa: "Interesa",
  aplicada: "Aplicada",
  descartada: "Descartada",
};

export interface DatosCallback {
  ofertaId: number;
  estado: EstadoAccion;
}

export interface DepsCallback {
  cliente: ClienteTelegram;
  chatId: string;
  actualizarEstado: (ofertaId: number, estado: EstadoAccion) => Promise<boolean>;
}

export type ResultadoCallback = "ignorada" | "invalida" | "inexistente" | "actualizada";

export function datosBoton(ofertaId: number, estado: EstadoAccion): string {
  return `est:${ofertaId}:${CODIGO_POR_ESTADO[estado]}`;
}

/**
 * Interpreta el callback_data de un boton. Devuelve null si el formato no es valido,
 * si el id no es un entero positivo seguro, si la accion es desconocida o si los
 * datos superan 64 bytes.
 */
export function parsearCallback(datos: string | undefined): DatosCallback | null {
  if (datos === undefined || Buffer.byteLength(datos, "utf8") > MAX_BYTES_DATOS) {
    return null;
  }
  const coincidencia = FORMATO_DATOS.exec(datos);
  if (coincidencia === null) {
    return null;
  }
  const ofertaId = Number(coincidencia[1]);
  if (!Number.isSafeInteger(ofertaId) || ofertaId <= 0) {
    return null;
  }
  const codigo = coincidencia[2] as "i" | "a" | "d";
  return { ofertaId, estado: ESTADO_POR_CODIGO[codigo] };
}

/**
 * Procesa una actualizacion de Telegram. Solo atiende callback_query del chat
 * autorizado: la guarda de chat se evalua antes que cualquier otra cosa.
 * Un error de la BD o de la API se propaga al llamador.
 */
export async function procesarActualizacion(
  actualizacion: ActualizacionTelegram,
  deps: DepsCallback,
): Promise<ResultadoCallback> {
  const callback = actualizacion.callback_query;
  const mensaje = callback?.message;
  if (callback === undefined || mensaje === undefined) {
    return "ignorada";
  }
  if (!esChatAutorizado(actualizacion, deps.chatId)) {
    return "ignorada";
  }

  const datos = parsearCallback(callback.data);
  if (datos === null) {
    await deps.cliente.responderCallback(callback.id, "Accion no valida");
    return "invalida";
  }

  const actualizada = await deps.actualizarEstado(datos.ofertaId, datos.estado);
  if (!actualizada) {
    await deps.cliente.responderCallback(callback.id, "Oferta no encontrada");
    return "inexistente";
  }

  await deps.cliente.responderCallback(callback.id, `Estado: ${ETIQUETA_ESTADO[datos.estado]}`);
  await deps.cliente.quitarBotones(deps.chatId, mensaje.message_id);
  return "actualizada";
}
