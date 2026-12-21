import {
  CuerpoDemasiadoGrandeError,
  fetchTexto,
  HttpError,
  RedError,
  type FetchTextoOptions,
} from "../http.js";
import type { OfertaNormalizada } from "./types.js";
import {
  BoardNoEncontradoError,
  RespuestaInvalidaError,
  decodificarEntidades,
} from "./greenhouse.js";
import { crearReglasRobots } from "./successfactors.js";
import { ubicacionConModalidad } from "./modalidad.js";

const ATS = "Factorial";
const DOMINIO = "factorial.es";
// El slug es el subdominio del portal (camposdegranada.factorial.es): una sola etiqueta DNS.
const SLUG_FORMA = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const SLUG_LONGITUD_EN_MENSAJE = 100;
const MAX_OFERTAS_POR_DEFECTO = 300;
const PAUSA_MS_POR_DEFECTO = 1000;
const MAX_BYTES_ROBOTS = 256 * 1024;
const MAX_BYTES_LISTADO = 1024 * 1024;
const MAX_BYTES_DETALLE = 1024 * 1024;
const MAX_CARACTERES_DETALLE = 512 * 1024;
const MAX_CARACTERES_CAMPO = 300;
// Tope de detalles omitidos por fallo (no 404): el mayor de 5 y el 10 % de los detalles pedidos.
const OMITIDAS_MINIMO = 5;
const OMITIDAS_PROPORCION = 0.1;
const PREFIJO_RUTA = "/job_posting/";
const MARCA_OFERTA = "<li class='job-offer-item";
const MARCA_CLASE_OFERTA = "job-offer-item";
const MARCA_CAMPO_DETALLE = "<span class='inline-block align-middle mr-2 ml-2'>";
const MARCA_TEXTO = "<div class='styledText'>";
const JORNADA = "jornada";
const CONTRATOS: Record<string, string> = {
  indefinite: "Indefinido",
  temporary: "Temporal",
  fixed_discontinued: "Fijo discontinuo",
};
const ETIQUETAS_CONTRATO = new Set([
  "indefinido",
  "temporal",
  "fijo discontinuo",
  "duracion determinada",
  "practicas",
  "formacion",
  "autonomo",
]);

export interface FactorialOptions extends FetchTextoOptions {
  pausaMs?: number;
  maxOfertas?: number;
}

export interface ResultadoFactorial {
  ofertas: OfertaNormalizada[];
  // Detalles que fallaron (HTTP distinto de 404, red o forma) y se dejaron fuera.
  omitidas: number;
}

interface EntradaListado {
  id: string;
  ruta: string; // /job_posting/<slug>-<id>
  contrato: string | undefined;
  remoto: boolean;
}

function esperaReal(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizar(valor: string): string {
  return valor.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
}

export function slugFactorialAceptable(slug: string): boolean {
  return SLUG_FORMA.test(slug);
}

/** fetchTexto agota los reintentos de 5xx y 429 con RedError: se expone el HttpError de origen. */
function errorDeOrigen(error: unknown): unknown {
  if (error instanceof RedError && error.cause instanceof HttpError) {
    return error.cause;
  }
  return error;
}

/**
 * Quita etiquetas con un recorrido lineal (indexOf hacia delante, sin regex sobre contenido no confiable):
 * cada etiqueta cuenta como un espacio y un "<" sin ">" posterior descarta el resto. Despues decodifica
 * entidades una sola vez (asi "&lt;b&gt;" queda como texto) y colapsa espacios.
 */
export function htmlATextoLineal(html: string): string {
  const partes: string[] = [];
  let posicion = 0;
  for (;;) {
    const inicio = html.indexOf("<", posicion);
    if (inicio === -1) {
      partes.push(html.slice(posicion));
      break;
    }
    const siguiente = html.charAt(inicio + 1);
    const esEtiqueta = /[A-Za-z/!]/.test(siguiente);
    if (!esEtiqueta) {
      partes.push(html.slice(posicion, inicio + 1));
      posicion = inicio + 1;
      continue;
    }
    partes.push(html.slice(posicion, inicio), " ");
    const fin = html.indexOf(">", inicio);
    if (fin === -1) {
      break;
    }
    posicion = fin + 1;
  }
  return decodificarEntidades(partes.join("")).replace(/\s+/g, " ").trim();
}

function esEspacio(caracter: string): boolean {
  return caracter === " " || caracter === "\n" || caracter === "\t" || caracter === "\r";
}

/** Valor del atributo (comillas simples o dobles) dentro de una etiqueta de apertura, con indexOf. */
function atributo(etiqueta: string, nombre: string): string | undefined {
  const patron = `${nombre}=`;
  let posicion = etiqueta.indexOf(patron);
  while (posicion !== -1) {
    const antes = posicion === 0 ? " " : etiqueta.charAt(posicion - 1);
    const comilla = etiqueta.charAt(posicion + patron.length);
    if (esEspacio(antes) && (comilla === "'" || comilla === '"')) {
      const desde = posicion + patron.length + 1;
      const fin = etiqueta.indexOf(comilla, desde);
      return fin === -1 ? undefined : etiqueta.slice(desde, fin);
    }
    posicion = etiqueta.indexOf(patron, posicion + 1);
  }
  return undefined;
}

/** Entradas del listado: un <li class='job-offer-item'> con data-job-postings-url de una oferta del propio host. */
function leerListado(host: string, html: string): { entradas: EntradaListado[]; plantillaReconocida: boolean } {
  const entradas = new Map<string, EntradaListado>();
  const plantillaReconocida = html.includes(MARCA_CLASE_OFERTA);
  let inicio = html.indexOf(MARCA_OFERTA);
  while (inicio !== -1) {
    const finEtiqueta = html.indexOf(">", inicio);
    if (finEtiqueta === -1) {
      break;
    }
    const etiqueta = html.slice(inicio, finEtiqueta + 1);
    inicio = html.indexOf(MARCA_OFERTA, finEtiqueta);
    const entrada = entradaDeUrl(host, atributo(etiqueta, "data-job-postings-url"), etiqueta);
    if (entrada !== undefined && !entradas.has(entrada.id)) {
      entradas.set(entrada.id, entrada);
    }
  }
  return { entradas: [...entradas.values()], plantillaReconocida };
}

function entradaDeUrl(host: string, valor: string | undefined, etiqueta: string): EntradaListado | undefined {
  if (valor === undefined) {
    return undefined;
  }
  let url: URL;
  try {
    url = new URL(valor);
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" || url.host !== host || !url.pathname.startsWith(PREFIJO_RUTA)) {
    return undefined;
  }
  const resto = url.pathname.slice(PREFIJO_RUTA.length);
  const id = resto.slice(resto.lastIndexOf("-") + 1);
  if (!/^\d{1,18}$/.test(id) || resto.includes("/") || !/^[A-Za-z0-9._~%-]{1,200}$/.test(resto)) {
    return undefined;
  }
  const tipo = atributo(etiqueta, "data-contract-type");
  return {
    id,
    ruta: url.pathname,
    contrato: tipo === undefined ? undefined : (CONTRATOS[tipo] ?? undefined),
    remoto: atributo(etiqueta, "data-is-remote") === "true",
  };
}

/** Contenido del <h1 ...> de cabecera (el primero de la pagina). */
function tituloDe(html: string): string | undefined {
  const inicio = html.indexOf("<h1");
  if (inicio === -1) {
    return undefined;
  }
  const finApertura = html.indexOf(">", inicio);
  const fin = finApertura === -1 ? -1 : html.indexOf("</h1>", finApertura);
  if (fin === -1) {
    return undefined;
  }
  const titulo = htmlATextoLineal(html.slice(finApertura + 1, fin));
  return titulo === "" ? undefined : titulo;
}

/** Contenido del <div class='styledText'> hasta su cierre, contando divs anidados con indexOf. */
function descripcionDe(html: string): string {
  const inicio = html.indexOf(MARCA_TEXTO);
  if (inicio === -1) {
    return "";
  }
  const desde = inicio + MARCA_TEXTO.length;
  let profundidad = 1;
  let posicion = desde;
  for (;;) {
    const apertura = html.indexOf("<div", posicion);
    const cierre = html.indexOf("</div>", posicion);
    if (cierre === -1) {
      return htmlATextoLineal(html.slice(desde));
    }
    if (apertura !== -1 && apertura < cierre) {
      profundidad++;
      posicion = apertura + 4;
      continue;
    }
    profundidad--;
    if (profundidad === 0) {
      return htmlATextoLineal(html.slice(desde, cierre));
    }
    posicion = cierre + 6;
  }
}

/** Textos de los datos de la ficha (contrato, jornada, sueldo, modalidad y ciudad, equipo), sin repetidos. */
function camposDetalle(html: string): string[] {
  const campos: string[] = [];
  let inicio = html.indexOf(MARCA_CAMPO_DETALLE);
  while (inicio !== -1) {
    const desde = inicio + MARCA_CAMPO_DETALLE.length;
    const fin = html.indexOf("</span>", desde);
    if (fin === -1) {
      break;
    }
    const texto = htmlATextoLineal(html.slice(desde, fin));
    if (texto !== "" && texto.length <= MAX_CARACTERES_CAMPO && !campos.includes(texto)) {
      campos.push(texto);
    }
    inicio = html.indexOf(MARCA_CAMPO_DETALLE, fin);
  }
  return campos;
}

interface FichaDetalle {
  contrato?: string;
  jornada?: string;
  sueldo?: string;
  modalidad?: string;
  lugar?: string;
  equipo?: string;
}

function clasificarCampos(campos: string[]): FichaDetalle {
  const ficha: FichaDetalle = {};
  for (const campo of campos) {
    const normalizado = normalizar(campo);
    const parentesis = campo.indexOf("(");
    if (campo.includes("€")) {
      ficha.sueldo ??= campo;
    } else if (normalizado.startsWith(JORNADA)) {
      ficha.jornada ??= campo;
    } else if (ETIQUETAS_CONTRATO.has(normalizado)) {
      ficha.contrato ??= campo;
    } else if (parentesis !== -1 && campo.endsWith(")")) {
      ficha.modalidad ??= campo.slice(0, parentesis).trim();
      ficha.lugar ??= campo.slice(parentesis + 1, -1).trim();
    } else {
      ficha.equipo ??= campo;
    }
  }
  return ficha;
}

function normalizarDetalle(slug: string, host: string, entrada: EntradaListado, htmlCompleto: string): OfertaNormalizada {
  // Tope de caracteres antes de procesar: el HTML es contenido no confiable.
  const html =
    htmlCompleto.length > MAX_CARACTERES_DETALLE ? htmlCompleto.slice(0, MAX_CARACTERES_DETALLE) : htmlCompleto;
  const titulo = tituloDe(html);
  if (titulo === undefined) {
    throw new RespuestaInvalidaError(slug, "detalle sin titulo", ATS);
  }
  const ficha = clasificarCampos(camposDetalle(html));
  const contrato = ficha.contrato ?? entrada.contrato;
  const cabecera = [
    ficha.equipo === undefined ? undefined : `Equipo: ${ficha.equipo}`,
    contrato === undefined ? undefined : `Contrato: ${contrato}`,
    ficha.jornada,
    ficha.modalidad === undefined ? undefined : `Modalidad: ${ficha.modalidad}`,
  ]
    .filter((parte): parte is string => parte !== undefined)
    .join(". ");
  const cuerpo = descripcionDe(html);
  const texto = [cabecera === "" ? "" : `${cabecera}.`, cuerpo].filter((parte) => parte !== "").join(" ");
  const modalidadAts = ficha.modalidad ?? (entrada.remoto ? "remoto" : undefined);

  return {
    ats: "factorial",
    slug,
    idExterno: entrada.id,
    titulo,
    texto,
    ubicacion: ubicacionConModalidad(ficha.lugar ?? "", modalidadAts),
    url: `https://${host}${entrada.ruta}`,
    sueldo: ficha.sueldo,
  };
}

/**
 * Lista las ofertas publicas de un portal de Factorial (<slug>.factorial.es). No hay API ni JSON-LD:
 * el listado de la portada y las paginas /job_posting/<titulo>-<id> llegan ya renderizados y se leen
 * con indexOf (sin regex sobre contenido no confiable).
 *
 * robots.txt (R9): se pide una vez por llamada, antes del listado; un 404 o 410 permite todo y cualquier
 * otro error se relanza. Si veta la portada se lanza RespuestaInvalidaError; una oferta vetada se salta
 * sin pedirla. Pausa entre peticiones (defecto 1000 ms), tope de 300 ofertas y de 1 MiB por pagina.
 *
 * Una portada 404 es BoardNoEncontradoError. Una portada sin ninguna marca de la plantilla (el HTML
 * cambio) es RespuestaInvalidaError, no "0 ofertas"; con la plantilla pero sin ofertas devuelve []. Un
 * detalle 404 se salta sin contarse; otro fallo, o un detalle sin titulo, se cuenta como omitido y se
 * sigue; si los omitidos superan el tope se relanza el ultimo error.
 */
export async function fetchFactorialConOmitidas(
  slug: string,
  opts: FactorialOptions = {},
): Promise<ResultadoFactorial> {
  if (!slugFactorialAceptable(slug)) {
    throw new RespuestaInvalidaError(
      slug.slice(0, SLUG_LONGITUD_EN_MENSAJE),
      "slug no valido, se espera el subdominio del portal",
      ATS,
    );
  }
  const { pausaMs = PAUSA_MS_POR_DEFECTO, maxOfertas = MAX_OFERTAS_POR_DEFECTO, ...resto } = opts;
  const sleep = resto.sleep ?? esperaReal;
  const host = `${slug}.${DOMINIO}`;

  let peticiones = 0;
  async function pedir(ruta: string, tope: number): Promise<string> {
    if (peticiones > 0) {
      await sleep(pausaMs);
    }
    peticiones++;
    return fetchTexto(`https://${host}${ruta}`, { ...resto, sleep, maxBytes: Math.min(resto.maxBytes ?? tope, tope) });
  }

  let robotsTxt = "";
  try {
    robotsTxt = await pedir("/robots.txt", MAX_BYTES_ROBOTS);
  } catch (error) {
    const original = errorDeOrigen(error);
    if (!(original instanceof HttpError && (original.status === 404 || original.status === 410))) {
      throw original;
    }
  }
  const permite = crearReglasRobots(robotsTxt);
  if (!permite("/")) {
    throw new RespuestaInvalidaError(slug, "robots.txt veta la portada", ATS);
  }

  let portada: string;
  try {
    portada = await pedir("/", MAX_BYTES_LISTADO);
  } catch (error) {
    const original = errorDeOrigen(error);
    if (original instanceof HttpError && original.status === 404) {
      throw new BoardNoEncontradoError(slug, { cause: original }, ATS);
    }
    throw original;
  }

  const listado = leerListado(host, portada);
  if (!listado.plantillaReconocida) {
    throw new RespuestaInvalidaError(slug, "la portada no tiene la plantilla de ofertas esperada", ATS);
  }
  const entradas = listado.entradas.slice(0, maxOfertas);
  const tope = Math.max(OMITIDAS_MINIMO, Math.ceil(OMITIDAS_PROPORCION * entradas.length));
  const ofertas: OfertaNormalizada[] = [];
  let omitidas = 0;
  for (const entrada of entradas) {
    if (!permite(entrada.ruta)) {
      continue;
    }
    let html: string;
    try {
      html = await pedir(entrada.ruta, MAX_BYTES_DETALLE);
    } catch (error) {
      const original = errorDeOrigen(error);
      if (original instanceof HttpError && original.status === 404) {
        continue;
      }
      if (
        original instanceof HttpError ||
        original instanceof RedError ||
        original instanceof CuerpoDemasiadoGrandeError
      ) {
        omitidas++;
        if (omitidas > tope) {
          throw original;
        }
        continue;
      }
      throw original;
    }
    try {
      ofertas.push(normalizarDetalle(slug, host, entrada, html));
    } catch (error) {
      if (!(error instanceof RespuestaInvalidaError)) {
        throw error;
      }
      omitidas++;
      if (omitidas > tope) {
        throw error;
      }
    }
  }
  return { ofertas, omitidas };
}

/** Igual que fetchFactorialConOmitidas pero solo devuelve las ofertas (las omitidas no se registran). */
export async function fetchFactorial(slug: string, opts: FactorialOptions = {}): Promise<OfertaNormalizada[]> {
  return (await fetchFactorialConOmitidas(slug, opts)).ofertas;
}

