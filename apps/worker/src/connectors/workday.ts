import { fetchJson, HttpError, type FetchJsonOptions } from "../http.js";
import type { OfertaNormalizada } from "./types.js";
import {
  BoardNoEncontradoError,
  RespuestaInvalidaError,
  esRegistro,
  htmlATexto,
  parsearFecha,
} from "./greenhouse.js";

const ATS = "Workday";
// Formato del slug: <tenant>.wd<N>/<sitio>, por ejemplo acme.wd3/ExternalCareers.
const SLUG_VALIDO = /^([A-Za-z0-9-]+)\.wd(\d+)\/([A-Za-z0-9_.-]+)$/;
const LIMITE_PAGINA = 20;
const MAX_OFERTAS_POR_DEFECTO = 300;
const PAUSA_MS_POR_DEFECTO = 500;

export interface WorkdayOptions extends FetchJsonOptions {
  pausaMs?: number;
  maxOfertas?: number;
}

interface PostingListado {
  externalPath: string;
  titulo: string;
  ubicacion: string;
}

function esperaReal(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function cadena(valor: unknown): string | undefined {
  return typeof valor === "string" && valor.trim() !== "" ? valor : undefined;
}

function construirBase(slug: string): string {
  const coincidencia = SLUG_VALIDO.exec(slug);
  if (!coincidencia) {
    throw new RespuestaInvalidaError(slug, "slug no valido, se espera <tenant>.wd<N>/<sitio>", ATS);
  }
  const [, tenant = "", numero = "", sitio = ""] = coincidencia;
  const host = `${encodeURIComponent(tenant)}.wd${numero}.myworkdayjobs.com`;
  return `https://${host}/wday/cxs/${encodeURIComponent(tenant)}/${encodeURIComponent(sitio)}`;
}

function leerPaginaListado(slug: string, datos: unknown): { total: number; postings: unknown[] } {
  const jobPostings = esRegistro(datos) ? datos.jobPostings : undefined;
  if (!Array.isArray(jobPostings)) {
    throw new RespuestaInvalidaError(slug, "jobPostings no es un array", ATS);
  }
  const total = esRegistro(datos) && typeof datos.total === "number" ? datos.total : 0;
  return { total, postings: jobPostings };
}

function leerPostingListado(slug: string, posting: unknown): PostingListado {
  if (!esRegistro(posting) || typeof posting.externalPath !== "string") {
    throw new RespuestaInvalidaError(slug, "posting sin externalPath", ATS);
  }
  return {
    externalPath: posting.externalPath,
    titulo: typeof posting.title === "string" ? posting.title : "",
    ubicacion: typeof posting.locationsText === "string" ? posting.locationsText : "",
  };
}

function normalizarDetalle(slug: string, posting: PostingListado, datos: unknown): OfertaNormalizada {
  const info = esRegistro(datos) ? datos.jobPostingInfo : undefined;
  if (!esRegistro(info)) {
    throw new RespuestaInvalidaError(slug, "detalle sin jobPostingInfo", ATS);
  }
  const url = cadena(info.externalUrl);
  if (url === undefined) {
    throw new RespuestaInvalidaError(slug, "detalle sin externalUrl", ATS);
  }
  const ultimoSegmento = posting.externalPath.split("/").pop() ?? "";
  const idExterno = cadena(info.jobReqId) ?? cadena(ultimoSegmento);
  if (idExterno === undefined) {
    throw new RespuestaInvalidaError(slug, "no se pudo determinar el id de la oferta", ATS);
  }

  return {
    ats: "workday",
    slug,
    idExterno,
    titulo: cadena(info.title) ?? posting.titulo,
    texto: typeof info.jobDescription === "string" ? htmlATexto(info.jobDescription) : "",
    ubicacion: cadena(info.location) ?? posting.ubicacion,
    url,
    fechaPublicacion: parsearFecha(info.startDate),
  };
}

/**
 * Lista las ofertas publicas de un sitio de Workday (API CXS que usa la propia pagina de ofertas).
 * Pagina el listado, descarta duplicados por externalPath, pide el detalle de cada oferta y
 * omite las que devuelven 404. Sueldo no se publica en Workday, por lo que queda indefinido.
 */
export async function fetchWorkday(slug: string, opts: WorkdayOptions = {}): Promise<OfertaNormalizada[]> {
  const { pausaMs = PAUSA_MS_POR_DEFECTO, maxOfertas = MAX_OFERTAS_POR_DEFECTO, ...resto } = opts;
  const sleep = resto.sleep ?? esperaReal;
  const fetchOpts: FetchJsonOptions = { ...resto, sleep };
  const base = construirBase(slug);

  let peticiones = 0;
  async function pedir(url: string, method: "GET" | "POST", cuerpo?: unknown): Promise<unknown> {
    if (peticiones > 0) {
      await sleep(pausaMs);
    }
    peticiones++;
    return fetchJson(url, { ...fetchOpts, method, body: cuerpo });
  }

  const postings: PostingListado[] = [];
  const vistos = new Set<string>();
  let offset = 0;
  let total: number;
  do {
    let datos: unknown;
    try {
      datos = await pedir(`${base}/jobs`, "POST", {
        appliedFacets: {},
        limit: LIMITE_PAGINA,
        offset,
        searchText: "",
      });
    } catch (error) {
      if (error instanceof HttpError && error.status === 404) {
        throw new BoardNoEncontradoError(slug, { cause: error }, ATS);
      }
      throw error;
    }

    const pagina = leerPaginaListado(slug, datos);
    total = pagina.total;
    if (pagina.postings.length === 0) {
      break;
    }
    for (const bruto of pagina.postings) {
      const posting = leerPostingListado(slug, bruto);
      if (!vistos.has(posting.externalPath)) {
        vistos.add(posting.externalPath);
        postings.push(posting);
      }
    }
    offset += pagina.postings.length;
  } while (offset < total && postings.length < maxOfertas);

  const ofertas: OfertaNormalizada[] = [];
  for (const posting of postings.slice(0, maxOfertas)) {
    let detalle: unknown;
    try {
      detalle = await pedir(`${base}${posting.externalPath}`, "GET");
    } catch (error) {
      if (error instanceof HttpError && error.status === 404) {
        continue;
      }
      throw error;
    }
    ofertas.push(normalizarDetalle(slug, posting, detalle));
  }
  return ofertas;
}
