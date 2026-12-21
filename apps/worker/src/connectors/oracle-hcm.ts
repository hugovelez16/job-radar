import { fetchJson, HttpError, RedError, type FetchJsonOptions } from "../http.js";
import type { OfertaNormalizada } from "./types.js";
import {
  BoardNoEncontradoError,
  RespuestaInvalidaError,
  esRegistro,
  htmlATexto,
  parsearFecha,
} from "./greenhouse.js";
import { ubicacionConModalidad } from "./modalidad.js";

const ATS = "Oracle HCM";
// Formato del slug: <host>/<siteNumber>, por ejemplo fa-acme.fa.ocs.oraclecloud.com/CX_1.
const SLUG_VALIDO = /^([A-Za-z0-9.-]+\.oraclecloud\.com)\/([A-Za-z0-9_-]+)$/;
const LIMITE_PAGINA = 200;
const MAX_OFERTAS_POR_DEFECTO = 300;
const PAUSA_MS_POR_DEFECTO = 500;
// Tope de detalles omitidos por fallo (no 404): el mayor de 5 y el 10 % de los detalles pedidos.
// Por encima se relanza el ultimo error para no dar por buena una lectura casi vacia.
const OMITIDAS_MINIMO = 5;
const OMITIDAS_PROPORCION = 0.1;
const RUTA_API = "/hcmRestApi/resources/latest";

const MODALIDAD_ATS: Record<string, string> = {
  ORA_REMOTE: "remote",
  ORA_HYBRID: "hybrid",
  ORA_ON_SITE: "onsite",
};

export interface OracleHcmOptions extends FetchJsonOptions {
  pausaMs?: number;
  maxOfertas?: number;
}

export interface ResultadoOracleHcm {
  ofertas: OfertaNormalizada[];
  // Detalles que fallaron (HTTP distinto de 404 o error de red) y se dejaron fuera.
  omitidas: number;
}

interface PostingListado {
  id: string;
  titulo: string;
  ubicacion: string;
  modalidad: string | undefined;
  fecha: unknown;
}

function esperaReal(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function cadena(valor: unknown): string | undefined {
  return typeof valor === "string" && valor.trim() !== "" ? valor : undefined;
}

function parsearSlug(slug: string): { host: string; sitio: string } {
  const coincidencia = SLUG_VALIDO.exec(slug);
  if (!coincidencia) {
    throw new RespuestaInvalidaError(slug, "slug no valido, se espera <host>.oraclecloud.com/<sitio>", ATS);
  }
  const [, host = "", sitio = ""] = coincidencia;
  return { host, sitio };
}

function leerPaginaListado(
  slug: string,
  datos: unknown,
): { total: number; postings: unknown[] } | undefined {
  const items = esRegistro(datos) ? datos.items : undefined;
  if (!Array.isArray(items)) {
    throw new RespuestaInvalidaError(slug, "items no es un array", ATS);
  }
  if (items.length === 0) {
    return undefined;
  }
  const primero: unknown = items[0];
  const lista = esRegistro(primero) ? primero.requisitionList : undefined;
  if (!Array.isArray(lista)) {
    throw new RespuestaInvalidaError(slug, "requisitionList no es un array", ATS);
  }
  const total = esRegistro(primero) && typeof primero.TotalJobsCount === "number" ? primero.TotalJobsCount : 0;
  return { total, postings: lista as unknown[] };
}

function leerPostingListado(slug: string, posting: unknown): PostingListado {
  if (!esRegistro(posting) || cadena(posting.Id) === undefined) {
    throw new RespuestaInvalidaError(slug, "requisicion sin Id", ATS);
  }
  return {
    id: posting.Id as string,
    titulo: typeof posting.Title === "string" ? posting.Title : "",
    ubicacion: cadena(posting.PrimaryLocation) ?? "",
    modalidad: cadena(posting.WorkplaceTypeCode),
    fecha: posting.PostedDate,
  };
}

function normalizarDetalle(
  slug: string,
  host: string,
  sitio: string,
  posting: PostingListado,
  info: Record<string, unknown>,
): OfertaNormalizada {
  const lineas: string[] = [];
  const contrato = cadena(info.ContractType);
  if (contrato !== undefined) {
    lineas.push(`Tipo de contrato: ${contrato}`);
  }
  const jornada = cadena(info.JobSchedule);
  if (jornada !== undefined) {
    lineas.push(`Jornada: ${jornada}`);
  }
  const bloques = [info.ExternalDescriptionStr, info.ExternalResponsibilitiesStr, info.ExternalQualificationsStr]
    .map((html) => (typeof html === "string" ? htmlATexto(html) : ""))
    .filter((texto) => texto.trim() !== "");
  const partes = [...(lineas.length > 0 ? [lineas.join("\n")] : []), ...bloques];

  const codigo = cadena(info.WorkplaceTypeCode) ?? posting.modalidad;
  const modalidad = codigo === undefined ? undefined : MODALIDAD_ATS[codigo];
  const ubicacion = cadena(info.PrimaryLocation) ?? posting.ubicacion;

  return {
    ats: "oraclehcm",
    slug,
    idExterno: posting.id,
    titulo: cadena(info.Title) ?? posting.titulo,
    texto: partes.join("\n\n"),
    ubicacion: ubicacionConModalidad(ubicacion, modalidad),
    url: `https://${host}/hcmUI/CandidateExperience/en/sites/${sitio}/job/${posting.id}`,
    fechaPublicacion: parsearFecha(info.ExternalPostedStartDate) ?? parsearFecha(posting.fecha),
  };
}

/**
 * Lista las ofertas publicas de un sitio de Oracle HCM (API REST de Recruiting Cloud que usa la
 * propia pagina de ofertas). Pagina el listado, descarta duplicados por Id y pide el detalle de
 * cada oferta. Un listado vacio en la primera pagina es un fallo de la empresa, no "0 ofertas".
 * Un detalle con 404 o sin items (oferta retirada) se omite sin contarse. Otro fallo HTTP o de
 * red se cuenta como omitido y se sigue con el resto; si los omitidos superan el tope se
 * relanza el ultimo error. Un error de forma invalida se relanza.
 * Sueldo no se publica en Oracle HCM, por lo que queda indefinido.
 */
export async function fetchOracleHcmConOmitidas(
  slug: string,
  opts: OracleHcmOptions = {},
): Promise<ResultadoOracleHcm> {
  const { pausaMs = PAUSA_MS_POR_DEFECTO, maxOfertas = MAX_OFERTAS_POR_DEFECTO, ...resto } = opts;
  const sleep = resto.sleep ?? esperaReal;
  const fetchOpts: FetchJsonOptions = { ...resto, sleep };
  const { host, sitio } = parsearSlug(slug);
  const base = `https://${host}${RUTA_API}`;

  let peticiones = 0;
  async function pedir(url: string): Promise<unknown> {
    if (peticiones > 0) {
      await sleep(pausaMs);
    }
    peticiones++;
    return fetchJson(url, { ...fetchOpts, method: "GET" });
  }

  const postings: PostingListado[] = [];
  const vistos = new Set<string>();
  let offset = 0;
  let total: number;
  do {
    let datos: unknown;
    const finder = `findReqs;siteNumber=${sitio},limit=${LIMITE_PAGINA},offset=${offset},sortBy=POSTING_DATES_DESC`;
    try {
      datos = await pedir(
        `${base}/recruitingCEJobRequisitions?onlyData=true&expand=requisitionList.secondaryLocations&finder=${finder}`,
      );
    } catch (error) {
      if (error instanceof HttpError && error.status === 404) {
        throw new BoardNoEncontradoError(slug, { cause: error }, ATS);
      }
      throw error;
    }

    const pagina = leerPaginaListado(slug, datos);
    if (pagina === undefined || pagina.postings.length === 0) {
      if (offset === 0) {
        throw new RespuestaInvalidaError(slug, "listado vacio inesperado", ATS);
      }
      break;
    }
    total = pagina.total;
    for (const bruto of pagina.postings) {
      const posting = leerPostingListado(slug, bruto);
      if (!vistos.has(posting.id)) {
        vistos.add(posting.id);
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
      detalle = await pedir(
        `${base}/recruitingCEJobRequisitionDetails?expand=all&onlyData=true&finder=ById;Id=%22${encodeURIComponent(posting.id)}%22,siteNumber=${sitio}`,
      );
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
    const items = esRegistro(detalle) ? detalle.items : undefined;
    if (!Array.isArray(items)) {
      throw new RespuestaInvalidaError(slug, "detalle sin items", ATS);
    }
    const info: unknown = items[0];
    if (info === undefined) {
      continue;
    }
    if (!esRegistro(info)) {
      throw new RespuestaInvalidaError(slug, "detalle con item no valido", ATS);
    }
    ofertas.push(normalizarDetalle(slug, host, sitio, posting, info));
  }
  return { ofertas, omitidas };
}

/**
 * Igual que fetchOracleHcmConOmitidas pero devuelve solo las ofertas. Las omitidas se pierden
 * y no se registran en ningun sitio: usar fetchOracleHcmConOmitidas en la pasada.
 */
export async function fetchOracleHcm(slug: string, opts: OracleHcmOptions = {}): Promise<OfertaNormalizada[]> {
  return (await fetchOracleHcmConOmitidas(slug, opts)).ofertas;
}
