// Botones de Telegram. Dos familias de callback_data (64 bytes como mucho, limite de
// Telegram), validadas antes de tocar la BD: cualquier dato manipulado se responde sin
// efectos.
//   - Ofertas: "est:<ofertaId>:<i|a|d>" (estado de la oferta).
//   - Empresas: "emp:<empresaId>:<a|d>" (aprobar o descartar una empresa candidata).

import type { EstadoAccion } from "@job-radar/db";
import { esChatAutorizado, type ActualizacionTelegram } from "./autorizacion.js";
import type { ClienteTelegram } from "./telegram.js";

const MAX_BYTES_DATOS = 64;
const FORMATO_DATOS = /^est:([1-9][0-9]*):([iad])$/;
const FORMATO_DATOS_EMPRESA = /^emp:([1-9][0-9]*):([ad])$/;
const PREFIJO_EMPRESA = "emp:";

export type AccionEmpresa = "aprobar" | "descartar";
export type EstadoEmpresaDecidido = "aprobada" | "descartada";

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

const CODIGO_POR_ACCION_EMPRESA: Record<AccionEmpresa, "a" | "d"> = {
  aprobar: "a",
  descartar: "d",
};

const ACCION_POR_CODIGO_EMPRESA: Record<"a" | "d", AccionEmpresa> = {
  a: "aprobar",
  d: "descartar",
};

const ESTADO_POR_ACCION_EMPRESA: Record<AccionEmpresa, EstadoEmpresaDecidido> = {
  aprobar: "aprobada",
  descartar: "descartada",
};

const TEXTO_EMPRESA: Record<EstadoEmpresaDecidido, string> = {
  aprobada: "Empresa aprobada",
  descartada: "Empresa descartada",
};

export interface DatosCallback {
  ofertaId: number;
  estado: EstadoAccion;
}

export interface DatosCallbackEmpresa {
  empresaId: number;
  accion: AccionEmpresa;
}

export interface DepsCallback {
  cliente: ClienteTelegram;
  chatId: string;
  actualizarEstado: (ofertaId: number, estado: EstadoAccion) => Promise<boolean>;
  actualizarEmpresa: (empresaId: number, estado: EstadoEmpresaDecidido) => Promise<boolean>;
}

export type ResultadoCallback = "ignorada" | "invalida" | "inexistente" | "actualizada";

export function datosBoton(ofertaId: number, estado: EstadoAccion): string {
  return `est:${ofertaId}:${CODIGO_POR_ESTADO[estado]}`;
}

export function datosBotonEmpresa(empresaId: number, accion: AccionEmpresa): string {
  return `emp:${empresaId}:${CODIGO_POR_ACCION_EMPRESA[accion]}`;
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
 * Interpreta el callback_data de un boton de empresa. Mismas reglas que parsearCallback:
 * null ante formato invalido, id no entero positivo seguro o mas de 64 bytes.
 */
export function parsearCallbackEmpresa(datos: string | undefined): DatosCallbackEmpresa | null {
  if (datos === undefined || Buffer.byteLength(datos, "utf8") > MAX_BYTES_DATOS) {
    return null;
  }
  const coincidencia = FORMATO_DATOS_EMPRESA.exec(datos);
  if (coincidencia === null) {
    return null;
  }
  const empresaId = Number(coincidencia[1]);
  if (!Number.isSafeInteger(empresaId) || empresaId <= 0) {
    return null;
  }
  const codigo = coincidencia[2] as "a" | "d";
  return { empresaId, accion: ACCION_POR_CODIGO_EMPRESA[codigo] };
}

async function procesarEmpresa(
  callbackId: string,
  mensajeId: number,
  datos: string | undefined,
  deps: DepsCallback,
): Promise<ResultadoCallback> {
  const empresa = parsearCallbackEmpresa(datos);
  if (empresa === null) {
    await deps.cliente.responderCallback(callbackId, "Accion no valida");
    return "invalida";
  }

  const estado = ESTADO_POR_ACCION_EMPRESA[empresa.accion];
  const actualizada = await deps.actualizarEmpresa(empresa.empresaId, estado);
  if (!actualizada) {
    await deps.cliente.responderCallback(callbackId, "Empresa no disponible");
    return "inexistente";
  }

  await deps.cliente.responderCallback(callbackId, TEXTO_EMPRESA[estado]);
  await deps.cliente.quitarBotones(deps.chatId, mensajeId);
  return "actualizada";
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

  if (callback.data?.startsWith(PREFIJO_EMPRESA)) {
    return procesarEmpresa(callback.id, mensaje.message_id, callback.data, deps);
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
