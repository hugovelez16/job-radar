// Lectura del bloque [Unreleased] de CHANGELOG.md (Keep a Changelog).
// Funcion pura: no toca disco ni red.

export interface EntradaNovedad {
  texto: string;
  referencias: number[];
}

export interface SeccionNovedades {
  tipo: string;
  tipoConocido: boolean;
  entradas: EntradaNovedad[];
}

export interface TrozoNovedad {
  texto: string;
  referencia?: number;
}

const TIPOS_CONOCIDOS: readonly string[] = [
  "Anadido",
  "Cambiado",
  "Corregido",
  "Eliminado",
  "Seguridad",
];

const REPOSITORIO_URL = "https://github.com/hugovelez16/job-radar";

// Patron de referencia a PR/issue: "#" seguido de digitos y sin caracteres de palabra detras.
// Se usa siempre con matchAll o replace, que clonan la expresion y no arrastran lastIndex.
const PATRON_REFERENCIA = /#(\d+)(?!\w)/g;

const REGEX_ENCABEZADO_UNRELEASED = /^## \[Unreleased\]\s*$/;
const REGEX_ENCABEZADO_TIPO = /^###\s+(.+?)\s*$/;
const REGEX_ENTRADA = /^-\s?(.*)$/;
const REGEX_CONTINUACION = /^\s+\S/;

function referenciasDe(texto: string): number[] {
  const numeros: number[] = [];
  for (const coincidencia of texto.matchAll(PATRON_REFERENCIA)) {
    const numero = Number(coincidencia[1]);
    if (!numeros.includes(numero)) {
      numeros.push(numero);
    }
  }
  return numeros;
}

export function parsearChangelog(contenido: string): SeccionNovedades[] {
  const secciones: SeccionNovedades[] = [];
  let dentroDeUnreleased = false;
  let seccionActual: SeccionNovedades | null = null;
  let entradaActual: EntradaNovedad | null = null;

  for (const linea of contenido.split(/\r?\n/)) {
    if (linea.startsWith("## ")) {
      dentroDeUnreleased = REGEX_ENCABEZADO_UNRELEASED.test(linea);
      seccionActual = null;
      entradaActual = null;
      continue;
    }

    if (!dentroDeUnreleased) {
      continue;
    }

    const encabezadoTipo = REGEX_ENCABEZADO_TIPO.exec(linea);
    if (encabezadoTipo) {
      const tipo = encabezadoTipo[1] ?? "";
      const nueva: SeccionNovedades = {
        tipo,
        tipoConocido: TIPOS_CONOCIDOS.includes(tipo),
        entradas: [],
      };
      secciones.push(nueva);
      seccionActual = nueva;
      entradaActual = null;
      continue;
    }

    if (seccionActual === null) {
      continue;
    }

    const entrada = REGEX_ENTRADA.exec(linea);
    if (entrada) {
      const texto = (entrada[1] ?? "").trim();
      const nueva: EntradaNovedad = { texto, referencias: referenciasDe(texto) };
      seccionActual.entradas.push(nueva);
      entradaActual = nueva;
      continue;
    }

    if (entradaActual !== null && REGEX_CONTINUACION.test(linea)) {
      entradaActual.texto = `${entradaActual.texto} ${linea.trim()}`;
      entradaActual.referencias = referenciasDe(entradaActual.texto);
    }
  }

  return secciones.filter((seccion) => seccion.entradas.length > 0);
}

export function urlReferencia(numero: number): string {
  return `${REPOSITORIO_URL}/pull/${numero}`;
}

export function trocearReferencias(texto: string): TrozoNovedad[] {
  const trozos: TrozoNovedad[] = [];
  let posicion = 0;

  for (const coincidencia of texto.matchAll(PATRON_REFERENCIA)) {
    const inicio = coincidencia.index ?? 0;
    if (inicio > posicion) {
      trozos.push({ texto: texto.slice(posicion, inicio) });
    }
    trozos.push({ texto: coincidencia[0], referencia: Number(coincidencia[1]) });
    posicion = inicio + coincidencia[0].length;
  }

  if (posicion < texto.length) {
    trozos.push({ texto: texto.slice(posicion) });
  }

  return trozos;
}
