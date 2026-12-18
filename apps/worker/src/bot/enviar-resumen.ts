import type { ClienteTelegram } from "./telegram.js";
import { dividirResumen, type OfertaResumen } from "./resumen.js";

export type OpcionSinOfertas = "mensaje" | "ninguno";

export const TEXTO_SIN_OFERTAS = "Sin ofertas nuevas.";

export interface OpcionesEnviarResumen {
  cliente: ClienteTelegram;
  chatId: string;
  webBaseUrl: string;
  ofertas: OfertaResumen[];
  sinOfertas: OpcionSinOfertas;
}

export interface ResultadoEnviarResumen {
  mensajes: number;
}

/**
 * Envia el resumen de ofertas nuevas al chat indicado, en orden. Si no hay ofertas,
 * envia un aviso o no envia nada segun `sinOfertas`. Un error de envio se propaga
 * tal cual y corta el resto de partes.
 */
export async function enviarResumen(
  opciones: OpcionesEnviarResumen,
): Promise<ResultadoEnviarResumen> {
  const { cliente, chatId, webBaseUrl, ofertas, sinOfertas } = opciones;

  if (ofertas.length === 0) {
    if (sinOfertas === "ninguno") {
      return { mensajes: 0 };
    }
    await cliente.enviarMensaje(chatId, TEXTO_SIN_OFERTAS);
    return { mensajes: 1 };
  }

  const partes = dividirResumen(ofertas, webBaseUrl);
  for (const parte of partes) {
    await cliente.enviarMensaje(chatId, parte);
  }
  return { mensajes: partes.length };
}
