import { estadoOfertaEnum, type EstadoDetalleOferta } from "@job-radar/db";

export const MAX_NOTA = 2000;

export type EstadoManualOferta = Exclude<EstadoDetalleOferta, "rechazada_por_agente">;

export const ESTADOS_MANUALES: readonly EstadoManualOferta[] =
  estadoOfertaEnum.enumValues.filter(
    (estado): estado is EstadoManualOferta => estado !== "rechazada_por_agente",
  );

export function esEstadoManual(estado: string): estado is EstadoManualOferta {
  return ESTADOS_MANUALES.includes(estado as EstadoManualOferta);
}

export type CodigoErrorFormulario =
  | "formulario_invalido"
  | "estado_invalido"
  | "fecha_cv_invalida"
  | "nota_demasiado_larga";

export const MENSAJES_ERROR_FORMULARIO: Record<CodigoErrorFormulario, string> = {
  formulario_invalido: "El formulario no es valido",
  estado_invalido: "El estado no es valido",
  fecha_cv_invalida: "La fecha de envio del CV no es valida",
  nota_demasiado_larga: `La nota no puede superar ${MAX_NOTA} caracteres`,
};

export function mensajeErrorFormulario(
  valor: string | string[] | undefined,
): string | undefined {
  if (typeof valor !== "string" || !Object.hasOwn(MENSAJES_ERROR_FORMULARIO, valor)) {
    return undefined;
  }
  return MENSAJES_ERROR_FORMULARIO[valor as CodigoErrorFormulario];
}

const PREFIJO_CV = "CV enviado: ";
const PATRON_FECHA = /^\d{4}-\d{2}-\d{2}$/;
const PATRON_LINEA_CV = /^CV enviado: (\d{4}-\d{2}-\d{2})$/;

// Subconjunto de FormData que usa el parseo; permite probarlo sin peticion real.
export interface CamposFormulario {
  get(nombre: string): unknown;
}

export type ResultadoFormulario =
  | { ok: true; estado: EstadoManualOferta; notas: string | null }
  | { ok: false; codigo: CodigoErrorFormulario; error: string };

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
  if (typeof estado !== "string" || !esEstadoManual(estado)) {
    return {
      ok: false,
      codigo: "estado_invalido",
      error: MENSAJES_ERROR_FORMULARIO.estado_invalido,
    };
  }

  const nota = texto(campos.get("nota"));
  const cvEnviado = texto(campos.get("cvEnviado"));
  if (cvEnviado !== "" && !fechaValida(cvEnviado)) {
    return {
      ok: false,
      codigo: "fecha_cv_invalida",
      error: MENSAJES_ERROR_FORMULARIO.fecha_cv_invalida,
    };
  }
  if (nota.length > MAX_NOTA) {
    return {
      ok: false,
      codigo: "nota_demasiado_larga",
      error: MENSAJES_ERROR_FORMULARIO.nota_demasiado_larga,
    };
  }

  return {
    ok: true,
    estado,
    notas: componerNotas(nota, cvEnviado),
  };
}
