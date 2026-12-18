// Envio del resumen de ofertas nuevas por Telegram.

import type { ConfigBot } from "./bot/config.js";
import { enviarResumen } from "./bot/enviar-resumen.js";
import type { OfertaResumen } from "./bot/resumen.js";
import { crearClienteTelegram, type ClienteTelegram } from "./bot/telegram.js";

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
