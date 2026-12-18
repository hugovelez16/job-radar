export const USER_AGENT_POR_DEFECTO = "job-radar/0.1 (lector personal de ofertas)";

const MAX_REINTENTOS_TOPE = 3;

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly url: string,
  ) {
    super(`HTTP ${status} al pedir ${url}`);
    this.name = "HttpError";
  }
}

export class RedError extends Error {
  constructor(
    readonly url: string,
    readonly intentos: number,
    options?: { cause?: unknown },
  ) {
    super(`Fallo de red tras ${intentos} intentos al pedir ${url}`, options);
    this.name = "RedError";
  }
}

export interface FetchJsonOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxReintentos?: number;
  esperaBaseMs?: number;
  sleep?: (ms: number) => Promise<void>;
  userAgent?: string;
  method?: "GET" | "POST";
  body?: unknown;
}

const esperaReal = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

function esReintentable(status: number): boolean {
  return status === 429 || status >= 500;
}

/**
 * GET (o POST con cuerpo JSON) con User-Agent identificable, tiempo de espera y reintentos acotados.
 * Reintenta errores de red, timeouts, 429 y 5xx con espera exponencial, reenviando el mismo cuerpo.
 * Otros 4xx lanzan HttpError sin reintentar. Agotados los reintentos lanza RedError.
 */
export async function fetchJson(url: string, opts: FetchJsonOptions = {}): Promise<unknown> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const maxReintentos = Math.min(Math.max(opts.maxReintentos ?? MAX_REINTENTOS_TOPE, 0), MAX_REINTENTOS_TOPE);
  const esperaBaseMs = opts.esperaBaseMs ?? 500;
  const sleep = opts.sleep ?? esperaReal;
  const userAgent = opts.userAgent ?? USER_AGENT_POR_DEFECTO;
  const method = opts.method ?? "GET";
  const cuerpo = opts.body === undefined ? undefined : JSON.stringify(opts.body);
  const cabeceras: Record<string, string> = { Accept: "application/json", "User-Agent": userAgent };
  if (cuerpo !== undefined) {
    cabeceras["Content-Type"] = "application/json";
  }

  let intentos = 0;
  let causa: unknown;

  for (let reintento = 0; ; reintento++) {
    intentos++;
    let respuesta: Response | undefined;
    try {
      respuesta = await fetchImpl(url, {
        method,
        headers: cabeceras,
        body: cuerpo,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      causa = error;
    }

    if (respuesta) {
      if (respuesta.ok) {
        return (await respuesta.json()) as unknown;
      }
      if (!esReintentable(respuesta.status)) {
        await respuesta.body?.cancel().catch(() => undefined);
        throw new HttpError(respuesta.status, url);
      }
      causa = new HttpError(respuesta.status, url);
      await respuesta.body?.cancel().catch(() => undefined);
    }

    if (reintento >= maxReintentos) {
      break;
    }
    await sleep(esperaBaseMs * 2 ** reintento);
  }

  throw new RedError(url, intentos, { cause: causa });
}
