import type { TopeDiario } from "../scoring/claude.js";
import type { ConfigAsistente, RazonTope } from "./tipos.js";

// Control de topes del asistente (ADR-0006, punto 7). Nunca lanza el modelo: solo decide.

export type ResultadoTope = { ok: true; liberar(): void } | { ok: false; razon: RazonTope };

export interface ControlTopes {
  evaluar(sesionId: string | null): Promise<ResultadoTope>;
  estado(
    sesionId: string | null,
  ): Promise<{ mensajesRestantesSesion: number; mensajesRestantesDia: number }>;
  // Suma los tokens de una llamada ya realizada al tope diario compartido.
  registrarTokens?(cantidad: number): void;
}

export function crearControlTopes(opciones: {
  config: ConfigAsistente;
  tope: TopeDiario;
  contarMensajesSesion: (sesionId: string) => Promise<number>;
  contarLlamadasDia: () => Promise<number>;
}): ControlTopes {
  const { config, tope } = opciones;
  let ocupado = false;

  const mensajesSesion = (sesionId: string | null): Promise<number> =>
    sesionId === null ? Promise.resolve(0) : opciones.contarMensajesSesion(sesionId);

  return {
    registrarTokens(cantidad) {
      tope.registrarTokens(cantidad);
    },

    async evaluar(sesionId) {
      if (ocupado) {
        return { ok: false, razon: "ocupado" };
      }
      // Se marca antes de esperar a la base de datos para que dos llamadas concurrentes no pasen
      // las dos; si algo falla, se desmarca.
      ocupado = true;
      let liberada = false;
      const liberar = (): void => {
        if (!liberada) {
          liberada = true;
          ocupado = false;
        }
      };
      try {
        if ((await mensajesSesion(sesionId)) >= config.maxMensajesSesion) {
          liberar();
          return { ok: false, razon: "tope_sesion" };
        }
        if ((await opciones.contarLlamadasDia()) >= config.maxMensajesDia) {
          liberar();
          return { ok: false, razon: "tope_dia" };
        }
        if (tope.restantes() <= config.reservaPuntuacion || !tope.consumir()) {
          liberar();
          return { ok: false, razon: "tope_global" };
        }
      } catch (error) {
        liberar();
        throw error;
      }
      return { ok: true, liberar };
    },

    async estado(sesionId) {
      const [sesion, dia] = await Promise.all([
        mensajesSesion(sesionId),
        opciones.contarLlamadasDia(),
      ]);
      return {
        mensajesRestantesSesion: Math.max(0, config.maxMensajesSesion - sesion),
        mensajesRestantesDia: Math.max(0, config.maxMensajesDia - dia),
      };
    },
  };
}
