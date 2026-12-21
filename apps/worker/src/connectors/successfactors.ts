import {
  CuerpoDemasiadoGrandeError,
  fetchTexto,
  HttpError,
  RedError,
  type FetchTextoOptions,
} from "../http.js";
import type { OfertaNormalizada } from "./types.js";
import { BoardNoEncontradoError, RespuestaInvalidaError, decodificarEntidades } from "./greenhouse.js";

const ATS = "SuccessFactors";
// El slug es el host del sitio de ofertas, por ejemplo jobs.acme.example (sin esquema ni ruta).
const SLUG_FORMA = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
const SLUG_LONGITUD_MAXIMA = 253;
const SLUG_LONGITUD_EN_MENSAJE = 100;
// Sufijos de red interna: un slug que acabe en uno de ellos podria apuntar a la red local (SSRF).
// "example" no se rechaza porque los fixtures y la documentacion usan jobs.acme.example.
// Riesgo residual aceptado: un host publico cuyo DNS apunte a una IP privada no se detecta, porque no se
// resuelve el nombre; el slug lo fija el propietario o la lista de empresas aprobadas.
const SUFIJOS_INTERNOS = new Set([
  "local",
  "localhost",
  "internal",
  "lan",
  "corp",
  "home",
  "intranet",
  "private",
  "test",
  "invalid",
]);
const MAX_OFERTAS_POR_DEFECTO = 300;
const MAX_BLOQUES_SITEMAP = 5000;
const MAX_BYTES_SITEMAP = 2 * 1024 * 1024;
const MAX_BYTES_DETALLE = 1024 * 1024;
const MAX_CARACTERES_DETALLE = 512 * 1024;
const MAX_BYTES_ROBOTS = 256 * 1024;
const AGENTE_ROBOTS = "job-radar";
const ETIQUETAS_DE_BLOQUE = new Set([
  "p", "br", "li", "ul", "ol", "div", "h1", "h2", "h3", "h4", "h5", "h6",
  "tr", "td", "th", "table", "section", "article", "header", "footer", "blockquote",
]);
const PAUSA_MS_POR_DEFECTO = 1000;
// Tope de detalles omitidos por fallo (no 404): el mayor de 5 y el 10 % de los detalles pedidos.
const OMITIDAS_MINIMO = 5;
const OMITIDAS_PROPORCION = 0.1;
const TEXTO_CUBIERTA = "esta posicion ya esta cubierta";
const PAISES_ESPANA = new Set(["es", "espana"]);
// URL del sitemap que no son ofertas aunque tengan forma de /job/: se descartan sin pedirlas.
const RUTAS_EXCLUIDAS = ["/services/", "/talentcommunity/", "/applybutton/"];
const PATRON_RUTA_OFERTA = /^\/job\/([^/]+)\/(\d+)\/?$/;
const PATRON_FECHA_JAVA = /^[A-Za-z]{3} ([A-Za-z]{3}) (\d{2}) (\d{2}):(\d{2}):(\d{2}) UTC (\d{4})$/;
const MESES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export interface SuccessFactorsOptions extends FetchTextoOptions {
  pausaMs?: number;
  maxOfertas?: number;
}

export interface ResultadoSuccessFactors {
  ofertas: OfertaNormalizada[];
  // Detalles que fallaron (HTTP distinto de 404 o error de red o de forma) y se dejaron fuera.
  omitidas: number;
}

interface EntradaSitemap {
  id: string;
  slugOferta: string;
  lastmod: number | undefined;
}

interface ReglaRobots {
  permitir: boolean;
  prefijo: string;
}

/**
 * Coincidencia de una regla de robots.txt con la ruta: prefijo literal, con `*` como comodin y `$`
 * final como ancla. Recorrido con indexOf hacia delante; la ruta es corta y la regla esta acotada
 * por el tope de bytes de robots.txt.
 */
function coincideRegla(patron: string, ruta: string): boolean {
  const anclada = patron.endsWith("$");
  const cuerpo = anclada ? patron.slice(0, -1) : patron;
  const trozos = cuerpo.split("*");
  const primero = trozos[0] ?? "";
  if (!ruta.startsWith(primero)) {
    return false;
  }
  let posicion = primero.length;
  for (let i = 1; i < trozos.length; i++) {
    const trozo = trozos[i] ?? "";
    const esUltimo = i === trozos.length - 1;
    if (esUltimo && anclada) {
      return ruta.length - trozo.length >= posicion && ruta.endsWith(trozo);
    }
    const encontrado = ruta.indexOf(trozo, posicion);
    if (encontrado === -1) {
      return false;
    }
    posicion = encontrado + trozo.length;
  }
  return !anclada || posicion === ruta.length;
}

/**
 * Parser minimo y lineal de robots.txt. Devuelve una funcion que dice si una ruta esta permitida para
 * "job-radar" (o para "*" si no hay grupo propio). Gana la regla mas larga; en empate gana Allow.
 */
export function crearReglasRobots(texto: string): (ruta: string) => boolean {
  const grupos: { agentes: string[]; reglas: ReglaRobots[] }[] = [];
  let ultimoEsAgente = false;
  for (const lineaCruda of texto.split("\n")) {
    const almohadilla = lineaCruda.indexOf("#");
    const linea = (almohadilla === -1 ? lineaCruda : lineaCruda.slice(0, almohadilla)).trim();
    const separador = linea.indexOf(":");
    if (separador === -1) {
      continue;
    }
    const clave = linea.slice(0, separador).trim().toLowerCase();
    const valor = linea.slice(separador + 1).trim();
    if (clave === "user-agent") {
      const ultimo = grupos[grupos.length - 1];
      if (ultimoEsAgente && ultimo !== undefined) {
        ultimo.agentes.push(valor.toLowerCase());
      } else {
        grupos.push({ agentes: [valor.toLowerCase()], reglas: [] });
      }
      ultimoEsAgente = true;
    } else if (clave === "disallow" || clave === "allow") {
      ultimoEsAgente = false;
      if (valor !== "") {
        grupos[grupos.length - 1]?.reglas.push({
          permitir: clave === "allow",
          prefijo: valor,
        });
      }
    }
  }
  const propios = grupos.filter((g) => g.agentes.includes(AGENTE_ROBOTS));
  const elegidos = propios.length > 0 ? propios : grupos.filter((g) => g.agentes.includes("*"));
  const reglas = elegidos.flatMap((g) => g.reglas);
  return (ruta) => {
    let mejor: ReglaRobots | undefined;
    for (const regla of reglas) {
      if (!coincideRegla(regla.prefijo, ruta)) {
        continue;
      }
      if (
        mejor === undefined ||
        regla.prefijo.length > mejor.prefijo.length ||
        (regla.prefijo.length === mejor.prefijo.length && regla.permitir)
      ) {
        mejor = regla;
      }
    }
    return mejor === undefined || mejor.permitir;
  };
}

function esperaReal(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function textoNormalizado(valor: string): string {
  return valor.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
}

function urlOferta(host: string, entrada: EntradaSitemap): string {
  return `https://${host}/job/${entrada.slugOferta}/${entrada.id}/`;
}

export function slugAceptable(slug: string): boolean {
  if (slug.length > SLUG_LONGITUD_MAXIMA || !SLUG_FORMA.test(slug)) {
    return false;
  }
  const ultimo = slug.slice(slug.lastIndexOf(".") + 1);
  // El ultimo label debe empezar por letra: asi se rechazan las IPv4 literales en cualquiera de sus
  // formas numericas (decimal, 0x..., octal) que el parser de URL resuelve a una IP.
  if (!/^[a-z]/.test(ultimo)) {
    return false;
  }
  return !SUFIJOS_INTERNOS.has(ultimo);
}

function entradaDeLoc(host: string, loc: string, lastmod: number | undefined): EntradaSitemap | undefined {
  let url: URL;
  try {
    url = new URL(loc);
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" || url.host !== host) {
    return undefined;
  }
  const rutaMinuscula = url.pathname.toLowerCase();
  if (RUTAS_EXCLUIDAS.some((ruta) => rutaMinuscula.includes(ruta))) {
    return undefined;
  }
  const [, slugOferta = "", id = ""] = PATRON_RUTA_OFERTA.exec(url.pathname) ?? [];
  if (slugOferta === "" || id === "") {
    return undefined;
  }
  return { id, slugOferta, lastmod };
}

/** Texto entre <etiqueta> y </etiqueta> con indexOf (lineal); undefined si falta, esta vacio o anida etiquetas. */
function textoDeEtiqueta(bloque: string, etiqueta: string): string | undefined {
  const apertura = `<${etiqueta}>`;
  const inicio = bloque.indexOf(apertura);
  if (inicio === -1) {
    return undefined;
  }
  const desde = inicio + apertura.length;
  const fin = bloque.indexOf(`</${etiqueta}>`, desde);
  if (fin === -1) {
    return undefined;
  }
  const valor = bloque.slice(desde, fin).trim();
  return valor === "" || valor.includes("<") ? undefined : valor;
}

function lastmodDe(bloque: string): number | undefined {
  const valor = textoDeEtiqueta(bloque, "lastmod");
  if (valor === undefined) {
    return undefined;
  }
  const tiempo = Date.parse(valor);
  return Number.isNaN(tiempo) ? undefined : tiempo;
}

// Lastmod descendente; las entradas sin lastmod quedan al final.
function compararRecientes(a: EntradaSitemap, b: EntradaSitemap): number {
  if (a.lastmod === undefined && b.lastmod === undefined) {
    return 0;
  }
  if (a.lastmod === undefined) {
    return 1;
  }
  if (b.lastmod === undefined) {
    return -1;
  }
  return b.lastmod - a.lastmod;
}

/**
 * Extrae las URL de oferta del sitemap XML con un recorrido lineal por indexOf (sin regex sobre contenido
 * no confiable); se detiene en el primer <url> sin cierre y procesa como mucho MAX_BLOQUES_SITEMAP bloques.
 * Un id repetido conserva el lastmod mas reciente.
 */
function leerSitemap(host: string, xml: string): EntradaSitemap[] {
  const porId = new Map<string, EntradaSitemap>();
  let posicion = 0;
  for (let bloques = 0; bloques < MAX_BLOQUES_SITEMAP; bloques++) {
    const inicio = xml.indexOf("<url>", posicion);
    if (inicio === -1) {
      break;
    }
    const desde = inicio + "<url>".length;
    const fin = xml.indexOf("</url>", desde);
    if (fin === -1) {
      break;
    }
    posicion = fin + "</url>".length;
    const bloque = xml.slice(desde, fin);
    const loc = textoDeEtiqueta(bloque, "loc");
    if (loc === undefined) {
      continue;
    }
    const entrada = entradaDeLoc(host, loc.replace(/&amp;/g, "&"), lastmodDe(bloque));
    if (entrada === undefined) {
      continue;
    }
    const previa = porId.get(entrada.id);
    if (previa === undefined || (entrada.lastmod ?? -Infinity) > (previa.lastmod ?? -Infinity)) {
      porId.set(entrada.id, entrada);
    }
  }
  return [...porId.values()].sort(compararRecientes);
}

interface Etiqueta {
  inicio: number;
  fin: number; // posicion tras el ">"
  nombre: string; // en minusculas
  cierre: boolean;
  autocierre: boolean;
}

function esAlfanumerico(codigo: number): boolean {
  return (
    (codigo >= 48 && codigo <= 57) || (codigo >= 65 && codigo <= 90) || (codigo >= 97 && codigo <= 122)
  );
}

/**
 * Tokenizador de etiquetas de una sola pasada: cada llamada avanza con indexOf y nunca retrocede.
 * Si no queda ningun ">" (o un comentario sin cerrar) no hay mas etiquetas y devuelve undefined, de modo
 * que una entrada con miles de "<" sin cierre no provoca recorridos repetidos.
 */
function siguienteEtiqueta(html: string, desde: number): Etiqueta | undefined {
  let posicion = desde;
  for (;;) {
    const inicio = html.indexOf("<", posicion);
    if (inicio === -1) {
      return undefined;
    }
    if (html.startsWith("<!--", inicio)) {
      const finComentario = html.indexOf("-->", inicio + 4);
      if (finComentario === -1) {
        return undefined;
      }
      posicion = finComentario + 3;
      continue;
    }
    let i = inicio + 1;
    const cierre = html.charCodeAt(i) === 47;
    if (cierre) {
      i++;
    }
    const inicioNombre = i;
    while (i < html.length && esAlfanumerico(html.charCodeAt(i))) {
      i++;
    }
    const primero = html.charCodeAt(inicioNombre);
    const empiezaPorLetra = (primero >= 65 && primero <= 90) || (primero >= 97 && primero <= 122);
    if (i === inicioNombre || !empiezaPorLetra) {
      posicion = inicio + 1;
      continue;
    }
    const cierreTag = html.indexOf(">", i);
    if (cierreTag === -1) {
      return undefined;
    }
    return {
      inicio,
      fin: cierreTag + 1,
      nombre: html.slice(inicioNombre, i).toLowerCase(),
      cierre,
      autocierre: html.charCodeAt(cierreTag - 1) === 47,
    };
  }
}

function atributo(etiqueta: string, nombre: string): string | undefined {
  return new RegExp(`[\\s"']${nombre}="([^"]*)"`, "i").exec(etiqueta)?.[1];
}

/** Quita etiquetas (las de bloque cuentan como espacio) y el contenido de script y style, en una pasada. */
function quitarEtiquetas(texto: string): string {
  const partes: string[] = [];
  let posicion = 0;
  let etiqueta = siguienteEtiqueta(texto, 0);
  while (etiqueta !== undefined) {
    partes.push(texto.slice(posicion, etiqueta.inicio));
    posicion = etiqueta.fin;
    if (ETIQUETAS_DE_BLOQUE.has(etiqueta.nombre)) {
      partes.push(" ");
    }
    if (
      !etiqueta.cierre &&
      !etiqueta.autocierre &&
      (etiqueta.nombre === "script" || etiqueta.nombre === "style")
    ) {
      const nombre = etiqueta.nombre;
      let cierre = siguienteEtiqueta(texto, etiqueta.fin);
      while (cierre !== undefined && !(cierre.cierre && cierre.nombre === nombre)) {
        cierre = siguienteEtiqueta(texto, cierre.fin);
      }
      if (cierre === undefined) {
        posicion = texto.length;
        break;
      }
      partes.push(" ");
      posicion = cierre.fin;
      etiqueta = siguienteEtiqueta(texto, cierre.fin);
      continue;
    }
    etiqueta = siguienteEtiqueta(texto, etiqueta.fin);
  }
  partes.push(texto.slice(posicion));
  return partes.join("");
}

/** Texto plano sin regex sobre etiquetas: decodifica entidades, quita etiquetas, decodifica y colapsa espacios. */
function aTextoPlano(html: string): string {
  return decodificarEntidades(quitarEtiquetas(decodificarEntidades(html))).replace(/\s+/g, " ").trim();
}

function contenidoElemento(html: string, inicio: number, etiqueta: string): string {
  let profundidad = 1;
  for (let t = siguienteEtiqueta(html, inicio); t !== undefined; t = siguienteEtiqueta(html, t.fin)) {
    if (t.nombre !== etiqueta) {
      continue;
    }
    if (t.cierre) {
      profundidad--;
      if (profundidad === 0) {
        return html.slice(inicio, t.inicio);
      }
    } else if (!t.autocierre) {
      profundidad++;
    }
  }
  return html.slice(inicio);
}

function valorNoVacio(valor: string): string | undefined {
  return valor === "" ? undefined : valor;
}

/**
 * Valor de un microdato itemprop: atributo content del meta o del elemento si lo tiene, y si no
 * el texto del elemento. Devuelve texto plano (htmlATexto) o undefined si falta o esta vacio.
 */
function valorItemprop(html: string, propiedad: string): string | undefined {
  let primero: { etiqueta: Etiqueta; cabecera: string } | undefined;
  for (let t = siguienteEtiqueta(html, 0); t !== undefined; t = siguienteEtiqueta(html, t.fin)) {
    if (t.cierre) {
      continue;
    }
    const cabecera = html.slice(t.inicio, t.fin);
    if (atributo(cabecera, "itemprop")?.toLowerCase() !== propiedad.toLowerCase()) {
      continue;
    }
    if (t.nombre === "meta") {
      const contenido = atributo(cabecera, "content");
      return contenido === undefined ? undefined : valorNoVacio(aTextoPlano(contenido));
    }
    primero ??= { etiqueta: t, cabecera };
  }
  if (primero === undefined) {
    return undefined;
  }
  const contenidoAtributo = atributo(primero.cabecera, "content");
  if (contenidoAtributo !== undefined) {
    return valorNoVacio(aTextoPlano(contenidoAtributo));
  }
  const interior = contenidoElemento(html, primero.etiqueta.fin, primero.etiqueta.nombre);
  return valorNoVacio(aTextoPlano(interior));
}

// Fecha en formato Java (Date.toString en UTC): "Thu Dec 03 02:00:00 UTC 2026".
function parsearFechaJava(valor: string | undefined): Date | undefined {
  if (valor === undefined) {
    return undefined;
  }
  const [, mes = "", dia = "", hora = "", minuto = "", segundo = "", anio = ""] =
    PATRON_FECHA_JAVA.exec(valor) ?? [];
  const indiceMes = MESES.indexOf(mes);
  if (indiceMes === -1) {
    return undefined;
  }
  const fecha = new Date(
    Date.UTC(Number(anio), indiceMes, Number(dia), Number(hora), Number(minuto), Number(segundo)),
  );
  return Number.isNaN(fecha.getTime()) ? undefined : fecha;
}

/**
 * Devuelve la oferta normalizada, o undefined si la oferta esta cubierta o es de otro pais (no cuenta
 * como omitida). Lanza RespuestaInvalidaError si el detalle no tiene titulo.
 */
function normalizarDetalle(host: string, entrada: EntradaSitemap, htmlCompleto: string): OfertaNormalizada | undefined {
  // Tope de caracteres antes de procesar: el HTML es contenido no confiable.
  const html = htmlCompleto.length > MAX_CARACTERES_DETALLE ? htmlCompleto.slice(0, MAX_CARACTERES_DETALLE) : htmlCompleto;
  if (textoNormalizado(aTextoPlano(html)).includes(TEXTO_CUBIERTA)) {
    return undefined;
  }
  const titulo = valorItemprop(html, "title");
  if (titulo === undefined) {
    throw new RespuestaInvalidaError(host, "detalle sin itemprop title", ATS);
  }
  const pais = valorItemprop(html, "addressCountry");
  if (pais !== undefined && !PAISES_ESPANA.has(textoNormalizado(pais))) {
    return undefined;
  }
  const ubicacion = [valorItemprop(html, "addressLocality"), valorItemprop(html, "addressRegion"), pais]
    .filter((parte): parte is string => parte !== undefined)
    .join(", ");

  return {
    ats: "successfactors",
    slug: host,
    idExterno: entrada.id,
    titulo,
    texto: valorItemprop(html, "description") ?? "",
    ubicacion,
    url: urlOferta(host, entrada),
    fechaPublicacion: parsearFechaJava(valorItemprop(html, "datePosted")),
  };
}

/**
 * Lista las ofertas publicas de un sitio de SuccessFactors (Recruiting Marketing) a partir de su
 * /sitemap.xml y de las paginas /job/<slug>/<id>/ que el sitio sirve a cualquiera. No hay API publica.
 *
 * robots.txt (R9): una vez por llamada, tras validar el slug y antes del sitemap, se pide
 * https://<host>/robots.txt (primera peticion, tope de 256 KiB). Se usa el grupo cuyo User-agent es
 * "job-radar" (sin distinguir mayusculas) y, si no existe, el grupo "*"; se recogen Disallow y Allow como
 * prefijos de ruta con "*" como comodin y "$" final como ancla (coincideRegla); un Disallow vacio no veta
 * nada. Gana la coincidencia mas larga y, en empate, Allow. Un robots.txt con 404 o 410
 * permite todo; cualquier otro error se relanza (no se asume permitido). Si /sitemap.xml queda vetado se
 * lanza RespuestaInvalidaError; una oferta vetada se salta sin pedirla y sin contarse como omitida.
 *
 * Limites contra contenido no confiable: sitemap de 2 MiB y 5000 bloques <url>, detalle de 1 MiB de
 * cuerpo y 512 KiB de HTML procesado, sin regex con cuantificadores perezosos sobre el contenido.
 * El slug se rechaza si es una IP literal, acaba en label numerico o en un sufijo de red interna.
 *
 * Un detalle con 404 se salta sin contarse. Otro fallo HTTP o de red, o un detalle sin titulo, se cuenta
 * como omitido y se sigue; si los omitidos superan el tope (OMITIDAS_MINIMO, OMITIDAS_PROPORCION) se
 * relanza el ultimo error. Las ofertas cubiertas y las de otro pais se descartan sin contarse.
 * Sueldo no se publica en SuccessFactors, por lo que queda indefinido.
 */
export async function fetchSuccessFactorsConOmitidas(
  slug: string,
  opts: SuccessFactorsOptions = {},
): Promise<ResultadoSuccessFactors> {
  if (!slugAceptable(slug)) {
    throw new RespuestaInvalidaError(
      slug.slice(0, SLUG_LONGITUD_EN_MENSAJE),
      "slug no valido, se espera el host del sitio",
      ATS,
    );
  }
  const { pausaMs = PAUSA_MS_POR_DEFECTO, maxOfertas = MAX_OFERTAS_POR_DEFECTO, ...resto } = opts;
  const sleep = resto.sleep ?? esperaReal;

  let peticiones = 0;
  async function pedir(url: string, tope: number): Promise<string> {
    if (peticiones > 0) {
      await sleep(pausaMs);
    }
    peticiones++;
    return fetchTexto(url, { ...resto, sleep, maxBytes: Math.min(resto.maxBytes ?? tope, tope) });
  }

  let robotsTxt = "";
  try {
    robotsTxt = await pedir(`https://${slug}/robots.txt`, MAX_BYTES_ROBOTS);
  } catch (error) {
    if (!(error instanceof HttpError && (error.status === 404 || error.status === 410))) {
      throw error;
    }
  }
  const permite = crearReglasRobots(robotsTxt);
  if (!permite("/sitemap.xml")) {
    throw new RespuestaInvalidaError(slug, "robots.txt veta el sitemap", ATS);
  }

  let sitemap: string;
  try {
    sitemap = await pedir(`https://${slug}/sitemap.xml`, MAX_BYTES_SITEMAP);
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) {
      throw new BoardNoEncontradoError(slug, { cause: error }, ATS);
    }
    throw error;
  }

  const entradas = leerSitemap(slug, sitemap).slice(0, maxOfertas);
  const tope = Math.max(OMITIDAS_MINIMO, Math.ceil(OMITIDAS_PROPORCION * entradas.length));
  const ofertas: OfertaNormalizada[] = [];
  let omitidas = 0;
  for (const entrada of entradas) {
    if (!permite(`/job/${entrada.slugOferta}/${entrada.id}/`)) {
      continue;
    }
    let html: string;
    try {
      html = await pedir(urlOferta(slug, entrada), MAX_BYTES_DETALLE);
    } catch (error) {
      if (error instanceof HttpError && error.status === 404) {
        continue;
      }
      if (
        error instanceof HttpError ||
        error instanceof RedError ||
        error instanceof CuerpoDemasiadoGrandeError
      ) {
        omitidas++;
        if (omitidas > tope) {
          throw error;
        }
        continue;
      }
      throw error;
    }

    let oferta: OfertaNormalizada | undefined;
    try {
      oferta = normalizarDetalle(slug, entrada, html);
    } catch (error) {
      if (!(error instanceof RespuestaInvalidaError)) {
        throw error;
      }
      omitidas++;
      if (omitidas > tope) {
        throw error;
      }
      continue;
    }
    if (oferta !== undefined) {
      ofertas.push(oferta);
    }
  }
  return { ofertas, omitidas };
}

/**
 * Igual que fetchSuccessFactorsConOmitidas pero devuelve solo las ofertas. Las omitidas se pierden
 * y no se registran en ningun sitio: usar fetchSuccessFactorsConOmitidas en la pasada.
 */
export async function fetchSuccessFactors(
  slug: string,
  opts: SuccessFactorsOptions = {},
): Promise<OfertaNormalizada[]> {
  return (await fetchSuccessFactorsConOmitidas(slug, opts)).ofertas;
}
