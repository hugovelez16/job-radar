// Pasadas fuera de horario: control del cupo diario (regla 9) y exclusion mutua.

import { inicioDelDia, ZONA_POR_DEFECTO } from "./scheduler.js";

export interface LoggerCupo {
  warn(mensaje: string): void;
}

export interface DependenciasCupo {
  contarEjecucionesDesde: (desde: Date) => Promise<number>;
  ahora: () => Date;
  // Tope diario de pasadas (PASADAS_MAX_DIA).
  maximo: number;
  zona?: string;
}

export interface DependenciasPasadaConCupo extends DependenciasCupo {
  ejecutar: () => Promise<void>;
  log?: LoggerCupo;
}

export interface ResultadoCupo {
  permitido: boolean;
  hechas: number;
}

/** Cuenta las pasadas del dia local y dice si cabe otra. */
export async function comprobarCupo(deps: DependenciasCupo): Promise<ResultadoCupo> {
  const desde = inicioDelDia(deps.ahora(), deps.zona ?? ZONA_POR_DEFECTO);
  const hechas = await deps.contarEjecucionesDesde(desde);
  return { permitido: hechas < deps.maximo, hechas };
}

/**
 * Ejecuta la pasada solo si queda cupo en el dia. Con el cupo agotado avisa y devuelve
 * "limite" sin ejecutar. Los errores de `ejecutar` se propagan.
 */
export async function lanzarPasadaConCupo(
  deps: DependenciasPasadaConCupo,
): Promise<"ejecutada" | "limite"> {
  const log = deps.log ?? { warn: (mensaje: string) => console.warn(mensaje) };
  const cupo = await comprobarCupo(deps);
  if (!cupo.permitido) {
    log.warn(
      `[WARNING] Pasada no lanzada: ya hay ${cupo.hechas} pasadas hoy (maximo ${deps.maximo})`,
    );
    return "limite";
  }
  await deps.ejecutar();
  return "ejecutada";
}

/** Es el primer arranque si no hay ninguna ejecucion registrada. */
export async function esPrimerArranque(
  contarEjecucionesDesde: (desde: Date) => Promise<number>,
): Promise<boolean> {
  return (await contarEjecucionesDesde(new Date(0))) === 0;
}

export interface Candado {
  // Devuelve false sin ejecutar `fn` si ya hay otra ejecucion en curso.
  enExclusiva(fn: () => Promise<void>): Promise<boolean>;
  // Toma el candado sin ejecutar nada. Devuelve la funcion que lo libera (idempotente) o
  // null si ya hay otra ejecucion en curso.
  adquirir(): (() => void) | null;
}

/** Candado en memoria para que no se solapen dos pasadas en el mismo proceso. */
export function crearCandado(): Candado {
  let ocupado = false;
  return {
    adquirir() {
      if (ocupado) {
        return null;
      }
      ocupado = true;
      let liberada = false;
      return () => {
        if (liberada) {
          return;
        }
        liberada = true;
        ocupado = false;
      };
    },
    async enExclusiva(fn) {
      if (ocupado) {
        return false;
      }
      ocupado = true;
      try {
        await fn();
        return true;
      } finally {
        ocupado = false;
      }
    },
  };
}
