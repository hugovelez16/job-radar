const SUFIJOS_LEGALES = new Set([
  "sl",
  "slu",
  "sa",
  "sau",
  "sll",
  "inc",
  "ltd",
  "llc",
  "gmbh",
  "ag",
  "bv",
  "plc",
  "sas",
  "srl",
  "spa",
  "corp",
  "co",
]);

/** Minusculas, sin diacriticos ni puntuacion y sin sufijos legales finales. */
export function normalizarNombre(nombre: string): string {
  const base = nombre
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/\./g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  const palabras = base === "" ? [] : base.split(" ");
  while (palabras.length > 0 && SUFIJOS_LEGALES.has(palabras[palabras.length - 1] as string)) {
    palabras.pop();
  }
  return palabras.join(" ");
}

/** Slugs a probar en los ATS: el de la fuente, con guiones y sin separadores. */
export function slugsCandidatos(nombre: string, slugFuente?: string): string[] {
  const normalizado = normalizarNombre(nombre);
  if (normalizado === "") {
    return [];
  }
  const lista: string[] = [];
  if (slugFuente !== undefined && /^[a-z0-9-]+$/.test(slugFuente)) {
    lista.push(slugFuente);
  }
  lista.push(normalizado.replace(/ /g, "-"), normalizado.replace(/ /g, ""));
  return [...new Set(lista)].slice(0, 2);
}
