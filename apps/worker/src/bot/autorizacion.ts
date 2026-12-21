// Guarda de chat: solo se atienden actualizaciones del chat configurado.
// La usa el bucle de recepcion (escuchar.ts) antes de tocar la BD o la API.

export interface ChatTelegram {
  id: number | string;
}

export interface ActualizacionTelegram {
  update_id: number;
  message?: { message_id?: number; chat: ChatTelegram; text?: string };
  edited_message?: { chat: ChatTelegram };
  channel_post?: { chat: ChatTelegram };
  callback_query?: {
    id: string;
    data?: string;
    message?: { message_id: number; chat: ChatTelegram };
  };
}

function chatDe(actualizacion: ActualizacionTelegram): ChatTelegram | undefined {
  return (
    actualizacion.message?.chat ??
    actualizacion.edited_message?.chat ??
    actualizacion.channel_post?.chat ??
    actualizacion.callback_query?.message?.chat
  );
}

/**
 * True solo si la actualizacion procede del chat indicado (coincidencia exacta
 * tras convertir el id a texto). Sin chat asociado se rechaza.
 */
export function esChatAutorizado(actualizacion: ActualizacionTelegram, chatId: string): boolean {
  const chat = chatDe(actualizacion);
  if (!chat) {
    return false;
  }
  return String(chat.id) === chatId;
}
