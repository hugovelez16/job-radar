import { describirError } from "../incidencias/paquete.js";
import type { ClienteTelegram } from "./telegram.js";

// Causas de aviso de error. Cada una tiene su titulo en espanol para el mensaje.
export type CausaAviso =
  | "pasada_error"
  | "claude_sin_token"
  | "claude_fallos"
  | "tope_diario"
  | "migracion"
  | "bd_inaccesible"
  | "scheduler"
  | "bot";

export const VENTANA_AVISOS_POR_DEFECTO_HORAS = 6;

const LONGITUD_MAXIMA_TEXTO = 200;
const HORA_MS = 3600_000;

const TITULOS: Record<CausaAviso, string> = {
  pasada_error: "Fallo en la pasada de ofertas",
  claude_sin_token: "Claude sin token de acceso",
  claude_fallos: "Fallos al llamar a Claude",
  tope_diario: "Tope diario alcanzado",
  migracion: "Fallo en las migraciones de la base de datos",
  bd_inaccesible: "Base de datos inaccesible",
  scheduler: "Fallo en el planificador",
  bot: "Fallo en el bot de Telegram",
};

export interface OpcionesAvisador {
  cliente: Pick<ClienteTelegram, "enviarMensaje">;
  chatId: string;
  webBaseUrl: string;
  secretos: readonly string[];
  ventanaMs: number;
  ahora?: () => Date;
  log?: { error: (mensaje: string) => void };
}

export interface Avisador {
  fallo(causa: CausaAviso, detalle?: string): Promise<void>;
  recuperada(causa: CausaAviso): Promise<void>;
}

interface EstadoCausa {
  desde: Date;
  ultimoAviso: Date;
}

// Sustituye los secretos por "***", colapsa espacios y saltos de linea y trunca.
function sanear(texto: string, secretos: readonly string[]): string {
  let limpio = texto;
  for (const secreto of secretos) {
    if (secreto.length > 0) {
      limpio = limpio.split(secreto).join("***");
    }
  }
  limpio = limpio.replace(/\s+/g, " ").trim();
  return limpio.slice(0, LONGITUD_MAXIMA_TEXTO);
}

export function ventanaAvisosMs(perfil: {
  avisos?: { errores?: { ventana_horas?: number } };
}): number {
  return (perfil.avisos?.errores?.ventana_horas ?? VENTANA_AVISOS_POR_DEFECTO_HORAS) * HORA_MS;
}

export function crearAvisador(opciones: OpcionesAvisador): Avisador {
  const { cliente, chatId, webBaseUrl, secretos, ventanaMs } = opciones;
  const ahora = opciones.ahora ?? (() => new Date());
  const log = opciones.log ?? console;
  const activas = new Map<CausaAviso, EstadoCausa>();

  // Envia el texto sin rechazar nunca: un fallo de Telegram solo se registra, sin reintento.
  async function enviar(causa: CausaAviso, texto: string): Promise<void> {
    try {
      await cliente.enviarMensaje(chatId, texto);
    } catch (error) {
      log.error(
        `[ERROR] No se pudo enviar el aviso (${causa}): ${describirError(error, secretos).slice(0, 200)}`,
      );
    }
  }

  return {
    async fallo(causa, detalle) {
      const instante = ahora();
      const estado = activas.get(causa);
      if (estado !== undefined) {
        if (instante.getTime() - estado.ultimoAviso.getTime() < ventanaMs) {
          return;
        }
        estado.ultimoAviso = instante;
      } else {
        activas.set(causa, { desde: instante, ultimoAviso: instante });
      }

      const desde = activas.get(causa)?.desde ?? instante;
      const lineas = [`[ERROR] ${TITULOS[causa]}`, `Desde: ${desde.toISOString()}`];
      if (detalle !== undefined) {
        lineas.push(`Detalle: ${sanear(detalle, secretos)}`);
      }
      lineas.push(`${webBaseUrl}/ejecuciones`);
      await enviar(causa, lineas.join("\n"));
    },

    async recuperada(causa) {
      if (!activas.has(causa)) {
        return;
      }
      activas.delete(causa);
      await enviar(causa, `OK ${TITULOS[causa]}: recuperado.`);
    },
  };
}
