import { fetchJson, HttpError, type FetchJsonOptions } from "../http.js";
import type { OfertaNormalizada } from "./types.js";
import { ubicacionConModalidad } from "./modalidad.js";
import {
  BoardNoEncontradoError,
  RespuestaInvalidaError,
  esRegistro,
  htmlATexto,
  parsearFecha,
} from "./greenhouse.js";

const BASE_URL = "https://api.ashbyhq.com/posting-api/job-board";

const PERIODOS: ReadonlyMap<string, string> = new Map([
  ["1 YEAR", "ano"],
  ["1 MONTH", "mes"],
  ["1 HOUR", "hora"],
  ["1 DAY", "dia"],
]);

function formatearSueldo(compensacion: unknown): string | undefined {
  if (!esRegistro(compensacion) || !Array.isArray(compensacion.summaryComponents)) {
    return undefined;
  }
  for (const componente of compensacion.summaryComponents) {
    if (!esRegistro(componente) || componente.compensationType !== "Salary") {
      continue;
    }
    const { minValue: min, maxValue: max, currencyCode: moneda, interval } = componente;
    if (typeof min !== "number" || typeof max !== "number" || typeof moneda !== "string") {
      continue;
    }
    const periodo = typeof interval === "string" ? PERIODOS.get(interval) : undefined;
    return periodo ? `${min}-${max} ${moneda}/${periodo}` : `${min}-${max} ${moneda}`;
  }
  return undefined;
}

const MODALIDADES_VALIDAS: ReadonlySet<string> = new Set(["Remote", "Hybrid", "OnSite"]);

// workplaceType si es uno de los valores conocidos; si no, isRemote === true es remoto.
function modalidadAshby(job: Record<string, unknown>): string | undefined {
  const { workplaceType, isRemote } = job;
  if (typeof workplaceType === "string" && MODALIDADES_VALIDAS.has(workplaceType)) {
    return workplaceType;
  }
  return isRemote === true ? "Remote" : undefined;
}

function normalizarJob(name: string, job: unknown): OfertaNormalizada {
  if (!esRegistro(job)) {
    throw new RespuestaInvalidaError(name, "job no es un objeto", "Ashby");
  }
  const { id, title, jobUrl: url } = job;
  if (typeof id !== "string" || typeof title !== "string" || typeof url !== "string") {
    throw new RespuestaInvalidaError(name, "job sin id, title o jobUrl", "Ashby");
  }
  const ubicacionAts = typeof job.location === "string" ? job.location : "";
  const ubicacion = ubicacionConModalidad(ubicacionAts, modalidadAshby(job));
  const { descriptionPlain, descriptionHtml } = job;
  let texto = "";
  if (typeof descriptionPlain === "string") {
    texto = descriptionPlain;
  } else if (typeof descriptionHtml === "string") {
    texto = htmlATexto(descriptionHtml);
  }

  return {
    ats: "ashby",
    slug: name,
    idExterno: id,
    titulo: title,
    texto,
    ubicacion,
    url,
    sueldo: formatearSueldo(job.compensation),
    fechaPublicacion: parsearFecha(job.publishedAt),
  };
}

/**
 * Lista las ofertas publicas de un job board de Ashby (endpoint Posting API).
 * Descarta los jobs marcados como no listados (isListed === false).
 */
export async function fetchAshby(name: string, opts: FetchJsonOptions = {}): Promise<OfertaNormalizada[]> {
  const url = `${BASE_URL}/${encodeURIComponent(name)}?includeCompensation=true`;

  let datos: unknown;
  try {
    datos = await fetchJson(url, opts);
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) {
      throw new BoardNoEncontradoError(name, { cause: error }, "Ashby");
    }
    throw error;
  }

  if (!esRegistro(datos) || !Array.isArray(datos.jobs)) {
    throw new RespuestaInvalidaError(name, "falta el array jobs", "Ashby");
  }

  return datos.jobs
    .filter((job: unknown) => !esRegistro(job) || job.isListed !== false)
    .map((job: unknown) => normalizarJob(name, job));
}
