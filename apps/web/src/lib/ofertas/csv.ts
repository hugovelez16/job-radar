import type { Candidatura } from "@job-radar/db";
import { separarNotas } from "./formulario";

export interface FilaCsv {
  empresa: string;
  puesto: string;
  fecha: string;
  estado: string;
  nota: string;
  enlace: string;
}

const CABECERA = ["empresa", "puesto", "fecha", "estado", "nota", "enlace"];
const FIN_DE_LINEA = "\r\n";
// Caracteres que hacen que una hoja de calculo interprete el campo como formula.
// Se ignoran los espacios y caracteres de control iniciales, que algunas hojas descartan.
const PATRON_FORMULA = /^[\s\p{Cc}]*[=+\-@]|^[\t\r]/u;
// Caracteres que obligan a encerrar el campo entre comillas (RFC 4180).
const PATRON_ESCAPADO = /[",\n\r]/;

/**
 * Escapa un campo CSV. Primero neutraliza las formulas anteponiendo un apostrofe;
 * despues, si hace falta, encierra el campo entre comillas duplicando las internas.
 */
export function escaparCampo(valor: string): string {
  const neutralizado = PATRON_FORMULA.test(valor) ? `'${valor}` : valor;
  if (!PATRON_ESCAPADO.test(neutralizado)) {
    return neutralizado;
  }
  return `"${neutralizado.replace(/"/g, '""')}"`;
}

/** Genera el CSV completo: cabecera y una fila por entrada, separadas y terminadas en CRLF. */
export function generarCsv(filas: readonly FilaCsv[]): string {
  const lineas = [
    CABECERA,
    ...filas.map((fila) => [
      fila.empresa,
      fila.puesto,
      fila.fecha,
      fila.estado,
      fila.nota,
      fila.enlace,
    ]),
  ];
  return lineas.map((campos) => campos.map(escaparCampo).join(",") + FIN_DE_LINEA).join("");
}

/**
 * Convierte una candidatura en fila CSV. La fecha es la de envio del CV si esta en las notas;
 * si no, la de actualizacion en UTC (AAAA-MM-DD).
 */
export function construirFilaCsv(candidatura: Candidatura): FilaCsv {
  const { nota, cvEnviado } = separarNotas(candidatura.notas);
  return {
    empresa: candidatura.empresa,
    puesto: candidatura.titulo,
    fecha: cvEnviado !== "" ? cvEnviado : candidatura.actualizadoEn.toISOString().slice(0, 10),
    estado: candidatura.estado,
    nota,
    enlace: candidatura.url,
  };
}
