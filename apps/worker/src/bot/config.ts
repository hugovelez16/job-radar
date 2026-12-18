import type { OpcionSinOfertas } from "./enviar-resumen.js";

export interface ConfigBot {
  token: string;
  chatId: string;
  webBaseUrl: string;
  sinOfertas: OpcionSinOfertas;
}

type Entorno = Readonly<Record<string, string | undefined>>;

const SIN_OFERTAS_POR_DEFECTO: OpcionSinOfertas = "mensaje";

function esSinOfertas(valor: string): valor is OpcionSinOfertas {
  return valor === "mensaje" || valor === "ninguno";
}

/**
 * Lee la configuracion del bot desde el entorno. Devuelve null si el bot esta
 * desactivado (sin token ni chat). Lanza un error [ERROR] si la configuracion
 * esta incompleta o no es valida; los mensajes nunca incluyen valores secretos.
 */
export function leerConfigBot(env: Entorno): ConfigBot | null {
  const token = (env.TELEGRAM_BOT_TOKEN ?? "").trim();
  const chatId = (env.TELEGRAM_CHAT_ID ?? "").trim();

  if (token === "" && chatId === "") {
    return null;
  }
  if (token === "" || chatId === "") {
    throw new Error(
      "[ERROR] Configuracion del bot incompleta: definir TELEGRAM_BOT_TOKEN y TELEGRAM_CHAT_ID juntos",
    );
  }

  const webBase = (env.WEB_BASE_URL ?? "").trim();
  if (webBase === "") {
    throw new Error("[ERROR] WEB_BASE_URL no definida (obligatoria con el bot activo)");
  }
  try {
    new URL(webBase);
  } catch {
    throw new Error("[ERROR] WEB_BASE_URL no es una URL valida");
  }

  const sinOfertasTexto = (env.RESUMEN_SIN_OFERTAS ?? "").trim() || SIN_OFERTAS_POR_DEFECTO;
  if (!esSinOfertas(sinOfertasTexto)) {
    throw new Error("[ERROR] RESUMEN_SIN_OFERTAS debe ser 'mensaje' o 'ninguno'");
  }

  return {
    token,
    chatId,
    webBaseUrl: webBase.replace(/\/+$/, ""),
    sinOfertas: sinOfertasTexto,
  };
}
