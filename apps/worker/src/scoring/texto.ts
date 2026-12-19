// Normalizacion de texto y busqueda de palabras completas. Comparten reglas,
// ubicacion y baremo.

export function normalizarTexto(texto: string): string {
  return texto.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

function escaparRegex(texto: string): string {
  return texto.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Ambos textos deben venir ya normalizados. La palabra puede contener espacios,
// puntos o guiones (p. ej. "u.s." o "ee. uu."). Es palabra completa si no va
// pegada a otro caracter alfanumerico por ninguno de los dos lados.
export function contienePalabra(textoNormalizado: string, palabraNormalizada: string): boolean {
  const patron = new RegExp(
    `(?:^|[^a-z0-9])${escaparRegex(palabraNormalizada)}(?:$|[^a-z0-9])`,
  );
  return patron.test(textoNormalizado);
}
