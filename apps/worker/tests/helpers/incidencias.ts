// Fabricas de datos para las pruebas del aviso y control por Telegram de las incidencias.
import type { Incidencia, IncidenciaEvento } from "@job-radar/db";

export const AHORA = new Date("2026-12-20T12:00:00.000Z");
export const MINUTO_MS = 60_000;
export const HORA_MS = 3_600_000;

export interface Vigilada {
  incidencia: Incidencia;
  eventos: IncidenciaEvento[];
}

export function incidencia(datos: Partial<Incidencia> = {}): Incidencia {
  return {
    id: 1,
    huella: "huella-de-prueba",
    componente: "worker.pasada",
    tipo: "pasada_error",
    codigo: null,
    clasificacion: null,
    causaProbable: null,
    paquete: {},
    estado: "nuevo",
    apariciones: 1,
    primeraVez: AHORA,
    ultimaVez: AHORA,
    intentos: 0,
    issueNumero: null,
    prNumero: null,
    shaArreglo: null,
    resultado: null,
    avisoPendiente: false,
    creadaEn: AHORA,
    actualizadaEn: AHORA,
    ...datos,
  };
}

let siguienteEvento = 1000;

export function evento(datos: Partial<IncidenciaEvento> = {}): IncidenciaEvento {
  siguienteEvento += 1;
  return {
    id: siguienteEvento,
    incidenciaId: 1,
    tipo: "issue",
    texto: "evento de prueba",
    creadoEn: AHORA,
    ...datos,
  };
}

export function transicion(
  de: string,
  a: string,
  datos: Partial<IncidenciaEvento> = {},
): IncidenciaEvento {
  return evento({ texto: `estado ${de} -> ${a} (api)`, ...datos });
}

export function resultadoInforme(explicacion: string, accionPropietario: string | null): string {
  return JSON.stringify({ explicacion, accionPropietario });
}

interface EntidadPrueba {
  type: string;
  offset: number;
  length: number;
}

// Fragmentos del texto cubiertos por entidades `code`. String.slice usa unidades UTF-16,
// las mismas que Telegram.
export function tramosCode(texto: string, entidades: readonly EntidadPrueba[]): string[] {
  return entidades
    .filter((entidad) => entidad.type === "code")
    .map((entidad) => texto.slice(entidad.offset, entidad.offset + entidad.length));
}

// Texto con todos los tramos `code` suprimidos: lo que queda es solo plantilla.
export function fueraDeCode(texto: string, entidades: readonly EntidadPrueba[]): string {
  const cubierto = new Array<boolean>(texto.length).fill(false);
  for (const { offset, length } of entidades) {
    cubierto.fill(true, offset, offset + length);
  }
  return texto
    .split("")
    .filter((_, indice) => !cubierto[indice])
    .join("");
}
