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
  codigo?: boolean;
}

export interface TitularNovedad {
  titular: string;
  detalle: string;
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

// Tramo de codigo delimitado por backticks pareados. Un backtick sin cerrar es texto literal.
// Se usa siempre con matchAll, que clona la expresion y no arrastra lastIndex.
const PATRON_CODIGO = /`([^`]+)`/g;

const LONGITUD_MAXIMA_TITULAR = 110;

const REGEX_ENCABEZADO_UNRELEASED = /^## \[Unreleased\]\s*$/;
const REGEX_ENCABEZADO_TIPO = /^###\s+(.+?)\s*$/;
const REGEX_ENTRADA = /^-\s?(.*)$/;
const REGEX_CONTINUACION = /^\s+\S/;

// Tipos de seccion de Keep a Changelog que se consideran conocidos.
export function esTipoConocido(tipo: string): boolean {
  return TIPOS_CONOCIDOS.includes(tipo);
}

export function referenciasDe(texto: string): number[] {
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
        tipoConocido: esTipoConocido(tipo),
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

interface TramoCodigo {
  inicio: number;
  fin: number;
}

function tramosDeCodigo(texto: string): TramoCodigo[] {
  return Array.from(texto.matchAll(PATRON_CODIGO), (coincidencia) => {
    const inicio = coincidencia.index ?? 0;
    return { inicio, fin: inicio + coincidencia[0].length };
  });
}

function dentroDeCodigo(indice: number, tramos: TramoCodigo[]): boolean {
  return tramos.some((tramo) => indice >= tramo.inicio && indice < tramo.fin);
}

function separadorEn(texto: string, tramos: TramoCodigo[]): number {
  for (let indice = 0; indice < texto.length; indice++) {
    if (dentroDeCodigo(indice, tramos)) {
      continue;
    }
    const caracter = texto.charAt(indice);
    if (caracter === ":") {
      return indice;
    }
    if (caracter === "." && (indice + 1 === texto.length || /\s/.test(texto.charAt(indice + 1)))) {
      return indice;
    }
  }
  return -1;
}

// Busca el espacio mas lejano dentro del limite de titular que no parta una palabra ni un tramo de codigo.
function ultimoEspacioValido(texto: string, tramos: TramoCodigo[]): number {
  const maximo = Math.min(LONGITUD_MAXIMA_TITULAR, texto.length - 1);
  for (let indice = maximo; indice > 0; indice--) {
    if (
      /\s/.test(texto.charAt(indice)) &&
      !dentroDeCodigo(indice, tramos) &&
      texto.slice(0, indice).trim() !== ""
    ) {
      return indice;
    }
  }
  return -1;
}

export function derivarTitular(texto: string): TitularNovedad {
  const limpio = texto.trim();
  const tramos = tramosDeCodigo(limpio);
  const separador = separadorEn(limpio, tramos);

  if (separador > 0 && separador <= LONGITUD_MAXIMA_TITULAR) {
    return {
      titular: limpio.slice(0, separador).trim(),
      detalle: limpio.slice(separador + 1).trim(),
    };
  }

  if (limpio.length <= LONGITUD_MAXIMA_TITULAR) {
    return { titular: limpio, detalle: "" };
  }

  const corte = ultimoEspacioValido(limpio, tramos);
  if (corte === -1) {
    return { titular: limpio, detalle: "" };
  }

  return {
    titular: `${limpio.slice(0, corte).trimEnd()}...`,
    detalle: limpio.slice(corte).trim(),
  };
}

export function trocearTexto(texto: string): TrozoNovedad[] {
  const trozos: TrozoNovedad[] = [];
  let posicion = 0;

  for (const coincidencia of texto.matchAll(PATRON_CODIGO)) {
    const inicio = coincidencia.index ?? 0;
    if (inicio > posicion) {
      trozos.push(...trocearReferencias(texto.slice(posicion, inicio)));
    }
    trozos.push({ texto: coincidencia[1] ?? "", codigo: true });
    posicion = inicio + coincidencia[0].length;
  }

  if (posicion < texto.length) {
    trozos.push(...trocearReferencias(texto.slice(posicion)));
  }

  return trozos;
}
