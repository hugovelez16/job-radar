import { fetchJson, HttpError, type FetchJsonOptions } from "../http.js";
import type { OfertaNormalizada } from "./types.js";
import { reemplazarEtiquetas } from "./html.js";

const BASE_URL = "https://boards-api.greenhouse.io/v1/boards";
// Con content=true el board entero llega en una sola respuesta (medido 2026-12: hasta 10 MB),
// por eso supera el limite por defecto de 5 MiB.
const MAX_BYTES_BOARD = 20 * 1024 * 1024;

export class BoardNoEncontradoError extends Error {
  constructor(
    readonly slug: string,
    options?: { cause?: unknown },
    ats = "Greenhouse",
  ) {
    super(`Board de ${ats} no encontrado: ${slug}`, options);
    this.name = "BoardNoEncontradoError";
  }
}

export class RespuestaInvalidaError extends Error {
  constructor(
    readonly slug: string,
    detalle: string,
    ats = "Greenhouse",
  ) {
    super(`Respuesta de ${ats} no valida para ${slug}: ${detalle}`);
    this.name = "RespuestaInvalidaError";
  }
}

const ENTIDADES = new Map<string, string>([
  ["amp", "&"],
  ["lt", "<"],
  ["gt", ">"],
  ["quot", '"'],
  ["apos", "'"],
  ["nbsp", " "],
  ["aacute", "\u00e1"],
  ["eacute", "\u00e9"],
  ["iacute", "\u00ed"],
  ["oacute", "\u00f3"],
  ["uacute", "\u00fa"],
  ["Aacute", "\u00c1"],
  ["Eacute", "\u00c9"],
  ["Iacute", "\u00cd"],
  ["Oacute", "\u00d3"],
  ["Uacute", "\u00da"],
  ["ntilde", "\u00f1"],
  ["Ntilde", "\u00d1"],
  ["uuml", "\u00fc"],
  ["Uuml", "\u00dc"],
  ["iquest", "\u00bf"],
  ["iexcl", "\u00a1"],
  ["ordf", "\u00aa"],
  ["ordm", "\u00ba"],
  ["hellip", "\u2026"],
  ["ndash", "\u2013"],
  ["mdash", "\u2014"],
  ["euro", "\u20ac"],
  ["laquo", "\u00ab"],
  ["raquo", "\u00bb"],
  ["middot", "\u00b7"],
  ["bull", "\u2022"],
]);

function codigoAcaracter(codigo: number, original: string): string {
  if (!Number.isInteger(codigo) || codigo <= 0 || codigo > 0x10ffff) {
    return original;
  }
  return String.fromCodePoint(codigo);
}

/** Decodifica entidades HTML en una sola pasada. */
export function decodificarEntidades(texto: string): string {
  return texto.replace(
    /&(#[xX][0-9a-fA-F]+|#[0-9]+|[a-zA-Z][a-zA-Z0-9]*);/g,
    (completa, cuerpo: string) => {
      if (cuerpo.startsWith("#x") || cuerpo.startsWith("#X")) {
        return codigoAcaracter(parseInt(cuerpo.slice(2), 16), completa);
      }
      if (cuerpo.startsWith("#")) {
        return codigoAcaracter(parseInt(cuerpo.slice(1), 10), completa);
      }
      return ENTIDADES.get(cuerpo) ?? completa;
    },
  );
}

const APERTURA_DE_BLOQUE =
  /^<\/?(?:p|br|li|ul|ol|div|h[1-6]|tr|td|th|table|section|article|header|footer|blockquote)\b/i;
// "</blockquote" y el caracter siguiente, que decide el limite de palabra.
const LARGO_APERTURA = 13;

/**
 * Greenhouse sirve el contenido como HTML escapado dentro de JSON:
 * se decodifica, se quitan etiquetas (las de bloque cuentan como espacio),
 * se decodifica de nuevo para las entidades que quedan (p. ej. &amp;amp;)
 * y se colapsan los espacios.
 */
export function htmlATexto(html: string): string {
  const decodificado = decodificarEntidades(html);
  // Dos pasadas: primero las de bloque (cuentan como espacio), despues el resto.
  const sinBloques = reemplazarEtiquetas(
    decodificado,
    (inicio) => (APERTURA_DE_BLOQUE.test(decodificado.slice(inicio, inicio + LARGO_APERTURA)) ? " " : undefined),
    "conservar",
  );
  const sinEtiquetas = reemplazarEtiquetas(sinBloques, () => "", "conservar");
  return decodificarEntidades(sinEtiquetas).replace(/\s+/g, " ").trim();
}

export function esRegistro(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === "object" && valor !== null && !Array.isArray(valor);
}

// La documentacion publica de la Job Board API de Greenhouse (developers.greenhouse.io/job-board.html)
// define pay_input_ranges con min_cents, max_cents, currency_type, title y blurb, sin campo de periodo;
// por eso no se incluye periodo.
function formatearSueldo(rangos: unknown): string | undefined {
  if (!Array.isArray(rangos)) {
    return undefined;
  }
  const primero: unknown = rangos[0];
  if (!esRegistro(primero)) {
    return undefined;
  }
  const { min_cents: min, max_cents: max, currency_type: moneda } = primero;
  if (typeof min !== "number" || typeof max !== "number" || typeof moneda !== "string") {
    return undefined;
  }
  return `${min / 100}-${max / 100} ${moneda}`;
}

export function parsearFecha(valor: unknown): Date | undefined {
  if (typeof valor !== "string") {
    return undefined;
  }
  const fecha = new Date(valor);
  return Number.isNaN(fecha.getTime()) ? undefined : fecha;
}

function normalizarJob(slug: string, job: unknown): OfertaNormalizada {
  if (!esRegistro(job)) {
    throw new RespuestaInvalidaError(slug, "job no es un objeto");
  }
  const { id, title, absolute_url: url } = job;
  if ((typeof id !== "number" && typeof id !== "string") || typeof title !== "string" || typeof url !== "string") {
    throw new RespuestaInvalidaError(slug, "job sin id, title o absolute_url");
  }
  const ubicacion = esRegistro(job.location) && typeof job.location.name === "string" ? job.location.name : "";
  const contenido = typeof job.content === "string" ? job.content : "";

  return {
    ats: "greenhouse",
    slug,
    idExterno: String(id),
    titulo: title,
    texto: htmlATexto(contenido),
    ubicacion,
    url,
    sueldo: formatearSueldo(job.pay_input_ranges),
    fechaPublicacion: parsearFecha(job.first_published),
  };
}

/**
 * Lista las ofertas publicas de un board de Greenhouse (endpoint Job Board API).
 */
export async function fetchGreenhouse(slug: string, opts: FetchJsonOptions = {}): Promise<OfertaNormalizada[]> {
  const url = `${BASE_URL}/${encodeURIComponent(slug)}/jobs?content=true`;

  let datos: unknown;
  try {
    datos = await fetchJson(url, { ...opts, maxBytes: opts.maxBytes ?? MAX_BYTES_BOARD });
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) {
      throw new BoardNoEncontradoError(slug, { cause: error });
    }
    throw error;
  }

  if (!esRegistro(datos) || !Array.isArray(datos.jobs)) {
    throw new RespuestaInvalidaError(slug, "falta el array jobs");
  }

  return datos.jobs.map((job: unknown) => normalizarJob(slug, job));
}
