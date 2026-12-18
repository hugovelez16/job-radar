// Envio de las empresas candidatas recien descubiertas al chat de Telegram, con botones
// para aprobarlas o descartarlas.

import { datosBotonEmpresa } from "./callbacks.js";
import type { BotonTelegram, ClienteTelegram } from "./telegram.js";

export interface CandidataMensaje {
  id: number;
  nombre: string;
  urlEmpleo: string | null;
  ats: string | null;
}

export interface OpcionesEnviarCandidatas {
  cliente: ClienteTelegram;
  chatId: string;
  candidatas: CandidataMensaje[];
}

export interface ResultadoEnviarCandidatas {
  mensajes: number;
}

export function formatearCandidata(candidata: CandidataMensaje): string {
  const url = candidata.urlEmpleo ?? "sin URL";
  const ats = candidata.ats ?? "ATS no detectado";
  return [`Empresa candidata: ${candidata.nombre}`, `URL de empleo: ${url}`, `ATS: ${ats}`].join(
    "\n",
  );
}

function botonesDeCandidata(empresaId: number): BotonTelegram[] {
  return [
    { texto: "Aprobar", datos: datosBotonEmpresa(empresaId, "aprobar") },
    { texto: "Descartar", datos: datosBotonEmpresa(empresaId, "descartar") },
  ];
}

/**
 * Envia un mensaje por empresa candidata, con sus botones. Una lista vacia no envia
 * nada. Un error de envio se propaga tal cual y corta el resto de mensajes.
 */
export async function enviarCandidatas(
  opciones: OpcionesEnviarCandidatas,
): Promise<ResultadoEnviarCandidatas> {
  const { cliente, chatId, candidatas } = opciones;
  for (const candidata of candidatas) {
    await cliente.enviarMensaje(chatId, formatearCandidata(candidata), botonesDeCandidata(candidata.id));
  }
  return { mensajes: candidatas.length };
}
