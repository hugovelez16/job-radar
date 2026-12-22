// Frenos del agente de incidencias (ADR-0007) al registrar una incidencia nueva: apagado por
// regresion de un arreglo en observacion y tope de incidencias nuevas por hora.

import type { Incidencia } from "@job-radar/db";
import type { DatosRegistroIncidencia } from "./emisor.js";

const HORA_MS = 3_600_000;
const MAX_NUEVOS_HORA_POR_DEFECTO = 10;
const MAX_NUEVOS_HORA_MAXIMO = 100;
const VENTANA_OBSERVACION_H_POR_DEFECTO = 24;
const VENTANA_OBSERVACION_H_MAXIMA = 72;
const TEXTO_APAGADO =
  "agente apagado: fallo nuevo en un componente con un arreglo en observacion";
const MAX_PENDIENTES = 100;
// El aviso agrupado del tope solo cubre 24 h: un reintento de tope mas viejo se descarta.
const ANTIGUEDAD_MAX_REINTENTO_TOPE_MS = 23 * HORA_MS;
const TEXTO_PENDIENTES_LLENOS =
  "[WARNING] demasiados frenos de incidencias pendientes; se descarta el mas antiguo";

export interface Frenos {
  maxNuevosHora: number;
  ventanaObservacionMs: number;
}

export interface DepsFrenos extends Frenos {
  log: { warn: (mensaje: string) => void };
  registrar: (
    datos: DatosRegistroIncidencia,
  ) => Promise<{ incidencia: Incidencia; nueva: boolean }>;
  hayArregloEnObservacion: (datos: {
    componente: string;
    desde: Date;
    hasta: Date;
    excluirId: number;
  }) => Promise<boolean>;
  apagarAgente: (datos: { incidenciaId: number; texto: string; ahora: Date }) => Promise<boolean>;
  contarNuevasDesde: (desde: Date, hasta: Date) => Promise<number>;
  agrupar: (datos: { id: number; ahora: Date }) => Promise<unknown>;
}

/** Frenos de una incidencia que aun no se han aplicado con exito, con sus datos originales. */
interface FrenosPendientes {
  componente: string;
  ahora: Date;
  regresion: boolean;
  tope: boolean;
}

/**
 * Registra y, si la incidencia es nueva, aplica los dos frenos. Son independientes: el fallo
 * de uno no impide el otro, y despues se rechaza con el primer error. Un freno que falla se
 * guarda en memoria y se reintenta con sus datos originales en la siguiente llamada, sea o no
 * nueva la incidencia; al tener exito se borra.
 */
export function crearRegistroConFrenos(
  deps: DepsFrenos,
): (datos: DatosRegistroIncidencia) => Promise<void> {
  const pendientes = new Map<number, FrenosPendientes>();

  async function frenarRegresion(id: number, pendiente: FrenosPendientes): Promise<void> {
    const hasta = pendiente.ahora;
    const desde = new Date(hasta.getTime() - deps.ventanaObservacionMs);
    const hayArreglo = await deps.hayArregloEnObservacion({
      componente: pendiente.componente,
      desde,
      hasta,
      excluirId: id,
    });
    if (hayArreglo) {
      await deps.apagarAgente({ incidenciaId: id, texto: TEXTO_APAGADO, ahora: hasta });
    }
  }

  async function frenarTope(id: number, pendiente: FrenosPendientes): Promise<void> {
    const { ahora } = pendiente;
    const total = await deps.contarNuevasDesde(new Date(ahora.getTime() - HORA_MS), ahora);
    if (total > deps.maxNuevosHora) {
      await deps.agrupar({ id, ahora });
    }
  }

  return async (datos) => {
    const { incidencia, nueva } = await deps.registrar(datos);
    if (nueva) {
      pendientes.set(incidencia.id, {
        componente: datos.componente,
        ahora: datos.ahora,
        regresion: true,
        tope: true,
      });
      // El mapa conserva el orden de insercion: el primero es el mas antiguo.
      while (pendientes.size > MAX_PENDIENTES) {
        const [masAntiguo] = pendientes.keys();
        pendientes.delete(masAntiguo!);
        deps.log.warn(TEXTO_PENDIENTES_LLENOS);
      }
    }

    // En serie para no saturar el pool de la base de datos.
    const errores: unknown[] = [];
    for (const [id, pendiente] of pendientes) {
      if (pendiente.regresion) {
        try {
          await frenarRegresion(id, pendiente);
          pendiente.regresion = false;
        } catch (error) {
          errores.push(error);
        }
      }
      if (pendiente.tope) {
        const antiguedadMs = datos.ahora.getTime() - pendiente.ahora.getTime();
        if (antiguedadMs >= ANTIGUEDAD_MAX_REINTENTO_TOPE_MS) {
          pendiente.tope = false;
        } else {
          try {
            await frenarTope(id, pendiente);
            pendiente.tope = false;
          } catch (error) {
            errores.push(error);
          }
        }
      }
    }
    for (const [id, pendiente] of pendientes) {
      if (!pendiente.regresion && !pendiente.tope) {
        pendientes.delete(id);
      }
    }
    if (errores.length > 0) {
      throw errores[0];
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

  let maxNuevosHora = leer("INCIDENCIAS_MAX_NUEVOS_HORA", MAX_NUEVOS_HORA_POR_DEFECTO);
  if (maxNuevosHora > MAX_NUEVOS_HORA_MAXIMO) {
    log.warn(
      `[WARNING] INCIDENCIAS_MAX_NUEVOS_HORA supera el maximo; se usan ${MAX_NUEVOS_HORA_MAXIMO}`,
    );
    maxNuevosHora = MAX_NUEVOS_HORA_MAXIMO;
  }
  let ventanaHoras = leer("INCIDENCIAS_VENTANA_OBSERVACION_H", VENTANA_OBSERVACION_H_POR_DEFECTO);
  if (ventanaHoras > VENTANA_OBSERVACION_H_MAXIMA) {
    log.warn(
      `[WARNING] INCIDENCIAS_VENTANA_OBSERVACION_H supera el maximo; se usan ${VENTANA_OBSERVACION_H_MAXIMA} horas`,
    );
    ventanaHoras = VENTANA_OBSERVACION_H_MAXIMA;
  }
  return { maxNuevosHora, ventanaObservacionMs: ventanaHoras * HORA_MS };
}
