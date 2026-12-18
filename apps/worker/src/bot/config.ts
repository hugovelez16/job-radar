import type { OpcionSinOfertas } from "./enviar-resumen.js";

export interface ConfigBot {
  token: string;
  chatId: string;
  webBaseUrl: string;
  sinOfertas: OpcionSinOfertas;
  umbralDestacada: number;
}

type Entorno = Readonly<Record<string, string | undefined>>;

const SIN_OFERTAS_POR_DEFECTO: OpcionSinOfertas = "mensaje";
const UMBRAL_POR_DEFECTO = 80;

function esSinOfertas(valor: string): valor is OpcionSinOfertas {
  return valor === "mensaje" || valor === "ninguno";
}

// Solo digitos: rechaza decimales, signos, notacion exponencial y hexadecimal.
function leerUmbral(valor: string): number {
  if (valor === "") {
    return UMBRAL_POR_DEFECTO;
  }
  const numero = Number(valor);
  if (!/^[0-9]+$/.test(valor) || numero > 100) {
    throw new Error("[ERROR] UMBRAL_DESTACADA debe ser un entero entre 0 y 100");
  }
  return numero;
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
    umbralDestacada: leerUmbral((env.UMBRAL_DESTACADA ?? "").trim()),
  };
}
