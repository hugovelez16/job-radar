import type { BotonTelegram, ClienteTelegram } from "./telegram.js";
import { datosBoton, datosBotonCandidatura } from "./callbacks.js";
import {
  cabeceraResumen,
  formatearOferta,
  ordenarParaResumen,
  type OfertaResumen,
} from "./resumen.js";

export type OpcionSinOfertas = "mensaje" | "ninguno";

export const TEXTO_SIN_OFERTAS = "Sin ofertas nuevas.";

export interface OpcionesEnviarResumen {
  cliente: ClienteTelegram;
  chatId: string;
  webBaseUrl: string;
  ofertas: OfertaResumen[];
  sinOfertas: OpcionSinOfertas;
  umbral: number;
}

export interface ResultadoEnviarResumen {
  mensajes: number;
}

function botonesDeOferta(ofertaId: number, puedeCandidatar: boolean): BotonTelegram[] {
  const botones: BotonTelegram[] = [
    { texto: "Interesa", datos: datosBoton(ofertaId, "interesa") },
    { texto: "Aplicada", datos: datosBoton(ofertaId, "aplicada") },
    { texto: "Descartar", datos: datosBoton(ofertaId, "descartada") },
  ];
  if (puedeCandidatar) {
    botones.push({
      texto: "Preparar candidatura",
      datos: datosBotonCandidatura(ofertaId, "preparar"),
    });
  }
  return botones;
}

/**
 * Envia el resumen de ofertas nuevas al chat indicado: una cabecera sin botones y
 * despues un mensaje por oferta, con las destacadas primero y botones de estado.
 * Si no hay ofertas, envia un aviso o no envia nada segun `sinOfertas`. Un error de
 * envio se propaga tal cual y corta el resto de mensajes.
 */
export async function enviarResumen(
  opciones: OpcionesEnviarResumen,
): Promise<ResultadoEnviarResumen> {
  const { cliente, chatId, webBaseUrl, ofertas, sinOfertas, umbral } = opciones;

  if (ofertas.length === 0) {
    if (sinOfertas === "ninguno") {
      return { mensajes: 0 };
    }
    await cliente.enviarMensaje(chatId, TEXTO_SIN_OFERTAS);
    return { mensajes: 1 };
  }

  await cliente.enviarMensaje(chatId, cabeceraResumen(ofertas, umbral));
  const ordenadas = ordenarParaResumen(ofertas, umbral);
  for (const oferta of ordenadas) {
    await cliente.enviarMensaje(
      chatId,
      formatearOferta(oferta, webBaseUrl, umbral),
      botonesDeOferta(oferta.id, oferta.puedeCandidatar),
    );
  }
  return { mensajes: ordenadas.length + 1 };
}
