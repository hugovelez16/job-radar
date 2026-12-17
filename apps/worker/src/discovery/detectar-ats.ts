// Detector de ATS a partir de la pagina de empleo de una empresa.
// Una sola peticion GET por URL, sin login, sin captcha y sin saltar limites.

export type Ats = "greenhouse" | "lever" | "ashby" | "workable" | "recruitee" | "personio" | "workday";

export interface ResultadoAts {
  ats: Ats;
  slug: string;
}

export interface OpcionesDetector {
  fetch?: typeof fetch;
  timeoutMs?: number;
}

const USER_AGENT = "job-radar/0.1 (herramienta personal; detector de ATS)";
const TIMEOUT_MS_POR_DEFECTO = 10_000;
// Limite del cuerpo leido: 2 MB (medido en caracteres con slice).
const LIMITE_CARACTERES = 2 * 1024 * 1024;

// Segmentos de ruta que nunca son un slug de empresa.
const RESERVADOS = new Set(["embed", "api", "v0", "v1"]);
const SLUG_VALIDO = /^[A-Za-z0-9_-]+$/;
// Locale opcional en rutas de Workday, por ejemplo en-US o es-ES.
const LOCALE = /^[a-z]{2}(?:-[a-z]{2,4})?$/i;

// Valores de href, src, data-src y action con comillas dobles, simples o sin comillas.
// El espacio previo garantiza que "src" no coincida dentro de "data-src".
const ATRIBUTO_URL = /\s(?:href|src|data-src|action)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;

function parsearHttp(texto: string): URL | null {
  try {
    const url = new URL(texto);
    return url.protocol === "http:" || url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

function slugValido(candidato: string | null | undefined): string | null {
  if (!candidato || !SLUG_VALIDO.test(candidato) || RESERVADOS.has(candidato.toLowerCase())) {
    return null;
  }
  return candidato;
}

function resultado(ats: Ats, candidato: string | null | undefined): ResultadoAts | null {
  const slug = slugValido(candidato);
  return slug ? { ats, slug } : null;
}

function segmentos(url: URL): string[] {
  return url.pathname.split("/").filter((segmento) => segmento.length > 0);
}

// Devuelve el segmento que sigue a la clave indicada (por ejemplo "boards" en /v1/boards/<slug>).
function segmentoTras(segs: string[], clave: string): string | undefined {
  const indice = segs.indexOf(clave);
  return indice >= 0 ? segs[indice + 1] : undefined;
}

// Reconoce el ATS de una URL absoluta ya parseada. Cada host pertenece a un solo ATS.
function detectarEnUrl(url: URL): ResultadoAts | null {
  const host = url.hostname;
  const segs = segmentos(url);

  if (host === "boards.greenhouse.io" || host === "job-boards.greenhouse.io") {
    // Formato embed: boards.greenhouse.io/embed/job_board?for=<slug>
    const slug = segs[0] === "embed" ? url.searchParams.get("for") : segs[0];
    return resultado("greenhouse", slug);
  }
  if (host === "boards-api.greenhouse.io") {
    return resultado("greenhouse", segmentoTras(segs, "boards"));
  }

  if (host === "jobs.lever.co" || host === "jobs.eu.lever.co") {
    return resultado("lever", segs[0]);
  }
  if (host === "api.lever.co") {
    return resultado("lever", segmentoTras(segs, "postings"));
  }

  if (host === "jobs.ashbyhq.com") {
    return resultado("ashby", segs[0]);
  }
  if (host === "api.ashbyhq.com") {
    return resultado("ashby", segmentoTras(segs, "job-board"));
  }

  // Solo apply.workable.com; la web de marketing de Workable no cuenta.
  if (host === "apply.workable.com") {
    return resultado("workable", segs[0]);
  }

  // <slug>.recruitee.com, ignorando www y api.
  const recruitee = /^([a-z0-9-]+)\.recruitee\.com$/.exec(host);
  const subdominioRecruitee = recruitee?.[1];
  if (subdominioRecruitee && subdominioRecruitee !== "www" && subdominioRecruitee !== "api") {
    return resultado("recruitee", subdominioRecruitee);
  }

  const personio = /^([a-z0-9-]+)\.jobs\.personio\.(?:de|com)$/.exec(host);
  if (personio) {
    return resultado("personio", personio[1]);
  }

  // <tenant>.wd<N>.myworkdayjobs.com/[locale/]<sitio>; el slug es "<tenant>.wd<N>/<sitio>".
  const workday = /^([a-z0-9-]+)\.(wd\d+)\.myworkdayjobs\.com$/.exec(host);
  const tenant = workday?.[1];
  const wd = workday?.[2];
  if (tenant && wd) {
    const primero = segs[0];
    const indiceSitio = segs.length >= 2 && primero !== undefined && LOCALE.test(primero) ? 1 : 0;
    const sitio = slugValido(segs[indiceSitio]);
    return sitio ? { ats: "workday", slug: `${tenant}.${wd}/${sitio}` } : null;
  }

  return null;
}

// Interpreta el valor de un atributo como URL. Admite URL protocol-relative (//host/ruta).
function urlDeAtributo(valor: string): URL | null {
  const texto = valor.trim().replaceAll("&amp;", "&");
  return parsearHttp(texto.startsWith("//") ? `https:${texto}` : texto);
}

export function detectarAtsEnHtml(html: string): ResultadoAts | null {
  for (const coincidencia of html.matchAll(ATRIBUTO_URL)) {
    const valor = coincidencia[1] ?? coincidencia[2] ?? coincidencia[3];
    if (valor === undefined) {
      continue;
    }
    const url = urlDeAtributo(valor);
    if (!url) {
      continue;
    }
    const encontrado = detectarEnUrl(url);
    if (encontrado) {
      return encontrado;
    }
  }
  return null;
}

export async function detectarAts(url: string, opciones: OpcionesDetector = {}): Promise<ResultadoAts | null> {
  const destino = parsearHttp(url);
  if (!destino) {
    return null;
  }

  const fetchFn = opciones.fetch ?? globalThis.fetch;
  let respuesta: Response;
  try {
    respuesta = await fetchFn(destino.href, {
      headers: { "User-Agent": USER_AGENT, Accept: "text/html" },
      signal: AbortSignal.timeout(opciones.timeoutMs ?? TIMEOUT_MS_POR_DEFECTO),
      redirect: "follow",
    });
  } catch {
    return null;
  }

  if (!respuesta.ok) {
    return null;
  }

  let cuerpo: string;
  try {
    cuerpo = (await respuesta.text()).slice(0, LIMITE_CARACTERES);
  } catch {
    return null;
  }

  const enHtml = detectarAtsEnHtml(cuerpo);
  if (enHtml) {
    return enHtml;
  }

  // Si la pagina no enlaza ningun ATS, la URL final tras redirecciones puede delatarlo.
  if (respuesta.url) {
    const urlFinal = parsearHttp(respuesta.url);
    if (urlFinal) {
      return detectarEnUrl(urlFinal);
    }
  }
  return null;
}
