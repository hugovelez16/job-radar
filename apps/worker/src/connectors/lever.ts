import { fetchJson, HttpError, type FetchJsonOptions } from "../http.js";
import type { OfertaNormalizada } from "./types.js";
import { ubicacionConModalidad } from "./modalidad.js";
import {
  BoardNoEncontradoError,
  RespuestaInvalidaError,
  esRegistro,
  htmlATexto,
} from "./greenhouse.js";

const BASE_URL = "https://api.lever.co/v0/postings";

/** Periodos de salaryRange.interval de la Postings API de Lever (salaryRange: currency, interval, min, max). */
const PERIODOS: ReadonlyMap<string, string> = new Map([
  ["per-year-salary", "ano"],
  ["per-month-salary", "mes"],
  ["per-day-salary", "dia"],
  ["per-hour-wage", "hora"],
]);

function parsearFechaEpoch(valor: unknown): Date | undefined {
  if (typeof valor !== "number") {
    return undefined;
  }
  const fecha = new Date(valor);
  return Number.isNaN(fecha.getTime()) ? undefined : fecha;
}

function formatearSueldo(rango: unknown): string | undefined {
  if (!esRegistro(rango)) {
    return undefined;
  }
  const { min, max, currency: moneda, interval } = rango;
  if (typeof min !== "number" || typeof max !== "number" || typeof moneda !== "string") {
    return undefined;
  }
  const periodo = typeof interval === "string" ? PERIODOS.get(interval) : undefined;
  return periodo ? `${min}-${max} ${moneda}/${periodo}` : `${min}-${max} ${moneda}`;
}

function normalizarPosting(slug: string, posting: unknown): OfertaNormalizada {
  if (!esRegistro(posting)) {
    throw new RespuestaInvalidaError(slug, "posting no es un objeto", "Lever");
  }
  const { id, text: titulo, hostedUrl: url } = posting;
  if (typeof id !== "string" || typeof titulo !== "string" || typeof url !== "string") {
    throw new RespuestaInvalidaError(slug, "posting sin id, text o hostedUrl", "Lever");
  }
  const categorias = esRegistro(posting.categories) ? posting.categories : {};
  const ubicacionAts = typeof categorias.location === "string" ? categorias.location : "";
  const workplaceType = typeof posting.workplaceType === "string" ? posting.workplaceType : undefined;
  const ubicacion = ubicacionConModalidad(ubicacionAts, workplaceType);
  const { descriptionPlain, description } = posting;
  let texto = "";
  if (typeof descriptionPlain === "string") {
    texto = descriptionPlain;
  } else if (typeof description === "string") {
    texto = htmlATexto(description);
  }

  return {
    ats: "lever",
    slug,
    idExterno: id,
    titulo,
    texto,
    ubicacion,
    url,
    sueldo: formatearSueldo(posting.salaryRange),
    fechaPublicacion: parsearFechaEpoch(posting.createdAt),
  };
}

/**
 * Lista las ofertas publicas de un sitio de Lever (endpoint Postings API en modo json).
 */
export async function fetchLever(slug: string, opts: FetchJsonOptions = {}): Promise<OfertaNormalizada[]> {
  const url = `${BASE_URL}/${encodeURIComponent(slug)}?mode=json`;

  let datos: unknown;
  try {
    datos = await fetchJson(url, opts);
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) {
      throw new BoardNoEncontradoError(slug, { cause: error }, "Lever");
    }
    throw error;
  }

  if (!Array.isArray(datos)) {
    throw new RespuestaInvalidaError(slug, "la respuesta no es un array", "Lever");
  }

  return datos.map((posting: unknown) => normalizarPosting(slug, posting));
}
