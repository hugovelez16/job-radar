// Envio del resumen de ofertas nuevas por Telegram.

import { extraerCorreoContacto } from "./applications/contacto.js";
import type { ConfigBot } from "./bot/config.js";
import { enviarResumen } from "./bot/enviar-resumen.js";
import type { OfertaResumen } from "./bot/resumen.js";
import { crearClienteTelegram, type ClienteTelegram } from "./bot/telegram.js";

/**
 * Completa las ofertas del resumen con `puedeCandidatar`: la funcion de candidaturas esta
 * activa y el texto de la oferta publica un unico correo de contacto. Con la funcion
 * desactivada no consulta ningun texto.
 */
export async function conPuedeCandidatar(
  ofertas: Omit<OfertaResumen, "puedeCandidatar">[],
  activa: boolean,
  obtenerTexto: (ofertaId: number) => Promise<string | null>,
): Promise<OfertaResumen[]> {
  const resultado: OfertaResumen[] = [];
  for (const oferta of ofertas) {
    let puedeCandidatar = false;
    if (activa) {
      const texto = await obtenerTexto(oferta.id);
      puedeCandidatar = texto !== null && extraerCorreoContacto(texto) !== null;
    }
    resultado.push({ ...oferta, puedeCandidatar });
  }
  return resultado;
}

export interface DependenciasResumenDiario {
  configBot: ConfigBot;
  listarOfertasNuevasDesde: (desde: Date) => Promise<OfertaResumen[]>;
  crearCliente?: (token: string) => ClienteTelegram;
  log?: { error(mensaje: string): void };
}

// Oculta el token del bot si aparece en un mensaje de error.
function sanearToken(mensaje: string, token: string): string {
  return token === "" ? mensaje : mensaje.split(token).join("***");
}

/**
 * Envia el resumen de las ofertas nuevas desde `inicio`. Nunca lanza: un fallo se
 * registra con el token saneado y no interrumpe al llamador.
 */
export async function enviarResumenDiario(
  deps: DependenciasResumenDiario,
  inicio: Date,
): Promise<void> {
  const { configBot } = deps;
  const crearCliente = deps.crearCliente ?? ((token: string) => crearClienteTelegram({ token }));
  const log = deps.log ?? { error: (mensaje: string) => console.error(mensaje) };
  try {
    const cliente = crearCliente(configBot.token);
    const ofertas = await deps.listarOfertasNuevasDesde(inicio);
    await enviarResumen({
      cliente,
      chatId: configBot.chatId,
      webBaseUrl: configBot.webBaseUrl,
      ofertas,
      sinOfertas: configBot.sinOfertas,
      umbral: configBot.umbralDestacada,
    });
  } catch (error) {
    const mensaje = error instanceof Error ? error.message : String(error);
    log.error(
      `[ERROR] No se pudo enviar el resumen de Telegram: ${sanearToken(mensaje, configBot.token)}`,
    );
  }
}
