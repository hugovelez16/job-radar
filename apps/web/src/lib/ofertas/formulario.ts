import { estadoOfertaEnum, type EstadoDetalleOferta } from "@job-radar/db";

export const MAX_NOTA = 2000;

const ESTADOS: readonly string[] = estadoOfertaEnum.enumValues;
const PREFIJO_CV = "CV enviado: ";
const PATRON_FECHA = /^\d{4}-\d{2}-\d{2}$/;
const PATRON_LINEA_CV = /^CV enviado: (\d{4}-\d{2}-\d{2})$/;

// Subconjunto de FormData que usa el parseo; permite probarlo sin peticion real.
export interface CamposFormulario {
  get(nombre: string): unknown;
}

export type ResultadoFormulario =
  | { ok: true; estado: EstadoDetalleOferta; notas: string | null }
  | { ok: false; error: string };

function texto(valor: unknown): string {
  return typeof valor === "string" ? valor.trim() : "";
}

// Fecha AAAA-MM-DD que existe en el calendario (rechaza 2026-02-30).
function fechaValida(fecha: string): boolean {
  if (!PATRON_FECHA.test(fecha)) {
    return false;
  }
  const instante = new Date(`${fecha}T00:00:00Z`);
  return !Number.isNaN(instante.getTime()) && instante.toISOString().slice(0, 10) === fecha;
}

/**
 * Une la fecha de envio del CV y la nota en un solo texto.
 * La fecha, si existe, va en la primera linea: "CV enviado: AAAA-MM-DD".
 * Devuelve null si ambos campos estan vacios.
 */
export function componerNotas(nota: string, cvEnviado: string): string | null {
  const lineas: string[] = [];
  const fecha = cvEnviado.trim();
  const notaLimpia = nota.trim();
  if (fecha !== "") {
    lineas.push(`${PREFIJO_CV}${fecha}`);
  }
  if (notaLimpia !== "") {
    lineas.push(notaLimpia);
  }
  return lineas.length > 0 ? lineas.join("\n") : null;
}

/** Inversa de componerNotas: separa la fecha de CV de la nota. */
export function separarNotas(notas: string | null): { nota: string; cvEnviado: string } {
  if (notas === null) {
    return { nota: "", cvEnviado: "" };
  }
  const [primera, ...resto] = notas.split("\n");
  const coincidencia = PATRON_LINEA_CV.exec(primera ?? "");
  const fecha = coincidencia?.[1];
  if (fecha === undefined) {
    return { nota: notas, cvEnviado: "" };
  }
  return { nota: resto.join("\n"), cvEnviado: fecha };
}

/** Valida los campos del formulario de detalle (estado, nota, cvEnviado). */
export function parsearFormulario(campos: CamposFormulario): ResultadoFormulario {
  const estado = campos.get("estado");
  if (typeof estado !== "string" || !ESTADOS.includes(estado)) {
    return { ok: false, error: "El estado no es valido" };
  }

  const nota = texto(campos.get("nota"));
  const cvEnviado = texto(campos.get("cvEnviado"));
  if (cvEnviado !== "" && !fechaValida(cvEnviado)) {
    return { ok: false, error: "La fecha de envio del CV no es valida" };
  }
  if (nota.length > MAX_NOTA) {
    return { ok: false, error: `La nota no puede superar ${MAX_NOTA} caracteres` };
  }

  return {
    ok: true,
    estado: estado as EstadoDetalleOferta,
    notas: componerNotas(nota, cvEnviado),
  };
}
