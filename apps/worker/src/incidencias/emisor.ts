import type { Avisador, CausaAviso } from "../bot/avisar-error.js";
import { construirPaquete, type PaqueteIncidencia } from "./paquete.js";
import { sanearTexto } from "./sanear.js";

// Datos adicionales de un fallo: el error se usa solo para el codigo y el status.
export interface ContextoFallo {
  error?: unknown;
  ejecucionId?: number | null;
  contadores?: PaqueteIncidencia["contadores"];
}

export interface AvisadorIncidencias extends Avisador {
  fallo(causa: CausaAviso, detalle?: string, contexto?: ContextoFallo): Promise<void>;
}

export interface DatosRegistroIncidencia {
  componente: string;
  tipo: string;
  codigo: string | null;
  mensaje: string;
  ahora: Date;
  paquete: PaqueteIncidencia;
}

export interface OpcionesEmisor {
  avisador: Avisador | null;
  registrar: (datos: DatosRegistroIncidencia) => Promise<unknown>;
  secretos: readonly string[];
  shaImagen?: string | null;
  ahora: () => Date;
  log: { error: (mensaje: string) => void };
}

const COMPONENTE_POR_CAUSA: Record<CausaAviso, string> = {
  pasada_error: "worker.pasada",
  claude_sin_token: "worker.claude",
  claude_fallos: "worker.claude",
  tope_diario: "worker.claude",
  migracion: "worker.migracion",
  bd_inaccesible: "worker.bd",
  scheduler: "worker.scheduler",
  bot: "worker.bot",
};

const DETALLE_POR_DEFECTO = "Sin detalle";

// Avisa por Telegram (si hay bot) y registra la incidencia. Ni el aviso ni el registro
// hacen rechazar a quien llama: un fallo se anota en el log con solo el nombre del error.
export function crearAvisadorConIncidencias(opciones: OpcionesEmisor): AvisadorIncidencias {
  const { avisador, registrar, secretos, ahora, log } = opciones;
  const shaImagen = opciones.shaImagen ?? null;

  const nombreDe = (error: unknown): string => {
    const nombre: unknown = error instanceof Error ? error.name : null;
    return typeof nombre === "string" ? sanearTexto(nombre, secretos) : "desconocido";
  };

  // Si el propio log falla no queda otro canal; fallo() no debe rechazar por ello.
  const anotar = (mensaje: string): void => {
    try {
      log.error(mensaje);
    } catch {
      return;
    }
  };

  async function registrarFallo(
    causa: CausaAviso,
    detalle: string,
    contexto: ContextoFallo | undefined,
  ): Promise<void> {
    try {
      const instante = ahora();
      const componente = COMPONENTE_POR_CAUSA[causa];
      const paquete = construirPaquete(
        {
          tipo: causa,
          componente,
          detalle,
          ahora: instante,
          error: contexto?.error,
          ejecucionId: contexto?.ejecucionId,
          contadores: contexto?.contadores,
          shaImagen,
        },
        secretos,
      );
      await registrar({
        componente,
        tipo: causa,
        codigo: paquete.codigo,
        mensaje: paquete.mensaje,
        ahora: instante,
        paquete,
      });
    } catch (error) {
      anotar(`[ERROR] No se pudo registrar la incidencia (${causa}): ${nombreDe(error)}`);
    }
  }

  return {
    async fallo(causa, detalle, contexto) {
      const texto = detalle ?? DETALLE_POR_DEFECTO;
      // El aviso y el registro arrancan a la vez; ninguno espera al otro para empezar.
      const aviso =
        avisador === null
          ? Promise.resolve()
          : avisador.fallo(causa, detalle).catch((error: unknown) => {
              anotar(`[ERROR] No se pudo avisar (${causa}): ${nombreDe(error)}`);
            });
      await Promise.all([aviso, registrarFallo(causa, texto, contexto)]);
    },

    async recuperada(causa) {
      if (avisador !== null) {
        await avisador.recuperada(causa);
      }
    },
  };
}
