// Cliente minimo de la API de Telegram (solo sendMessage). Sin dependencias: usa fetch.
// Seguridad: la URL contiene el token del bot, por lo que todo mensaje de error se
// sanea antes de salir de este modulo y nunca se incluye el cuerpo de la respuesta.

const API_BASE = "https://api.telegram.org";
const TIMEOUT_MS = 10_000;
const PREFIJO_ERROR = "[ERROR] Telegram sendMessage fallo:";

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

export interface ClienteTelegram {
  enviarMensaje(chatId: string, texto: string): Promise<void>;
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

function sanear(mensaje: string, token: string): string {
  return token === "" ? mensaje : mensaje.split(token).join("***");
}

export function crearClienteTelegram(opciones: OpcionesClienteTelegram): ClienteTelegram {
  const { token } = opciones;
  const fetchImpl = opciones.fetch ?? fetchPorDefecto;
  const url = `${API_BASE}/bot${token}/sendMessage`;

  return {
    async enviarMensaje(chatId: string, texto: string): Promise<void> {
      let respuesta: RespuestaHttp | Error;
      try {
        respuesta = await fetchImpl(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            chat_id: chatId,
            text: texto,
            disable_web_page_preview: true,
          }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch (error) {
        const mensaje = error instanceof Error ? error.message : String(error);
        respuesta = new Error(`${PREFIJO_ERROR} ${sanear(mensaje, token)}`);
      }

      if (respuesta instanceof Error) {
        throw respuesta;
      }
      if (!respuesta.ok) {
        // Se descarta el cuerpo para liberar la conexion; no se incluye en el error.
        await respuesta.text().catch(() => undefined);
        throw new Error(`${PREFIJO_ERROR} HTTP ${respuesta.status}`);
      }
    },
  };
}
