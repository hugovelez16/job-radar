/**
 * Sustituye etiquetas en un solo recorrido hacia delante con indexOf (lineal, sin regex sobre el
 * contenido no confiable completo). `sustituto` recibe la posicion de cada "<" y devuelve el texto
 * que reemplaza la etiqueta (desde ese "<" hasta el siguiente ">"), o undefined si ese "<" se conserva.
 * Si la etiqueta no tiene ">", el resto se conserva tal cual o se descarta segun `sinCierre`.
 */
export function reemplazarEtiquetas(
  html: string,
  sustituto: (inicio: number) => string | undefined,
  sinCierre: "conservar" | "descartar",
): string {
  const partes: string[] = [];
  let copiado = 0;
  let inicio = html.indexOf("<");
  while (inicio !== -1) {
    const reemplazo = sustituto(inicio);
    if (reemplazo === undefined) {
      inicio = html.indexOf("<", inicio + 1);
      continue;
    }
    const fin = html.indexOf(">", inicio + 1);
    if (fin === -1) {
      if (sinCierre === "descartar") {
        partes.push(html.slice(copiado, inicio), reemplazo);
        copiado = html.length;
      }
      break;
    }
    partes.push(html.slice(copiado, inicio), reemplazo);
    copiado = fin + 1;
    inicio = html.indexOf("<", copiado);
  }
  partes.push(html.slice(copiado));
  return partes.join("");
}
