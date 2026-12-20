// Aviso por Telegram cuando el migrador falla. Solo se envia si TELEGRAM_BOT_TOKEN
// y TELEGRAM_CHAT_ID estan definidos. Nunca rechaza: un fallo del aviso no debe
// ocultar el fallo de la migracion ni cambiar su codigo de salida.

export const TEXTO_AVISO_MIGRACION =
  "[ERROR] Fallo en las migraciones de la base de datos\n" +
  "El servicio migrate termino con error y web y worker no arrancan. Revisa los logs de migrate.";

const TIMEOUT_MS = 10_000;

export interface OpcionesAviso {
  fetch?: typeof fetch;
  log?: (mensaje: string) => void;
}

// El mensaje de un error de red puede contener la URL con el token: no se registra.
const AVISO_FALLIDO = "[WARNING] no se pudo enviar el aviso de fallo de migracion a Telegram";

export async function avisarMigracionFallida(
  env: NodeJS.ProcessEnv,
  opciones: OpcionesAviso = {},
): Promise<void> {
  const token = env.TELEGRAM_BOT_TOKEN;
  const chatId = env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) {
    return;
  }

  const fetchImpl = opciones.fetch ?? fetch;
  const log = opciones.log ?? ((mensaje: string) => console.error(mensaje));

  try {
    const respuesta = await fetchImpl(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text: TEXTO_AVISO_MIGRACION }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!respuesta.ok) {
      log(AVISO_FALLIDO);
    }
  } catch {
    log(AVISO_FALLIDO);
  }
}
