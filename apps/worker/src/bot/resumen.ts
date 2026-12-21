// Formato del resumen de ofertas nuevas para Telegram. Cada oferta se envia en su propio
// mensaje (ver enviar-resumen.ts), por lo que aqui solo se formatea texto.

const MAX_CAMPO = 200;
const SUFIJO_TRUNCADO = "...";
const SIN_UBICACION = "Sin indicar";
const ETIQUETA_DESTACADA = "[DESTACADA]";

export interface OfertaResumen {
  id: number;
  titulo: string;
  empresa: string;
  ubicacion: string | null;
  sueldo: string | null;
  // Ultima puntuacion de la oferta o null si aun no tiene.
  puntuacion: number | null;
  // La oferta publica un unico correo de contacto y el envio de candidaturas esta activo.
  puedeCandidatar: boolean;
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

/** Una oferta es destacada cuando tiene puntuacion igual o superior al umbral. */
export function esDestacada(oferta: OfertaResumen, umbral: number): boolean {
  return oferta.puntuacion !== null && oferta.puntuacion >= umbral;
}

/**
 * Devuelve una copia con las destacadas primero (puntuacion descendente, orden
 * estable) y, despues, el resto en el orden recibido. No modifica la entrada.
 */
export function ordenarParaResumen(ofertas: OfertaResumen[], umbral: number): OfertaResumen[] {
  const destacadas = ofertas
    .filter((oferta) => esDestacada(oferta, umbral))
    .sort((a, b) => (b.puntuacion ?? 0) - (a.puntuacion ?? 0));
  const resto = ofertas.filter((oferta) => !esDestacada(oferta, umbral));
  return [...destacadas, ...resto];
}

/** Cabecera del resumen: total de ofertas y, si las hay, el recuento de destacadas. */
export function cabeceraResumen(ofertas: OfertaResumen[], umbral: number): string {
  const lineas = [`Ofertas nuevas: ${ofertas.length}`];
  const destacadas = ofertas.filter((oferta) => esDestacada(oferta, umbral)).length;
  if (destacadas > 0) {
    lineas.push(`Destacadas (puntuacion >= ${umbral}): ${destacadas}`);
  }
  return lineas.join("\n");
}

export function formatearOferta(
  oferta: OfertaResumen,
  webBaseUrl: string,
  umbral: number,
): string {
  const lineas: string[] = [];
  if (oferta.puntuacion !== null) {
    lineas.push(
      esDestacada(oferta, umbral)
        ? `${ETIQUETA_DESTACADA} Puntuacion: ${oferta.puntuacion}`
        : `Puntuacion: ${oferta.puntuacion}`,
    );
  }
  lineas.push(
    `Puesto: ${truncar(oferta.titulo)}`,
    `Empresa: ${truncar(oferta.empresa)}`,
    `Ubicacion: ${oferta.ubicacion ? truncar(oferta.ubicacion) : SIN_UBICACION}`,
  );
  if (oferta.sueldo) {
    lineas.push(`Sueldo: ${truncar(oferta.sueldo)}`);
  }
  lineas.push(`${quitarBarrasFinales(webBaseUrl)}/ofertas/${oferta.id}`);
  return lineas.join("\n");
}
