import { fetchTexto, HttpError, RedError, type FetchTextoOptions } from "../http.js";
import type { OfertaNormalizada } from "./types.js";
import {
  BoardNoEncontradoError,
  RespuestaInvalidaError,
  decodificarEntidades,
  htmlATexto,
} from "./greenhouse.js";
import { crearReglasRobots, slugAceptable } from "./successfactors.js";
import { ubicacionConModalidad } from "./modalidad.js";

const ATS = "Teamtailor";
const SLUG_LONGITUD_EN_MENSAJE = 100;
const MAX_OFERTAS_POR_DEFECTO = 300;
const PAUSA_MS_POR_DEFECTO = 1000;
const MAX_BYTES_FEED = 1024 * 1024;
const MAX_BYTES_ROBOTS = 256 * 1024;
const RUTA_FEED = "/jobs.rss";
const APERTURA_RSS = "<rss";
const CIERRE_RSS = "</rss>";
const APERTURA_ITEM = "<item>";
const CIERRE_ITEM = "</item>";
const INICIO_CDATA = "<![CDATA[";
const FIN_CDATA = "]]>";

export interface TeamtailorOptions extends FetchTextoOptions {
  pausaMs?: number;
  maxOfertas?: number;
}

interface CampoXml {
  texto: string;
  cdata: boolean;
}

function esperaReal(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Posicion de la apertura de <etiqueta> (con o sin atributos) dentro del bloque; -1 si no hay. */
function aperturaDe(bloque: string, etiqueta: string): number {
  const patron = `<${etiqueta}`;
  let posicion = bloque.indexOf(patron);
  while (posicion !== -1) {
    const siguiente = bloque.charAt(posicion + patron.length);
    if (
      siguiente === ">" ||
      siguiente === "/" ||
      siguiente === " " ||
      siguiente === "\t" ||
      siguiente === "\r" ||
      siguiente === "\n"
    ) {
      return posicion;
    }
    posicion = bloque.indexOf(patron, posicion + 1);
  }
  return -1;
}

/**
 * Contenido crudo de la primera <etiqueta> del bloque, con indexOf (sin regex sobre el contenido).
 * Undefined si falta, es autocierre (<etiqueta/>) o esta vacia.
 */
function campo(bloque: string, etiqueta: string): CampoXml | undefined {
  const inicio = aperturaDe(bloque, etiqueta);
  if (inicio === -1) {
    return undefined;
  }
  const finApertura = bloque.indexOf(">", inicio);
  if (finApertura === -1 || bloque.charCodeAt(finApertura - 1) === 47) {
    return undefined;
  }
  const desde = finApertura + 1;
  const fin = bloque.indexOf(`</${etiqueta}>`, desde);
  if (fin === -1) {
    return undefined;
  }
  const bruto = bloque.slice(desde, fin).trim();
  if (bruto === "") {
    return undefined;
  }
  if (bruto.startsWith(INICIO_CDATA) && bruto.endsWith(FIN_CDATA)) {
    const texto = bruto.slice(INICIO_CDATA.length, bruto.length - FIN_CDATA.length).trim();
    return texto === "" ? undefined : { texto, cdata: true };
  }
  return { texto: bruto, cdata: false };
}

/** Texto plano de un campo: decodifica entidades (salvo CDATA) y recorta; undefined si queda vacio. */
function textoPlano(valor: CampoXml | undefined): string | undefined {
  if (valor === undefined) {
    return undefined;
  }
  const texto = (valor.cdata ? valor.texto : decodificarEntidades(valor.texto)).trim();
  return texto === "" ? undefined : texto;
}

/**
 * fetchTexto agota los reintentos de 5xx y 429 con RedError, cuyo cause es el HttpError de origen. El
 * conector expone ese HttpError para que el llamador vea el estado HTTP real.
 */
function errorDeOrigen(error: unknown): unknown {
  if (error instanceof RedError && error.cause instanceof HttpError) {
    return error.cause;
  }
  return error;
}

function urlHttps(valor: string | undefined): string | undefined {
  if (valor === undefined) {
    return undefined;
  }
  try {
    return new URL(valor).protocol === "https:" ? valor : undefined;
  } catch {
    return undefined;
  }
}

function modalidadDeAts(valor: string | undefined): string | undefined {
  if (valor === "fully") {
    return "remote";
  }
  if (valor === "hybrid") {
    return "hybrid";
  }
  return undefined;
}

/** Contenido de cada <item>...</item> del feed. Un item sin cierre (o con otro <item> antes) es feed roto. */
function bloquesItem(feed: string, slug: string): string[] {
  const bloques: string[] = [];
  let inicio = feed.indexOf(APERTURA_ITEM);
  while (inicio !== -1) {
    const desde = inicio + APERTURA_ITEM.length;
    const fin = feed.indexOf(CIERRE_ITEM, desde);
    const siguiente = feed.indexOf(APERTURA_ITEM, desde);
    if (fin === -1 || (siguiente !== -1 && siguiente < fin)) {
      throw new RespuestaInvalidaError(slug, "item sin cierre en el feed", ATS);
    }
    bloques.push(feed.slice(desde, fin));
    inicio = feed.indexOf(APERTURA_ITEM, fin + CIERRE_ITEM.length);
  }
  return bloques;
}

/** Oferta normalizada de un item, o undefined si le falta titulo o identificador. */
function mapearItem(slug: string, bloque: string): OfertaNormalizada | undefined {
  const titulo = textoPlano(campo(bloque, "title"));
  const guid = textoPlano(campo(bloque, "guid"));
  const link = textoPlano(campo(bloque, "link"));
  const idExterno = guid ?? link;
  if (titulo === undefined || idExterno === undefined) {
    return undefined;
  }

  const fechaTexto = textoPlano(campo(bloque, "pubDate"));
  const tiempo = fechaTexto === undefined ? Number.NaN : Date.parse(fechaTexto);
  const fechaPublicacion = Number.isNaN(tiempo) ? undefined : new Date(tiempo);

  const departamento = textoPlano(campo(bloque, "tt:department"));
  const descripcion = campo(bloque, "description");
  const cabecera = departamento === undefined ? "" : `Departamento: ${departamento}. `;
  const texto = `${cabecera}${descripcion === undefined ? "" : htmlATexto(descripcion.texto)}`.trim();

  const ciudad = textoPlano(campo(bloque, "tt:city"));
  const pais = textoPlano(campo(bloque, "tt:country"));
  const ubicacionBase = [ciudad, pais].filter((parte): parte is string => parte !== undefined).join(", ");
  const ubicacion = ubicacionConModalidad(
    ubicacionBase,
    modalidadDeAts(textoPlano(campo(bloque, "remoteStatus"))),
  );

  return {
    ats: "teamtailor",
    slug,
    idExterno,
    titulo,
    texto,
    ubicacion,
    url: urlHttps(link) ?? urlHttps(guid) ?? `https://${slug}/jobs`,
    fechaPublicacion,
  };
}

/** Ofertas del feed sin duplicados por idExterno (se conserva el primero) y con el tope aplicado. */
function parsearFeed(slug: string, xml: string, maxOfertas: number): OfertaNormalizada[] {
  const inicioRss = xml.indexOf(APERTURA_RSS);
  const finRss = xml.indexOf(CIERRE_RSS);
  if (inicioRss === -1 || finRss === -1 || finRss < inicioRss) {
    throw new RespuestaInvalidaError(slug, "el feed no contiene un <rss> completo", ATS);
  }
  const bloques = bloquesItem(xml.slice(inicioRss, finRss), slug);
  if (bloques.length === 0) {
    throw new RespuestaInvalidaError(slug, "el feed no tiene ofertas", ATS);
  }
  const porId = new Map<string, OfertaNormalizada>();
  for (const bloque of bloques) {
    const oferta = mapearItem(slug, bloque);
    if (oferta !== undefined && !porId.has(oferta.idExterno)) {
      porId.set(oferta.idExterno, oferta);
    }
  }
  if (porId.size === 0) {
    throw new RespuestaInvalidaError(slug, "ningun item del feed tiene titulo e identificador", ATS);
  }
  return [...porId.values()].slice(0, maxOfertas);
}

/**
 * Lista las ofertas publicas de un sitio de Teamtailor a partir de su feed RSS /jobs.rss (sin autenticacion
 * y con la descripcion incluida, asi que no se piden paginas de detalle).
 *
 * robots.txt: se pide https://<host>/robots.txt (tope de 256 KiB) antes del feed. Un 404 o 410 permite todo;
 * cualquier otro error se relanza. Si robots.txt veta /jobs.rss se lanza RespuestaInvalidaError sin pedir el feed.
 * Entre robots.txt y el feed se espera pausaMs (defecto 1000 ms).
 *
 * Limites contra contenido no confiable: el feed se lee como mucho hasta 1 MiB (maxBytes no lo eleva) y el
 * parseo es lineal con indexOf. Un feed 404 es BoardNoEncontradoError; otro fallo HTTP o de red se relanza.
 */
export async function fetchTeamtailor(
  slug: string,
  opts: TeamtailorOptions = {},
): Promise<OfertaNormalizada[]> {
  if (!slugAceptable(slug)) {
    throw new RespuestaInvalidaError(
      slug.slice(0, SLUG_LONGITUD_EN_MENSAJE),
      "slug no valido, se espera el host del sitio",
      ATS,
    );
  }
  const { pausaMs = PAUSA_MS_POR_DEFECTO, maxOfertas = MAX_OFERTAS_POR_DEFECTO, maxBytes, ...resto } = opts;
  const sleep = resto.sleep ?? esperaReal;
  const base = `https://${slug}`;

  let robotsTxt = "";
  try {
    robotsTxt = await fetchTexto(`${base}/robots.txt`, { ...resto, sleep, maxBytes: MAX_BYTES_ROBOTS });
  } catch (error) {
    const original = errorDeOrigen(error);
    if (!(original instanceof HttpError && (original.status === 404 || original.status === 410))) {
      throw original;
    }
  }
  if (!crearReglasRobots(robotsTxt)(RUTA_FEED)) {
    throw new RespuestaInvalidaError(slug, "robots.txt veta el feed de ofertas", ATS);
  }

  await sleep(pausaMs);
  let xml: string;
  try {
    xml = await fetchTexto(`${base}${RUTA_FEED}`, {
      ...resto,
      sleep,
      maxBytes: Math.min(maxBytes ?? MAX_BYTES_FEED, MAX_BYTES_FEED),
    });
  } catch (error) {
    const original = errorDeOrigen(error);
    if (original instanceof HttpError && original.status === 404) {
      throw new BoardNoEncontradoError(slug, { cause: original }, ATS);
    }
    throw original;
  }
  return parsearFeed(slug, xml, maxOfertas);
}
