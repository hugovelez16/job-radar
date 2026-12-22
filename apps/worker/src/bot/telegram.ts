// Cliente minimo de la API de Telegram: sendMessage, getUpdates, answerCallbackQuery y
// editMessageReplyMarkup. Sin dependencias: usa fetch.
// Seguridad: la URL contiene el token del bot, por lo que todo mensaje de error se
// sanea antes de salir de este modulo y nunca se incluye el cuerpo de la respuesta.

import type { ActualizacionTelegram } from "./autorizacion.js";
import { sanearTexto, secretosDeEntorno } from "../incidencias/sanear.js";

const API_BASE = "https://api.telegram.org";
const TIMEOUT_MS = 10_000;
// getUpdates es un sondeo largo: su tiempo de espera debe superar el timeout de Telegram.
const MARGEN_SONDEO_MS = 10_000;

export interface PeticionHttp {
  method: string;
  headers: Record<string, string>;
  body: string;
  signal?: AbortSignal;
}

export interface RespuestaHttp {
  ok: boolean;
  status: number;
  text(): Promise<string>;
}

export type FetchLike = (url: string, init: PeticionHttp) => Promise<RespuestaHttp>;

export interface BotonTelegram {
  texto: string;
  datos: string;
}

// Entidad de formato del texto; offset y length van en unidades UTF-16.
export interface EntidadTelegram {
  type: "code";
  offset: number;
  length: number;
}

export interface ClienteTelegram {
  // Devuelve el message_id del mensaje enviado, o undefined si la respuesta no lo trae.
  enviarMensaje(
    chatId: string,
    texto: string,
    botones?: BotonTelegram[],
    entidades?: EntidadTelegram[],
  ): Promise<number | undefined>;
  obtenerActualizaciones(
    offset: number,
    timeoutSegundos: number,
  ): Promise<ActualizacionTelegram[]>;
  responderCallback(callbackId: string, texto: string): Promise<void>;
  quitarBotones(chatId: string, mensajeId: number): Promise<void>;
}

export interface OpcionesClienteTelegram {
  token: string;
  fetch?: FetchLike;
}

const fetchPorDefecto: FetchLike = async (url, init) => {
  const respuesta = await fetch(url, init);
  return {
    ok: respuesta.ok,
    status: respuesta.status,
    text: () => respuesta.text(),
  };
};

// Oculta el token del bot y los secretos del entorno. Un token vacio se ignora.
function sanear(mensaje: string, token: string): string {
  return sanearTexto(mensaje, [...secretosDeEntorno(process.env), token]);
}

function mensajeDe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// Error de un metodo con el mensaje saneado. No se encadena `cause` con el error
// original: su mensaje puede contener la URL con el token.
function errorSaneado(prefijo: string, error: unknown, token: string): Error {
  return new Error(`${prefijo} ${sanear(mensajeDe(error), token)}`);
}

// message_id de la respuesta de sendMessage. Un cuerpo inesperado no es un error: el
// mensaje ya se envio, solo se pierde el identificador.
function idDeMensaje(cuerpo: string): number | undefined {
  try {
    const datos: unknown = JSON.parse(cuerpo);
    if (typeof datos !== "object" || datos === null || !("result" in datos)) {
      return undefined;
    }
    const resultado = datos.result;
    if (typeof resultado !== "object" || resultado === null || !("message_id" in resultado)) {
      return undefined;
    }
    const id = resultado.message_id;
    return typeof id === "number" && Number.isSafeInteger(id) && id > 0 ? id : undefined;
  } catch {
    return undefined;
  }
}

export function crearClienteTelegram(opciones: OpcionesClienteTelegram): ClienteTelegram {
  const { token } = opciones;
  const fetchImpl = opciones.fetch ?? fetchPorDefecto;

  // Llamada a un metodo de la API. Devuelve el cuerpo de una respuesta correcta; los
  // errores llevan el metodo y el status, nunca el token ni el cuerpo de la respuesta.
  async function llamarApi(
    metodo: string,
    cuerpo: Record<string, unknown>,
    timeoutMs: number,
  ): Promise<string> {
    const prefijo = `[ERROR] Telegram ${metodo} fallo:`;
    let respuesta: RespuestaHttp;
    try {
      respuesta = await fetchImpl(`${API_BASE}/bot${token}/${metodo}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(cuerpo),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw errorSaneado(prefijo, error, token);
    }

    if (!respuesta.ok) {
      // Se descarta el cuerpo para liberar la conexion; no se incluye en el error.
      await respuesta.text().catch(() => undefined);
      throw new Error(`${prefijo} HTTP ${respuesta.status}`);
    }
    try {
      return await respuesta.text();
    } catch (error) {
      throw errorSaneado(prefijo, error, token);
    }
  }

  return {
    async enviarMensaje(chatId, texto, botones, entidades) {
      const cuerpo: Record<string, unknown> = {
        chat_id: chatId,
        text: texto,
        disable_web_page_preview: true,
      };
      if (entidades !== undefined && entidades.length > 0) {
        cuerpo.entities = entidades;
      }
      if (botones !== undefined) {
        cuerpo.reply_markup = {
          inline_keyboard: [
            botones.map((boton) => ({ text: boton.texto, callback_data: boton.datos })),
          ],
        };
      }
      const respuesta = await llamarApi("sendMessage", cuerpo, TIMEOUT_MS);
      return idDeMensaje(respuesta);
    },

    async obtenerActualizaciones(offset, timeoutSegundos) {
      const texto = await llamarApi(
        "getUpdates",
        { offset, timeout: timeoutSegundos, allowed_updates: ["callback_query", "message"] },
        timeoutSegundos * 1000 + MARGEN_SONDEO_MS,
      );
      const prefijo = "[ERROR] Telegram getUpdates fallo:";
      let datos: unknown;
      try {
        datos = JSON.parse(texto);
      } catch {
        throw new Error(`${prefijo} respuesta no valida`);
      }
      const resultado =
        typeof datos === "object" && datos !== null && "result" in datos ? datos.result : undefined;
      if (!Array.isArray(resultado)) {
        throw new Error(`${prefijo} respuesta no valida`);
      }
      return resultado as ActualizacionTelegram[];
    },

    async responderCallback(callbackId, texto) {
      await llamarApi(
        "answerCallbackQuery",
        { callback_query_id: callbackId, text: texto },
        TIMEOUT_MS,
      );
    },

    async quitarBotones(chatId, mensajeId) {
      await llamarApi(
        "editMessageReplyMarkup",
        { chat_id: chatId, message_id: mensajeId, reply_markup: { inline_keyboard: [] } },
        TIMEOUT_MS,
      );
    },
  };
}
