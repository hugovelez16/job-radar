// Formato del resumen de ofertas nuevas para Telegram.

// Limite de un mensaje de Telegram, medido en unidades UTF-16 (.length).
export const LIMITE_TELEGRAM = 4096;

const MAX_CAMPO = 200;
const SUFIJO_TRUNCADO = "...";
const SIN_UBICACION = "Sin indicar";

export interface OfertaResumen {
  id: number;
  titulo: string;
  empresa: string;
  ubicacion: string | null;
  sueldo: string | null;
}

function truncar(texto: string): string {
  if (texto.length <= MAX_CAMPO) {
    return texto;
  }
  let corte = MAX_CAMPO - SUFIJO_TRUNCADO.length;
  // No partir un par de sustitutos (surrogate pair) por la mitad.
  const codigo = texto.charCodeAt(corte - 1);
  if (codigo >= 0xd800 && codigo <= 0xdbff) {
    corte--;
  }
  return `${texto.slice(0, corte)}${SUFIJO_TRUNCADO}`;
}

function quitarBarrasFinales(url: string): string {
  return url.replace(/\/+$/, "");
}

export function formatearOferta(oferta: OfertaResumen, webBaseUrl: string): string {
  const lineas = [
    `Puesto: ${truncar(oferta.titulo)}`,
    `Empresa: ${truncar(oferta.empresa)}`,
    `Ubicacion: ${oferta.ubicacion ? truncar(oferta.ubicacion) : SIN_UBICACION}`,
  ];
  if (oferta.sueldo) {
    lineas.push(`Sueldo: ${truncar(oferta.sueldo)}`);
  }
  lineas.push(`${quitarBarrasFinales(webBaseUrl)}/ofertas/${oferta.id}`);
  return lineas.join("\n");
}

/**
 * Divide el resumen en mensajes de como mucho LIMITE_TELEGRAM caracteres.
 * Ninguna oferta se parte entre dos mensajes. La primera parte lleva la cabecera
 * con el total de ofertas. Devuelve [] si no hay ofertas.
 */
export function dividirResumen(ofertas: OfertaResumen[], webBaseUrl: string): string[] {
  if (ofertas.length === 0) {
    return [];
  }

  const bloques = ofertas.map((oferta) => formatearOferta(oferta, webBaseUrl));
  const cabecera = `Ofertas nuevas: ${ofertas.length}\n\n`;
  const partes: string[] = [];
  let actuales: string[] = [];

  const ensamblar = (bloquesParte: string[]): string =>
    (partes.length === 0 ? cabecera : "") + bloquesParte.join("\n\n");

  for (const bloque of bloques) {
    const candidatos = [...actuales, bloque];
    if (actuales.length === 0 || ensamblar(candidatos).length <= LIMITE_TELEGRAM) {
      actuales = candidatos;
    } else {
      partes.push(ensamblar(actuales));
      actuales = [bloque];
    }
  }
  if (actuales.length > 0) {
    partes.push(ensamblar(actuales));
  }

  return partes;
}
