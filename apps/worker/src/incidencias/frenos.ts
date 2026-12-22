// Frenos del agente de incidencias (ADR-0007) al registrar una incidencia nueva: apagado por
// regresion de un arreglo en observacion y tope de incidencias nuevas por hora.

import type { Incidencia } from "@job-radar/db";
import type { DatosRegistroIncidencia } from "./emisor.js";

const HORA_MS = 3_600_000;
const MAX_NUEVOS_HORA_POR_DEFECTO = 10;
const VENTANA_OBSERVACION_H_POR_DEFECTO = 24;
const VENTANA_OBSERVACION_H_MAXIMA = 72;
const TEXTO_APAGADO =
  "agente apagado: fallo nuevo en un componente con un arreglo en observacion";

export interface Frenos {
  maxNuevosHora: number;
  ventanaObservacionMs: number;
}

export interface DepsFrenos extends Frenos {
  registrar: (
    datos: DatosRegistroIncidencia,
  ) => Promise<{ incidencia: Incidencia; nueva: boolean }>;
  hayArregloEnObservacion: (datos: {
    componente: string;
    desde: Date;
    excluirId: number;
  }) => Promise<boolean>;
  apagarAgente: (datos: { incidenciaId: number; texto: string; ahora: Date }) => Promise<boolean>;
  contarNuevasDesde: (desde: Date) => Promise<number>;
  agrupar: (datos: { id: number; ahora: Date }) => Promise<unknown>;
}

/**
 * Registra y, si la incidencia es nueva, aplica los dos frenos. Son independientes: el fallo
 * de uno no impide el otro, y despues se rechaza con el primer error.
 */
export function crearRegistroConFrenos(
  deps: DepsFrenos,
): (datos: DatosRegistroIncidencia) => Promise<void> {
  async function frenarRegresion(id: number, componente: string, ahora: Date): Promise<void> {
    const desde = new Date(ahora.getTime() - deps.ventanaObservacionMs);
    if (await deps.hayArregloEnObservacion({ componente, desde, excluirId: id })) {
      await deps.apagarAgente({ incidenciaId: id, texto: TEXTO_APAGADO, ahora });
    }
  }

  async function frenarTope(id: number, ahora: Date): Promise<void> {
    const total = await deps.contarNuevasDesde(new Date(ahora.getTime() - HORA_MS));
    if (total > deps.maxNuevosHora) {
      await deps.agrupar({ id, ahora });
    }
  }

  return async (datos) => {
    const { incidencia, nueva } = await deps.registrar(datos);
    if (!nueva) {
      return;
    }
    const resultados = await Promise.allSettled([
      frenarRegresion(incidencia.id, datos.componente, datos.ahora),
      frenarTope(incidencia.id, datos.ahora),
    ]);
    for (const resultado of resultados) {
      if (resultado.status === "rejected") {
        throw resultado.reason;
      }
    }
  };
}

/** Lee INCIDENCIAS_MAX_NUEVOS_HORA e INCIDENCIAS_VENTANA_OBSERVACION_H. */
export function leerFrenos(
  env: Readonly<Record<string, string | undefined>>,
  log: { warn: (mensaje: string) => void },
): Frenos {
  const leer = (nombre: string, porDefecto: number): number => {
    const valor = env[nombre];
    if (valor === undefined) {
      return porDefecto;
    }
    if (/^[1-9][0-9]*$/.test(valor)) {
      return Number(valor);
    }
    log.warn(`[WARNING] ${nombre} no es un entero positivo; se usa ${porDefecto}`);
    return porDefecto;
  };

  const maxNuevosHora = leer("INCIDENCIAS_MAX_NUEVOS_HORA", MAX_NUEVOS_HORA_POR_DEFECTO);
  let ventanaHoras = leer("INCIDENCIAS_VENTANA_OBSERVACION_H", VENTANA_OBSERVACION_H_POR_DEFECTO);
  if (ventanaHoras > VENTANA_OBSERVACION_H_MAXIMA) {
    log.warn(
      `[WARNING] INCIDENCIAS_VENTANA_OBSERVACION_H supera el maximo; se usan ${VENTANA_OBSERVACION_H_MAXIMA} horas`,
    );
    ventanaHoras = VENTANA_OBSERVACION_H_MAXIMA;
  }
  return { maxNuevosHora, ventanaObservacionMs: ventanaHoras * HORA_MS };
}
