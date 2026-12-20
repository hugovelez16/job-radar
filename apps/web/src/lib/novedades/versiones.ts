// Novedades agrupadas por version, leidas de novedades.json (generado en el build).
// Funciones puras: no tocan disco ni red. Todo dato de entrada se valida; lo invalido se descarta.

import {
  type EntradaNovedad,
  esTipoConocido,
  referenciasDe,
  type SeccionNovedades,
} from "./changelog";

export interface VersionNovedades {
  sha: string;
  fecha: string | null;
  secciones: SeccionNovedades[];
}

export const SHA_CORTO = 7;

const SIN_SHA = "desarrollo";

type Registro = Record<string, unknown>;

function esRegistro(valor: unknown): valor is Registro {
  return typeof valor === "object" && valor !== null && !Array.isArray(valor);
}

function fechaValida(valor: unknown): string | null {
  if (typeof valor !== "string" || Number.isNaN(new Date(valor).getTime())) {
    return null;
  }
  return valor;
}

function leerEntrada(valor: unknown): EntradaNovedad | null {
  if (!esRegistro(valor)) {
    return null;
  }
  const { texto } = valor;
  if (typeof texto !== "string" || texto.trim() === "") {
    return null;
  }
  const limpio = texto.trim();
  return { texto: limpio, referencias: referenciasDe(limpio) };
}

function leerSeccion(valor: unknown): SeccionNovedades | null {
  if (!esRegistro(valor)) {
    return null;
  }
  const { tipo, entradas } = valor;
  if (typeof tipo !== "string" || tipo.trim() === "" || !Array.isArray(entradas)) {
    return null;
  }
  const limpio = tipo.trim();
  const validas = entradas
    .map((entrada) => leerEntrada(entrada))
    .filter((entrada): entrada is EntradaNovedad => entrada !== null);
  if (validas.length === 0) {
    return null;
  }
  return { tipo: limpio, tipoConocido: esTipoConocido(limpio), entradas: validas };
}

function leerVersion(valor: unknown): VersionNovedades | null {
  if (!esRegistro(valor)) {
    return null;
  }
  const { sha, fecha, secciones } = valor;
  const shaLimpio = typeof sha === "string" ? sha.trim() : "";
  if (shaLimpio === "" || !Array.isArray(secciones)) {
    return null;
  }
  const validas = secciones
    .map((seccion) => leerSeccion(seccion))
    .filter((seccion): seccion is SeccionNovedades => seccion !== null);
  if (validas.length === 0) {
    return null;
  }
  return { sha: shaLimpio, fecha: fechaValida(fecha), secciones: validas };
}

// Devuelve null si el contenido no es JSON valido o si la raiz no tiene el array versiones.
export function parsearNovedadesJson(contenido: string): VersionNovedades[] | null {
  let raiz: unknown;
  try {
    raiz = JSON.parse(contenido);
  } catch {
    return null;
  }
  if (!esRegistro(raiz) || !Array.isArray(raiz.versiones)) {
    return null;
  }
  return raiz.versiones
    .map((version) => leerVersion(version))
    .filter((version): version is VersionNovedades => version !== null);
}

function shaNormalizado(sha: string): string {
  return sha.trim().toLowerCase().slice(0, SHA_CORTO);
}

// Compara por los SHA_CORTO primeros caracteres, sin distinguir mayusculas.
// El sha "desarrollo" (build local sin SHA) nunca coincide con una version.
export function esVersionDesplegada(version: VersionNovedades, shaDesplegado: string): boolean {
  const desplegado = shaNormalizado(shaDesplegado);
  if (desplegado === "" || shaDesplegado.trim().toLowerCase() === SIN_SHA) {
    return false;
  }
  return shaNormalizado(version.sha) === desplegado;
}

// Devuelve un array nuevo: las versiones desplegadas primero y el resto en su orden original.
export function ordenarVersiones(
  versiones: VersionNovedades[],
  shaDesplegado: string,
): VersionNovedades[] {
  const desplegadas = versiones.filter((version) => esVersionDesplegada(version, shaDesplegado));
  const resto = versiones.filter((version) => !esVersionDesplegada(version, shaDesplegado));
  return [...desplegadas, ...resto];
}

// Numeros #n unicos de todas las entradas de la version, en orden de aparicion.
export function referenciasDeVersion(version: VersionNovedades): number[] {
  const numeros = new Set<number>();
  for (const seccion of version.secciones) {
    for (const entrada of seccion.entradas) {
      for (const numero of entrada.referencias) {
        numeros.add(numero);
      }
    }
  }
  return [...numeros];
}
