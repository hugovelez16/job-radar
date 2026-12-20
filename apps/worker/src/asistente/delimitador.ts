import { randomBytes } from "node:crypto";

// Delimitador aleatorio por mensaje (ADR-0006, punto 3). El contenido no confiable va entre marcas
// que incluyen el delimitador, y el delimitador se elimina del contenido antes de insertarlo, de
// modo que una oferta no puede cerrar el bloque ni abrir uno falso.

export function generarDelimitador(): string {
  return `DATOS_${randomBytes(16).toString("hex")}`;
}

// Elimina todas las apariciones del delimitador, tambien las que aparezcan al juntar los restos.
export function sanearContenido(texto: string, delimitador: string): string {
  let limpio = texto;
  while (limpio.includes(delimitador)) {
    limpio = limpio.split(delimitador).join("");
  }
  return limpio;
}

export function envolver(etiqueta: string, texto: string, delimitador: string): string {
  const cuerpo = sanearContenido(texto, delimitador);
  return `<<${delimitador}:INICIO ${etiqueta}>>\n${cuerpo}\n<<${delimitador}:FIN ${etiqueta}>>`;
}
