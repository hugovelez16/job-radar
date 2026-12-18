// Detector de ATS a partir de la pagina de empleo de una empresa.
// Una peticion GET por salto (hasta 3 redirecciones, resueltas a mano), sin login, sin captcha y sin saltar limites.
// No se resuelve DNS: el filtro de hosts solo mira el nombre o la IP literal de cada URL.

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
// Tope del cuerpo leido, en bytes (UTF-8): 2 MiB.
const LIMITE_BYTES = 2 * 1024 * 1024;
// Numero maximo de redirecciones que se siguen.
const MAX_REDIRECCIONES = 3;
const ESTADOS_REDIRECCION = new Set([301, 302, 303, 307, 308]);
const TIPOS_HTML = /text\/html|application\/xhtml\+xml/i;

// Segmentos de ruta que nunca son un slug de empresa.
const RESERVADOS = new Set(["embed", "api", "v0", "v1"]);
const SLUG_VALIDO = /^[A-Za-z0-9_-]+$/;
// Locale opcional en rutas de Workday, por ejemplo en-US o es-ES.
const LOCALE = /^[a-z]{2}(?:-[a-z]{2,4})?$/i;
const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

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

// Ipv4 de rangos no publicos o de bucle local: se rechaza si cae en alguno de ellos.
function ipv4Permitida(a: number, b: number): boolean {
  if (a === 0 || a === 10 || a === 127) {
    return false;
  }
  if (a === 100 && b >= 64 && b <= 127) {
    return false;
  }
  if (a === 169 && b === 254) {
    return false;
  }
  if (a === 172 && b >= 16 && b <= 31) {
    return false;
  }
  return !(a === 192 && b === 168);
}

// Expande una IPv6 literal (sin corchetes) a sus 8 grupos de 16 bits. Devuelve null si no es valida.
function grupos16(texto: string): number[] | null {
  const partes = texto.split("::");
  if (partes.length > 2) {
    return null;
  }
  const izquierda = partes[0] ? partes[0].split(":") : [];
  const derecha = partes.length === 2 && partes[1] ? partes[1].split(":") : [];
  if (partes.length === 1 && izquierda.length !== 8) {
    return null;
  }
  const huecos = 8 - izquierda.length - derecha.length;
  if (partes.length === 2 && huecos < 1) {
    return null;
  }
  const todos = [...izquierda, ...Array.from({ length: partes.length === 2 ? huecos : 0 }, () => "0"), ...derecha];
  const valores = todos.map((grupo) => (/^[0-9a-f]{1,4}$/i.test(grupo) ? Number.parseInt(grupo, 16) : Number.NaN));
  return valores.some(Number.isNaN) || valores.length !== 8 ? null : valores;
}

function ipv6Permitida(texto: string): boolean {
  const grupos = grupos16(texto);
  if (!grupos) {
    return false;
  }
  const primeros5Cero = grupos.slice(0, 5).every((valor) => valor === 0);
  // "::" y "::1".
  if (grupos.every((valor) => valor === 0) || (grupos.slice(0, 7).every((valor) => valor === 0) && grupos[7] === 1)) {
    return false;
  }
  const primero = grupos[0] ?? 0;
  // fc00::/7 y fe80::/10.
  if ((primero & 0xfe00) === 0xfc00 || (primero & 0xffc0) === 0xfe80) {
    return false;
  }
  // IPv4 mapeada ::ffff:a.b.c.d; Node la normaliza a los dos ultimos grupos en hexadecimal.
  if (primeros5Cero && grupos[5] === 0xffff) {
    const alto = grupos[6] ?? 0;
    return ipv4Permitida(alto >> 8, alto & 0xff);
  }
  return true;
}

// Acepta solo el nombre o la IP literal de un host publico. Los corchetes de IPv6 se quitan antes de analizar.
function hostPermitido(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (host.startsWith("[") && host.endsWith("]")) {
    return ipv6Permitida(host.slice(1, -1));
  }
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return false;
  }
  const ipv4 = IPV4.exec(host);
  if (ipv4) {
    return ipv4Permitida(Number(ipv4[1]), Number(ipv4[2]));
  }
  return true;
}

// Resuelve texto (absoluto o relativo a base) y devuelve la URL solo si es http(s) y su host esta permitido.
function destinoValido(texto: string, base?: URL): URL | null {
  try {
    const url = parsearHttp(new URL(texto, base).href);
    return url && hostPermitido(url.hostname) ? url : null;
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

// Una peticion GET con redirect manual. Devuelve null si falla la red o se agota el tiempo.
async function pedir(fetchFn: typeof fetch, url: URL, senal: AbortSignal): Promise<Response | null> {
  try {
    return await fetchFn(url.href, {
      headers: { "User-Agent": USER_AGENT, Accept: "text/html" },
      signal: senal,
      redirect: "manual",
    });
  } catch {
    return null;
  }
}

// Lee el cuerpo hasta LIMITE_BYTES bytes, cancela el flujo si se alcanza el tope y decodifica en UTF-8.
async function leerCuerpo(flujo: ReadableStream<Uint8Array>): Promise<string | null> {
  const lector = flujo.getReader();
  const trozos: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await lector.read();
      if (done) {
        break;
      }
      const restante = LIMITE_BYTES - total;
      if (value.byteLength >= restante) {
        trozos.push(value.subarray(0, restante));
        total = LIMITE_BYTES;
        break;
      }
      trozos.push(value);
      total += value.byteLength;
    }
  } catch {
    return null;
  }

  if (total >= LIMITE_BYTES) {
    try {
      await lector.cancel();
    } catch {
      // El flujo ya estaba cerrado; no afecta al resultado.
    }
  }

  const bytes = new Uint8Array(total);
  let desplazamiento = 0;
  for (const trozo of trozos) {
    bytes.set(trozo, desplazamiento);
    desplazamiento += trozo.byteLength;
  }
  return new TextDecoder("utf-8").decode(bytes);
}

export async function detectarAts(url: string, opciones: OpcionesDetector = {}): Promise<ResultadoAts | null> {
  const inicial = destinoValido(url);
  if (!inicial) {
    return null;
  }

  const fetchFn = opciones.fetch ?? globalThis.fetch;
  // Una sola senal de tiempo para toda la operacion: todos los saltos y la lectura del cuerpo.
  const senal = AbortSignal.timeout(opciones.timeoutMs ?? TIMEOUT_MS_POR_DEFECTO);

  let actual = inicial;
  let respuesta: Response;
  for (let salto = 0; ; salto++) {
    const recibida = await pedir(fetchFn, actual, senal);
    if (!recibida) {
      return null;
    }
    respuesta = recibida;
    if (!ESTADOS_REDIRECCION.has(respuesta.status)) {
      break;
    }
    const location = respuesta.headers.get("location");
    if (!location || salto >= MAX_REDIRECCIONES) {
      return null;
    }
    const siguiente = destinoValido(location, actual);
    if (!siguiente) {
      return null;
    }
    actual = siguiente;
  }

  if (!respuesta.ok) {
    return null;
  }

  if (!TIPOS_HTML.test(respuesta.headers.get("content-type") ?? "")) {
    return null;
  }

  const longitud = respuesta.headers.get("content-length");
  if (longitud !== null && Number(longitud) > LIMITE_BYTES) {
    return null;
  }

  const flujo = respuesta.body;
  if (!flujo) {
    return null;
  }

  const cuerpo = await leerCuerpo(flujo);
  if (cuerpo === null) {
    return null;
  }

  const enHtml = detectarAtsEnHtml(cuerpo);
  if (enHtml) {
    return enHtml;
  }

  // Si la pagina no enlaza ningun ATS, la URL del ultimo salto puede delatarlo.
  return detectarEnUrl(actual);
}
