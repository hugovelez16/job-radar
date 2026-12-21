import { fetchJson, HttpError, RedError, type FetchJsonOptions } from "../http.js";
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
// Tope de detalles omitidos por fallo (no 404): el mayor de 5 y el 10 % de los detalles pedidos.
// Por encima se relanza el ultimo error para no dar por buena una lectura casi vacia.
const OMITIDAS_MINIMO = 5;
const OMITIDAS_PROPORCION = 0.1;

export interface WorkdayOptions extends FetchJsonOptions {
  pausaMs?: number;
  maxOfertas?: number;
}

export interface ResultadoWorkday {
  ofertas: OfertaNormalizada[];
  // Detalles que fallaron (HTTP distinto de 404 o error de red) y se dejaron fuera.
  omitidas: number;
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
 * Pagina el listado, descarta duplicados por externalPath y pide el detalle de cada oferta.
 * Un detalle con 404 se omite sin contarse. Otro fallo HTTP o de red se cuenta como omitido
 * y se sigue con el resto; si los omitidos superan el tope (ver OMITIDAS_MINIMO y
 * OMITIDAS_PROPORCION) se relanza el ultimo error. Un error de forma invalida se relanza.
 * Sueldo no se publica en Workday, por lo que queda indefinido.
 */
export async function fetchWorkdayConOmitidas(
  slug: string,
  opts: WorkdayOptions = {},
): Promise<ResultadoWorkday> {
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

  const aProcesar = postings.slice(0, maxOfertas);
  const tope = Math.max(OMITIDAS_MINIMO, Math.ceil(OMITIDAS_PROPORCION * aProcesar.length));
  const ofertas: OfertaNormalizada[] = [];
  let omitidas = 0;
  for (const posting of aProcesar) {
    let detalle: unknown;
    try {
      detalle = await pedir(`${base}${posting.externalPath}`, "GET");
    } catch (error) {
      if (error instanceof HttpError && error.status === 404) {
        continue;
      }
      if (error instanceof HttpError || error instanceof RedError) {
        omitidas++;
        if (omitidas > tope) {
          throw error;
        }
        continue;
      }
      throw error;
    }
    ofertas.push(normalizarDetalle(slug, posting, detalle));
  }
  return { ofertas, omitidas };
}

/**
 * Igual que fetchWorkdayConOmitidas pero devuelve solo las ofertas. Las omitidas se pierden
 * y no se registran en ningun sitio: usar fetchWorkdayConOmitidas en la pasada.
 */
export async function fetchWorkday(slug: string, opts: WorkdayOptions = {}): Promise<OfertaNormalizada[]> {
  return (await fetchWorkdayConOmitidas(slug, opts)).ofertas;
}
