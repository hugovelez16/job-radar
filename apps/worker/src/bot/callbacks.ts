// Botones de Telegram. Dos familias de callback_data (64 bytes como mucho, limite de
// Telegram), validadas antes de tocar la BD: cualquier dato manipulado se responde sin
// efectos.
//   - Ofertas: "est:<ofertaId>:<i|a|d>" (estado de la oferta).
//   - Empresas: "emp:<empresaId>:<a|d>" (aprobar o descartar una empresa candidata).
//   - Candidaturas: "cand:<ofertaId>:<p|s|e|d>" (preparar, enviar, editar o descartar).
//     Enviar lleva ademas la version del borrador: "cand:<ofertaId>:s:<version>". Solo esa
//     accion admite sufijo; "cand:<ofertaId>:s" (sin version) se acepta y la version es 0.
// Ademas, un mensaje de texto del chat autorizado se pasa al gestor de candidaturas, que
// decide si hay una edicion pendiente. Antes se separan los comandos de incidencias, que
// exigen tambien que el remitente sea el propietario.

import type { EstadoAccion } from "@job-radar/db";
import { interpretarComando } from "../incidencias/comandos.js";
import {
  esChatAutorizado,
  esRemitenteAutorizado,
  type ActualizacionTelegram,
} from "./autorizacion.js";
import type { ClienteTelegram } from "./telegram.js";

const MAX_BYTES_DATOS = 64;
// Telegram limita el texto de answerCallbackQuery a 200 caracteres.
const MAX_TEXTO_RESPUESTA = 200;
const FORMATO_DATOS = /^est:([1-9][0-9]*):([iad])$/;
const FORMATO_DATOS_EMPRESA = /^emp:([1-9][0-9]*):([ad])$/;
const FORMATO_DATOS_CANDIDATURA = /^cand:([1-9][0-9]*):([psed])(?::([1-9][0-9]*))?$/;
const PREFIJO_EMPRESA = "emp:";
const PREFIJO_CANDIDATURA = "cand:";

export type AccionCandidatura = "preparar" | "enviar" | "editar" | "descartar";
export type ResultadoTextoCandidatura = "sin_edicion" | "aplicado" | "rechazado";

const CODIGO_POR_ACCION_CANDIDATURA: Record<AccionCandidatura, "p" | "s" | "e" | "d"> = {
  preparar: "p",
  enviar: "s",
  editar: "e",
  descartar: "d",
};

const ACCION_POR_CODIGO_CANDIDATURA: Record<"p" | "s" | "e" | "d", AccionCandidatura> = {
  p: "preparar",
  s: "enviar",
  e: "editar",
  d: "descartar",
};

// Acciones del flujo de candidatura por correo. Cada una devuelve el texto de respuesta
// del callback. Las implementa el gestor de applications/candidaturas.ts.
export interface AccionesCandidatura {
  preparar(ofertaId: number, mensajeIdOrigen?: number): Promise<string>;
  enviar(ofertaId: number, version: number): Promise<string>;
  editar(ofertaId: number): Promise<string>;
  descartar(ofertaId: number): Promise<string>;
  recibirTexto(texto: string): Promise<ResultadoTextoCandidatura>;
}

export interface DatosCallbackCandidatura {
  ofertaId: number;
  accion: AccionCandidatura;
  // Solo en Enviar con sufijo de version. Ausente en el formato sin version.
  version?: number;
}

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
  // Ausente cuando el envio de candidaturas esta desactivado.
  candidaturas?: AccionesCandidatura | undefined;
  // Comandos /incidencias y /incidencia.
  incidencias?: { atender(texto: string): Promise<boolean> } | undefined;
}

export type ResultadoCallback =
  | "ignorada"
  | "invalida"
  | "inexistente"
  | "actualizada"
  | "texto";

export function datosBoton(ofertaId: number, estado: EstadoAccion): string {
  return `est:${ofertaId}:${CODIGO_POR_ESTADO[estado]}`;
}

export function datosBotonEmpresa(empresaId: number, accion: AccionEmpresa): string {
  return `emp:${empresaId}:${CODIGO_POR_ACCION_EMPRESA[accion]}`;
}

/**
 * Codifica un boton de candidatura. La version solo se anade a Enviar; para el resto de
 * acciones se ignora.
 */
export function datosBotonCandidatura(
  ofertaId: number,
  accion: AccionCandidatura,
  version?: number,
): string {
  const base = `cand:${ofertaId}:${CODIGO_POR_ACCION_CANDIDATURA[accion]}`;
  if (accion === "enviar" && version !== undefined) {
    return `${base}:${version}`;
  }
  return base;
}

/**
 * Interpreta el callback_data de un boton de candidatura. Mismas reglas que parsearCallback:
 * null ante formato invalido, id no entero positivo seguro o mas de 64 bytes. Ademas, la
 * version (solo en Enviar) debe ser un entero positivo seguro sin ceros a la izquierda.
 */
export function parsearCallbackCandidatura(
  datos: string | undefined,
): DatosCallbackCandidatura | null {
  if (datos === undefined || Buffer.byteLength(datos, "utf8") > MAX_BYTES_DATOS) {
    return null;
  }
  const coincidencia = FORMATO_DATOS_CANDIDATURA.exec(datos);
  if (coincidencia === null) {
    return null;
  }
  const ofertaId = Number(coincidencia[1]);
  if (!Number.isSafeInteger(ofertaId) || ofertaId <= 0) {
    return null;
  }
  const codigo = coincidencia[2] as "p" | "s" | "e" | "d";
  const sufijo = coincidencia[3];
  if (sufijo === undefined) {
    return { ofertaId, accion: ACCION_POR_CODIGO_CANDIDATURA[codigo] };
  }
  const version = Number(sufijo);
  if (codigo !== "s" || !Number.isSafeInteger(version)) {
    return null;
  }
  return { ofertaId, accion: ACCION_POR_CODIGO_CANDIDATURA[codigo], version };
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

async function procesarCandidatura(
  callbackId: string,
  mensajeId: number,
  datos: string | undefined,
  deps: DepsCallback,
): Promise<ResultadoCallback> {
  const candidatura = parsearCallbackCandidatura(datos);
  if (candidatura === null) {
    await deps.cliente.responderCallback(callbackId, "Accion no valida");
    return "invalida";
  }
  const gestor = deps.candidaturas;
  if (gestor === undefined) {
    await deps.cliente.responderCallback(callbackId, "Envio de candidaturas no disponible");
    return "invalida";
  }

  let texto: string;
  switch (candidatura.accion) {
    case "preparar":
      texto = await gestor.preparar(candidatura.ofertaId, mensajeId);
      break;
    case "enviar":
      texto = await gestor.enviar(candidatura.ofertaId, candidatura.version ?? 0);
      break;
    case "editar":
      texto = await gestor.editar(candidatura.ofertaId);
      break;
    case "descartar":
      texto = await gestor.descartar(candidatura.ofertaId);
      break;
  }
  await deps.cliente.responderCallback(callbackId, texto.slice(0, MAX_TEXTO_RESPUESTA));
  return "actualizada";
}

/**
 * Procesa una actualizacion de Telegram. Solo atiende callback_query y mensajes de texto
 * del chat autorizado: la guarda de chat se evalua antes que cualquier otra cosa.
 * Un error de la BD o de la API se propaga al llamador.
 */
export async function procesarActualizacion(
  actualizacion: ActualizacionTelegram,
  deps: DepsCallback,
): Promise<ResultadoCallback> {
  const callback = actualizacion.callback_query;
  const mensaje = callback?.message;

  if (callback === undefined) {
    const texto = actualizacion.message?.text;
    // Un comando de incidencias nunca llega a la edicion de candidaturas.
    if (texto !== undefined && interpretarComando(texto) !== null) {
      if (deps.incidencias === undefined || !esRemitenteAutorizado(actualizacion, deps.chatId)) {
        return "ignorada";
      }
      await deps.incidencias.atender(texto);
      return "texto";
    }
    if (
      texto === undefined ||
      deps.candidaturas === undefined ||
      !esChatAutorizado(actualizacion, deps.chatId)
    ) {
      return "ignorada";
    }
    await deps.candidaturas.recibirTexto(texto);
    return "texto";
  }
  if (mensaje === undefined) {
    return "ignorada";
  }
  if (!esChatAutorizado(actualizacion, deps.chatId)) {
    return "ignorada";
  }

  if (callback.data?.startsWith(PREFIJO_EMPRESA)) {
    return procesarEmpresa(callback.id, mensaje.message_id, callback.data, deps);
  }
  if (callback.data?.startsWith(PREFIJO_CANDIDATURA)) {
    return procesarCandidatura(callback.id, mensaje.message_id, callback.data, deps);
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
