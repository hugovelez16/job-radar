// Ejecuciones lanzadas a mano desde la web: pasada completa y puntuar pendientes. Comparten
// el candado con el planificador, de modo que nunca corren dos a la vez en el proceso.

import {
  comprobarCupo,
  lanzarPasadaConCupo,
  type Candado,
  type LoggerCupo,
} from "./pasada-a-demanda.js";
import { ZONA_POR_DEFECTO } from "./scheduler.js";

export interface RespuestaEjecucion {
  estado: number;
  cuerpo: object;
}

export interface ServicioEjecuciones {
  pasadaCompleta(): Promise<RespuestaEjecucion>;
  puntuarPendientes(): Promise<RespuestaEjecucion>;
}

export interface LoggerEjecuciones extends LoggerCupo {
  info(mensaje: string): void;
  error(mensaje: string): void;
}

export interface DependenciasServicioEjecuciones {
  candado: Candado;
  contarEjecucionesDesde: (desde: Date) => Promise<number>;
  ahora: () => Date;
  // Tope diario de pasadas (PASADAS_MAX_DIA).
  maximoPasadas: number;
  zona?: string;
  // Cuerpo de la pasada completa (sin cupo ni candado: los aplica el servicio).
  ejecutarPasadaCompleta: () => Promise<void>;
  // null si la puntuacion no esta disponible (sin token de Claude).
  ejecutarPuntuarPendientes: (() => Promise<unknown>) | null;
  log: LoggerEjecuciones;
  // Senal de apagado del worker: abortada, no se admiten ejecuciones.
  senal?: AbortSignal;
}

const EN_CURSO: RespuestaEjecucion = { estado: 409, cuerpo: { resultado: "en_curso" } };
const LANZADA: RespuestaEjecucion = { estado: 202, cuerpo: { resultado: "lanzada" } };
const NO_DISPONIBLE: RespuestaEjecucion = { estado: 503, cuerpo: { resultado: "no_disponible" } };

export function crearServicioEjecuciones(
  deps: DependenciasServicioEjecuciones,
): ServicioEjecuciones {
  // Solo el nombre del error: el mensaje podria arrastrar texto de ofertas o configuracion.
  const registrarFallo = (etiqueta: string, error: unknown): void => {
    const nombre = error instanceof Error ? error.name : "Error";
    deps.log.error(`[ERROR] Fallo en ${etiqueta} lanzada a mano: ${nombre}`);
  };

  return {
    async pasadaCompleta() {
      if (deps.senal?.aborted) {
        return NO_DISPONIBLE;
      }
      const liberar = deps.candado.adquirir();
      if (liberar === null) {
        return EN_CURSO;
      }

      const dependenciasCupo = {
        contarEjecucionesDesde: deps.contarEjecucionesDesde,
        ahora: deps.ahora,
        maximo: deps.maximoPasadas,
        zona: deps.zona ?? ZONA_POR_DEFECTO,
      };

      try {
        const cupo = await comprobarCupo(dependenciasCupo);
        if (!cupo.permitido) {
          liberar();
          return {
            estado: 429,
            cuerpo: { resultado: "limite", hechas: cupo.hechas, maximo: deps.maximoPasadas },
          };
        }
      } catch (error) {
        liberar();
        registrarFallo("la comprobacion del cupo", error);
        return { estado: 500, cuerpo: { resultado: "error" } };
      }

      void lanzarPasadaConCupo({
        ...dependenciasCupo,
        ejecutar: deps.ejecutarPasadaCompleta,
        log: deps.log,
      })
        .catch((error: unknown) => {
          registrarFallo("la pasada completa", error);
        })
        .finally(liberar);
      return LANZADA;
    },

    async puntuarPendientes() {
      const ejecutar = deps.ejecutarPuntuarPendientes;
      if (ejecutar === null || deps.senal?.aborted) {
        return NO_DISPONIBLE;
      }
      const liberar = deps.candado.adquirir();
      if (liberar === null) {
        return EN_CURSO;
      }

      void Promise.resolve()
        .then(ejecutar)
        .catch((error: unknown) => {
          registrarFallo("la puntuacion de pendientes", error);
        })
        .finally(liberar);
      return LANZADA;
    },
  };
}
