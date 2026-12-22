// Ejecucion lanzada a mano solo para puntuar las ofertas pendientes: reutiliza ejecutarPasada
// sin conectores y con un repositorio sin empresas aprobadas, de modo que no se consulta
// ningun portal.

import {
  ejecutarPasada,
  type DependenciasPuntuacion,
  type Logger,
  type RepositorioPasada,
  type ResumenPasada,
} from "./run.js";

export interface DependenciasEjecutorPuntuarPendientes {
  // Repositorio de puntuar pendientes (sin empresas aprobadas y con la ejecucion marcada).
  repositorio: RepositorioPasada;
  puntuacion: DependenciasPuntuacion;
  ahora: () => Date;
  sleep: (ms: number) => Promise<void>;
  log?: Logger;
  // Senal de apagado del worker.
  senal?: AbortSignal;
}

export function crearEjecutorPuntuarPendientes(
  deps: DependenciasEjecutorPuntuarPendientes,
): () => Promise<ResumenPasada> {
  return () =>
    ejecutarPasada({
      repositorio: deps.repositorio,
      conectores: {},
      sleep: deps.sleep,
      ahora: deps.ahora,
      puntuacion: deps.puntuacion,
      ...(deps.log ? { log: deps.log } : {}),
      ...(deps.senal ? { senal: deps.senal } : {}),
    });
}
