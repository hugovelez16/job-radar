export const USER_AGENT_POR_DEFECTO = "job-radar/0.1 (lector personal de ofertas)";

const MAX_REINTENTOS_TOPE = 3;

// Senal de apagado del worker, comun a todas las peticiones del proceso (la registra arrancar()).
let senalApagado: AbortSignal | undefined;

export function registrarSenalApagado(senal: AbortSignal | undefined): void {
  senalApagado = senal;
}

export class ApagadoError extends Error {
  override name = "ApagadoError";

  constructor() {
    super("Peticion cancelada por el apagado del worker");
  }
}

function comprobarApagado(): void {
  if (senalApagado?.aborted) {
    throw new ApagadoError();
  }
}

/** Espera entre peticiones o reintentos; rechaza con ApagadoError al empezar el apagado. */
export function esperar(ms: number): Promise<void> {
  const senal = senalApagado;
  return new Promise((resolve, reject) => {
    if (senal?.aborted) {
      reject(new ApagadoError());
      return;
    }
    const cancelar = (): void => {
      clearTimeout(temporizador);
      reject(new ApagadoError());
    };
    const temporizador = setTimeout(() => {
      senal?.removeEventListener("abort", cancelar);
      resolve();
    }, ms);
    senal?.addEventListener("abort", cancelar, { once: true });
  });
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly url: string,
  ) {
    super(`HTTP ${status} al pedir ${url}`);
    this.name = "HttpError";
  }
}

const PATRON_CODIGO = /^[A-Z][A-Z0-9_]{2,}$/;
const PATRON_NOMBRE = /^[A-Za-z]{1,40}$/;

function codigoDe(valor: unknown): string | undefined {
  if (typeof valor === "object" && valor !== null && "code" in valor) {
    const codigo = valor.code;
    if (typeof codigo === "string" && PATRON_CODIGO.test(codigo)) {
      return codigo;
    }
  }
  return undefined;
}

/**
 * Resume la causa de un fallo de red en una etiqueta corta y segura: nunca incluye
 * error.message, cuerpos ni cabeceras. Devuelve "HTTP <status>", "timeout", un codigo
 * de error (p. ej. ECONNRESET), el name del error o "desconocida".
 */
export function resumirCausa(causa: unknown): string {
  if (causa instanceof HttpError) {
    return `HTTP ${causa.status}`;
  }
  if (causa instanceof Error) {
    if (causa.name === "TimeoutError" || causa.name === "AbortError") {
      return "timeout";
    }
    const codigo = codigoDe(causa.cause) ?? codigoDe(causa);
    if (codigo !== undefined) {
      return codigo;
    }
    if (PATRON_NOMBRE.test(causa.name)) {
      return causa.name;
    }
  }
  return "desconocida";
}

export class RedError extends Error {
  constructor(
    readonly url: string,
    readonly intentos: number,
    options?: { cause?: unknown; resumenCausa?: string },
  ) {
    super(
      `Fallo de red tras ${intentos} intentos al pedir ${url} (causa: ${options?.resumenCausa ?? resumirCausa(options?.cause)})`,
      { cause: options?.cause },
    );
    this.name = "RedError";
  }
}

export class RedireccionError extends Error {
  override name = "RedireccionError";

  constructor(
    readonly url: string,
    readonly destino: string,
    motivo?: string,
  ) {
    super(
      motivo !== undefined
        ? `Redireccion no permitida al pedir ${url}: ${motivo}`
        : destino === ""
          ? `Redireccion sin destino al pedir ${url}`
          : `Redireccion no permitida al pedir ${url}: destino ${destino}`,
    );
  }
}

export class CuerpoDemasiadoGrandeError extends Error {
  override name = "CuerpoDemasiadoGrandeError";

  constructor(
    readonly url: string,
    readonly limiteBytes: number,
  ) {
    super(`El cuerpo de ${url} supera el limite de ${limiteBytes} bytes`);
  }
}

/** Fallo interno al leer el stream del cuerpo (timeout, abort, corte de red); se trata como fallo de red. */
class ErrorLecturaCuerpo extends Error {
  constructor(causa: unknown) {
    super("Fallo al leer el cuerpo de la respuesta", { cause: causa });
    this.name = "ErrorLecturaCuerpo";
  }
}

const MAX_BYTES_POR_DEFECTO = 5 * 1024 * 1024;
const MAX_REDIRECCIONES_POR_DEFECTO = 5;
const STATUS_REDIRECCION = new Set([301, 302, 303, 307, 308]);

export interface FetchJsonOptions {
  fetchImpl?: typeof fetch;
  maxBytes?: number;
  maxRedirecciones?: number;
  timeoutMs?: number;
  maxReintentos?: number;
  esperaBaseMs?: number;
  sleep?: (ms: number) => Promise<void>;
  userAgent?: string;
  method?: "GET" | "POST";
  body?: unknown;
}

export type FetchTextoOptions = Omit<FetchJsonOptions, "method" | "body">;

const ACCEPT_JSON = "application/json";
const ACCEPT_TEXTO = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";

type LectorCuerpo<T> = (respuesta: Response, urlActual: string, maxBytes: number) => Promise<T>;

function esReintentable(status: number): boolean {
  return status === 429 || status >= 500;
}

async function cancelar(respuesta: Response): Promise<void> {
  await respuesta.body?.cancel().catch(() => undefined);
}

async function leerBytesLimitados(respuesta: Response, url: string, maxBytes: number): Promise<Uint8Array> {
  const longitud = respuesta.headers.get("content-length");
  if (longitud !== null && longitud.trim() !== "") {
    const declarada = Number(longitud);
    if (Number.isFinite(declarada) && declarada > maxBytes) {
      await cancelar(respuesta);
      throw new CuerpoDemasiadoGrandeError(url, maxBytes);
    }
  }

  const trozos: Uint8Array[] = [];
  let total = 0;
  if (respuesta.body) {
    const lector = respuesta.body.getReader();
    for (;;) {
      let lectura: ReadableStreamReadResult<Uint8Array>;
      try {
        lectura = await lector.read();
      } catch (error) {
        throw new ErrorLecturaCuerpo(error);
      }
      const { done, value } = lectura;
      if (done) {
        break;
      }
      total += value.byteLength;
      if (total > maxBytes) {
        await lector.cancel().catch(() => undefined);
        throw new CuerpoDemasiadoGrandeError(url, maxBytes);
      }
      trozos.push(value);
    }
  }

  const completo = new Uint8Array(total);
  let posicion = 0;
  for (const trozo of trozos) {
    completo.set(trozo, posicion);
    posicion += trozo.byteLength;
  }
  return completo;
}

async function leerJson(respuesta: Response, url: string, maxBytes: number): Promise<unknown> {
  const bytes = await leerBytesLimitados(respuesta, url, maxBytes);
  return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
}

async function leerTexto(respuesta: Response, url: string, maxBytes: number): Promise<string> {
  const bytes = await leerBytesLimitados(respuesta, url, maxBytes);
  return new TextDecoder().decode(bytes);
}

/**
 * Nucleo comun de fetchJson y fetchTexto: GET (o POST con cuerpo JSON) con User-Agent identificable,
 * tiempo de espera y reintentos acotados. La cabecera Accept y la forma de leer el cuerpo las pone el
 * llamador (accept y leer).
 * Reintenta errores de red, timeouts, 429 y 5xx con espera exponencial, reenviando el mismo cuerpo.
 * Otros 4xx lanzan HttpError sin reintentar. Agotados los reintentos lanza RedError, cuyo mensaje
 * incluye la causa resumida del ultimo fallo (resumirCausa; nunca el texto del error ni el cuerpo).
 * No sigue redirecciones automaticamente: las 301/302/303/307/308 al mismo origin que la URL original
 * (esquema, host y puerto; solo http: o https:) se siguen a mano hasta maxRedirecciones saltos
 * (por defecto 5) con el mismo metodo y cuerpo, sin consumir reintentos; a otro origin, sin Location
 * o por encima del tope lanza RedireccionError sin reintentar. RedireccionError.destino contiene solo
 * el origin del destino (sin ruta, query ni userinfo), o cadena vacia si no se puede determinar.
 * El cuerpo se lee con un tope de maxBytes (por defecto 5 MiB); si lo supera lanza
 * CuerpoDemasiadoGrandeError sin reintentar. Un fallo al leer el stream del cuerpo (timeout, abort)
 * cuenta como fallo de red y se reintenta; un JSON invalido lanza SyntaxError sin reintentar.
 * Cada salto y cada reintento usa su propio timeout de timeoutMs, de modo que el tiempo total esta
 * acotado (por los saltos, los reintentos y las esperas) pero es mayor que timeoutMs.
 * Con la senal de apagado abortada no inicia peticiones, cancela la que este en vuelo y lanza
 * ApagadoError.
 */
async function pedirCuerpo<T>(
  url: string,
  opts: FetchJsonOptions,
  accept: string,
  leer: LectorCuerpo<T>,
): Promise<T> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const maxReintentos = Math.min(Math.max(opts.maxReintentos ?? MAX_REINTENTOS_TOPE, 0), MAX_REINTENTOS_TOPE);
  const esperaBaseMs = opts.esperaBaseMs ?? 500;
  const maxBytes = opts.maxBytes ?? MAX_BYTES_POR_DEFECTO;
  const maxRedirecciones = opts.maxRedirecciones ?? MAX_REDIRECCIONES_POR_DEFECTO;
  const sleep = opts.sleep ?? esperar;
  const userAgent = opts.userAgent ?? USER_AGENT_POR_DEFECTO;
  const method = opts.method ?? "GET";
  const cuerpo = opts.body === undefined ? undefined : JSON.stringify(opts.body);
  const cabeceras: Record<string, string> = { Accept: accept, "User-Agent": userAgent };
  if (cuerpo !== undefined) {
    cabeceras["Content-Type"] = "application/json";
  }

  let intentos = 0;
  let causa: unknown;
  let resumenCausa: string | undefined;

  for (let reintento = 0; ; reintento++) {
    intentos++;
    let respuesta: Response | undefined;
    let urlActual = url;
    for (let saltos = 0; ; saltos++) {
      comprobarApagado();
      const limite = AbortSignal.timeout(timeoutMs);
      try {
        respuesta = await fetchImpl(urlActual, {
          method,
          headers: cabeceras,
          body: cuerpo,
          redirect: "manual",
          signal: senalApagado ? AbortSignal.any([limite, senalApagado]) : limite,
        });
      } catch (error) {
        comprobarApagado();
        causa = error;
        resumenCausa = undefined;
        respuesta = undefined;
        break;
      }

      if (!STATUS_REDIRECCION.has(respuesta.status)) {
        break;
      }
      await cancelar(respuesta);
      const location = respuesta.headers.get("location");
      if (location === null || location === "") {
        throw new RedireccionError(url, "");
      }
      let destino: URL;
      try {
        destino = new URL(location, urlActual);
      } catch {
        throw new RedireccionError(url, "", "Location no valido");
      }
      const protocoloValido = destino.protocol === "http:" || destino.protocol === "https:";
      if (!protocoloValido || destino.origin !== new URL(url).origin || saltos >= maxRedirecciones) {
        throw new RedireccionError(url, destino.origin === "null" ? "" : destino.origin);
      }
      urlActual = destino.href;
    }

    if (respuesta) {
      if (respuesta.ok) {
        try {
          return await leer(respuesta, urlActual, maxBytes);
        } catch (error) {
          if (!(error instanceof ErrorLecturaCuerpo)) {
            throw error;
          }
          comprobarApagado();
          causa = error.cause;
          resumenCausa = `lectura del cuerpo: ${resumirCausa(error.cause)}`;
        }
      } else {
        if (!esReintentable(respuesta.status)) {
          await respuesta.body?.cancel().catch(() => undefined);
          throw new HttpError(respuesta.status, url);
        }
        causa = new HttpError(respuesta.status, url);
        resumenCausa = undefined;
        await respuesta.body?.cancel().catch(() => undefined);
      }
    }

    if (reintento >= maxReintentos) {
      break;
    }
    await sleep(esperaBaseMs * 2 ** reintento);
  }

  throw new RedError(url, intentos, { cause: causa, resumenCausa });
}

/**
 * GET de un recurso que se parsea como JSON. Mismas garantias que pedirCuerpo: un JSON invalido
 * lanza SyntaxError sin reintentar.
 */
export async function fetchJson(url: string, opts: FetchJsonOptions = {}): Promise<unknown> {
  return pedirCuerpo(url, opts, ACCEPT_JSON, leerJson);
}

/**
 * GET de un recurso de texto (HTML o XML) que devuelve el cuerpo decodificado como UTF-8. Mismas
 * garantias que fetchJson: User-Agent identificable, tiempo de espera, reintentos acotados, redirecciones
 * solo al mismo origin, tope de bytes y los mismos errores (HttpError, RedError, RedireccionError,
 * CuerpoDemasiadoGrandeError). Envia Accept de HTML y XML.
 */
export async function fetchTexto(url: string, opts: FetchTextoOptions = {}): Promise<string> {
  return pedirCuerpo(url, opts, ACCEPT_TEXTO, leerTexto);
}
