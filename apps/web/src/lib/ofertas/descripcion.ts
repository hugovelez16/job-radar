// Estructura el texto plano de una oferta en bloques (titulo, parrafo, lista) para pintarlo con
// etiquetas semanticas. Es pura y determinista: no interpreta HTML ni descarta texto (salvo los
// marcadores de vineta y los dos puntos finales de un encabezado).

export interface ItemLista {
  texto: string;
  subitems: string[];
}

export type Bloque =
  | { tipo: "titulo"; texto: string }
  | { tipo: "parrafo"; texto: string }
  | { tipo: "lista"; items: ItemLista[] };

type Linea =
  | { clase: "blanca" }
  | { clase: "texto"; texto: string }
  | { clase: "item"; sangria: number; texto: string };

const MAX_TITULO = 80;
const MAX_PARRAFO = 700;
const MARCADOR = /^(\s*)(?:[-*\u2022\u2013\u00b7]|\d+[.)])\s+(\S.*)$/;
const VINETA_EN_LINEA = /\s[\u2022\u00b7]\s/;

function limpiar(texto: string): string {
  return texto.replace(/\s+/g, " ").trim();
}

function clasificarSegmento(segmento: string): Linea {
  const coincidencia = MARCADOR.exec(segmento);
  if (coincidencia) {
    return { clase: "item", sangria: (coincidencia[1] ?? "").length, texto: limpiar(coincidencia[2] ?? "") };
  }
  const texto = limpiar(segmento);
  return texto === "" ? { clase: "blanca" } : { clase: "texto", texto };
}

function leerLineas(entrada: string): Linea[] {
  const resultado: Linea[] = [];
  for (const cruda of entrada.split(/\r\n|\r|\n/)) {
    const linea = cruda.replace(/\s+$/, "");
    if (linea.trim() === "") {
      resultado.push({ clase: "blanca" });
      continue;
    }
    const partes = linea.split(VINETA_EN_LINEA);
    const primera = clasificarSegmento(partes[0] ?? "");
    resultado.push(primera);
    if (partes.length > 1) {
      const sangria = primera.clase === "item" ? primera.sangria : 0;
      for (const resto of partes.slice(1)) {
        const texto = limpiar(resto);
        if (texto !== "") {
          resultado.push({ clase: "item", sangria, texto });
        }
      }
    }
  }
  return resultado;
}

// Devuelve el texto del encabezado (sin los dos puntos finales) o null si la linea no lo es.
function comoTitulo(texto: string): string | null {
  if (texto.length > MAX_TITULO) {
    return null;
  }
  if (texto.endsWith(":")) {
    const sinPuntos = texto.slice(0, -1).trim();
    return sinPuntos === "" ? null : sinPuntos;
  }
  const letras = texto.match(/\p{L}/gu) ?? [];
  const esMayusculas = letras.length >= 3 && texto === texto.toUpperCase() && texto !== texto.toLowerCase();
  if (esMayusculas && !texto.endsWith(".")) {
    return texto;
  }
  return null;
}

// Parte un parrafo largo en limites de frase; una frase que supera el limite se conserva entera.
function partirParrafo(texto: string): string[] {
  if (texto.length <= MAX_PARRAFO) {
    return [texto];
  }
  const frases = texto.split(/(?<=[.!?])\s+/);
  const trozos: string[] = [];
  let actual = "";
  for (const frase of frases) {
    if (actual === "") {
      actual = frase;
    } else if (actual.length + 1 + frase.length <= MAX_PARRAFO) {
      actual = `${actual} ${frase}`;
    } else {
      trozos.push(actual);
      actual = frase;
    }
  }
  if (actual !== "") {
    trozos.push(actual);
  }
  return trozos;
}

export function estructurarDescripcion(texto: string): Bloque[] {
  const bloques: Bloque[] = [];
  let parrafo: string[] = [];
  let lista: ItemLista[] | null = null;
  let sangriaBase = 0;

  const cerrarParrafo = (): void => {
    if (parrafo.length > 0) {
      for (const trozo of partirParrafo(parrafo.join(" "))) {
        bloques.push({ tipo: "parrafo", texto: trozo });
      }
      parrafo = [];
    }
  };
  const cerrarLista = (): void => {
    lista = null;
  };

  for (const linea of leerLineas(texto)) {
    if (linea.clase === "blanca") {
      cerrarParrafo();
      cerrarLista();
      continue;
    }
    if (linea.clase === "item") {
      cerrarParrafo();
      if (lista === null) {
        const nueva: ItemLista[] = [];
        lista = nueva;
        sangriaBase = linea.sangria;
        bloques.push({ tipo: "lista", items: nueva });
      }
      const ultimo = lista[lista.length - 1];
      if (ultimo !== undefined && linea.sangria > sangriaBase) {
        ultimo.subitems.push(linea.texto);
      } else {
        lista.push({ texto: linea.texto, subitems: [] });
      }
      continue;
    }
    cerrarLista();
    const titulo = comoTitulo(linea.texto);
    if (titulo !== null) {
      cerrarParrafo();
      bloques.push({ tipo: "titulo", texto: titulo });
    } else {
      parrafo.push(linea.texto);
    }
  }
  cerrarParrafo();
  return bloques;
}
