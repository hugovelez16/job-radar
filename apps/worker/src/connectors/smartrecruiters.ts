import { fetchJson, HttpError, RedError, type FetchJsonOptions } from "../http.js";
import type { OfertaNormalizada } from "./types.js";
import { ubicacionConModalidad } from "./modalidad.js";
import {
  BoardNoEncontradoError,
  RespuestaInvalidaError,
  esRegistro,
  htmlATexto,
  parsearFecha,
} from "./greenhouse.js";

const ATS = "SmartRecruiters";
// Identificador de la empresa en la API publica, por ejemplo T-SystemsIberia.
const SLUG_VALIDO = /^[A-Za-z0-9_-]+$/;
const BASE_API = "https://api.smartrecruiters.com/v1/companies";
const HOST_OFERTAS = "https://jobs.smartrecruiters.com";
const LIMITE_PAGINA = 100;
const MAX_OFERTAS_POR_DEFECTO = 300;
const PAUSA_MS_POR_DEFECTO = 500;
// Tope de detalles omitidos por fallo (no 404): el mayor de 5 y el 10 % de los detalles pedidos.
// Por encima se relanza el ultimo error para no dar por buena una lectura casi vacia.
const OMITIDAS_MINIMO = 5;
const OMITIDAS_PROPORCION = 0.1;
// Secciones del anuncio en el orden en que se unen al texto de la oferta.
const SECCIONES = ["companyDescription", "jobDescription", "qualifications", "additionalInformation"] as const;

export interface SmartRecruitersOptions extends FetchJsonOptions {
  pausaMs?: number;
  maxOfertas?: number;
}

export interface ResultadoSmartRecruiters {
  ofertas: OfertaNormalizada[];
  // Detalles que fallaron (HTTP distinto de 404 o error de red) y se dejaron fuera.
  omitidas: number;
}

interface PostingListado {
  id: string;
  titulo: string;
}

function esperaReal(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function cadena(valor: unknown): string | undefined {
  if (typeof valor !== "string") {
    return undefined;
  }
  const limpia = valor.trim();
  return limpia === "" ? undefined : limpia;
}

// Solo se acepta una URL https valida: cualquier otro esquema cae en la URL de respaldo.
function urlHttps(valor: unknown): string | undefined {
  const texto = cadena(valor);
  if (texto === undefined) {
    return undefined;
  }
  try {
    return new URL(texto).protocol === "https:" ? texto : undefined;
  } catch {
    return undefined;
  }
}

function construirBase(slug: string): string {
  if (!SLUG_VALIDO.test(slug)) {
    throw new RespuestaInvalidaError(slug, "slug no valido, se espera el identificador de la empresa", ATS);
  }
  return `${BASE_API}/${encodeURIComponent(slug)}/postings`;
}

function leerPaginaListado(slug: string, datos: unknown): { total: number; contenido: unknown[] } {
  const content = esRegistro(datos) ? datos.content : undefined;
  if (!Array.isArray(content)) {
    throw new RespuestaInvalidaError(slug, "content no es un array", ATS);
  }
  const total = esRegistro(datos) && typeof datos.totalFound === "number" ? datos.totalFound : 0;
  return { total, contenido: content };
}

function leerPostingListado(slug: string, posting: unknown): PostingListado {
  if (!esRegistro(posting)) {
    throw new RespuestaInvalidaError(slug, "posting no es un objeto", ATS);
  }
  const id = cadena(posting.id);
  if (id === undefined) {
    throw new RespuestaInvalidaError(slug, "posting sin id", ATS);
  }
  return { id, titulo: cadena(posting.name) ?? "" };
}

function textoDeDetalle(datos: Record<string, unknown>): string {
  const jobAd = datos.jobAd;
  const secciones = esRegistro(jobAd) && esRegistro(jobAd.sections) ? jobAd.sections : undefined;
  if (secciones === undefined) {
    return "";
  }
  const trozos: string[] = [];
  for (const clave of SECCIONES) {
    const seccion = secciones[clave];
    if (esRegistro(seccion)) {
      const texto = typeof seccion.text === "string" ? htmlATexto(seccion.text) : "";
      if (texto !== "") {
        trozos.push(texto);
      }
    }
  }
  return trozos.join("\n\n");
}

function ubicacionDeDetalle(location: unknown): string {
  if (!esRegistro(location)) {
    return "";
  }
  const pais = cadena(location.country);
  const partes = [cadena(location.city), cadena(location.region), pais?.toUpperCase()].filter(
    (parte): parte is string => parte !== undefined,
  );
  let modalidad: string | undefined;
  if (location.remote === true) {
    modalidad = "remote";
  } else if (location.hybrid === true) {
    modalidad = "hybrid";
  }
  return ubicacionConModalidad(partes.join(", "), modalidad);
}

function normalizarDetalle(slug: string, posting: PostingListado, datos: unknown): OfertaNormalizada {
  if (!esRegistro(datos)) {
    throw new RespuestaInvalidaError(slug, "detalle no es un objeto", ATS);
  }
  return {
    ats: "smartrecruiters",
    slug,
    idExterno: posting.id,
    titulo: cadena(datos.name) ?? posting.titulo,
    texto: textoDeDetalle(datos),
    ubicacion: ubicacionDeDetalle(datos.location),
    url: urlHttps(datos.postingUrl) ?? `${HOST_OFERTAS}/${encodeURIComponent(slug)}/${encodeURIComponent(posting.id)}`,
    fechaPublicacion: parsearFecha(datos.releasedDate),
  };
}

/**
 * Lista las ofertas publicas de una empresa en SmartRecruiters (API v1 de Posting API).
 * Pagina el listado hasta totalFound, descarta duplicados por id y pide el detalle de cada oferta.
 * Un detalle con 404 se omite sin contarse. Otro fallo HTTP o de red se cuenta como omitido
 * y se sigue con el resto; si los omitidos superan el tope (ver OMITIDAS_MINIMO y
 * OMITIDAS_PROPORCION) se relanza el ultimo error. Un error de forma invalida se relanza.
 * El sueldo no se usa en este conector, por lo que queda indefinido.
 */
export async function fetchSmartRecruitersConOmitidas(
  slug: string,
  opts: SmartRecruitersOptions = {},
): Promise<ResultadoSmartRecruiters> {
  const { pausaMs = PAUSA_MS_POR_DEFECTO, maxOfertas = MAX_OFERTAS_POR_DEFECTO, ...resto } = opts;
  const sleep = resto.sleep ?? esperaReal;
  const fetchOpts: FetchJsonOptions = { ...resto, sleep };
  const base = construirBase(slug);

  let peticiones = 0;
  async function pedir(url: string): Promise<unknown> {
    if (peticiones > 0) {
      await sleep(pausaMs);
    }
    peticiones++;
    return fetchJson(url, fetchOpts);
  }

  const postings: PostingListado[] = [];
  const vistos = new Set<string>();
  let offset = 0;
  let total: number;
  do {
    let datos: unknown;
    try {
      datos = await pedir(`${base}?limit=${LIMITE_PAGINA}&offset=${offset}`);
    } catch (error) {
      if (error instanceof HttpError && error.status === 404) {
        throw new BoardNoEncontradoError(slug, { cause: error }, ATS);
      }
      throw error;
    }

    const pagina = leerPaginaListado(slug, datos);
    total = pagina.total;
    if (pagina.contenido.length === 0) {
      break;
    }
    for (const bruto of pagina.contenido) {
      const posting = leerPostingListado(slug, bruto);
      if (!vistos.has(posting.id)) {
        vistos.add(posting.id);
        postings.push(posting);
      }
    }
    offset += pagina.contenido.length;
  } while (offset < total && postings.length < maxOfertas);

  const aProcesar = postings.slice(0, maxOfertas);
  const tope = Math.max(OMITIDAS_MINIMO, Math.ceil(OMITIDAS_PROPORCION * aProcesar.length));
  const ofertas: OfertaNormalizada[] = [];
  let omitidas = 0;
  for (const posting of aProcesar) {
    let detalle: unknown;
    try {
      detalle = await pedir(`${base}/${encodeURIComponent(posting.id)}`);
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
 * Igual que fetchSmartRecruitersConOmitidas pero devuelve solo las ofertas. Las omitidas se pierden
 * y no se registran en ningun sitio: usar fetchSmartRecruitersConOmitidas en la pasada.
 */
export async function fetchSmartRecruiters(
  slug: string,
  opts: SmartRecruitersOptions = {},
): Promise<OfertaNormalizada[]> {
  return (await fetchSmartRecruitersConOmitidas(slug, opts)).ofertas;
}
