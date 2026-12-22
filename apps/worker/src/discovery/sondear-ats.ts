import { ApagadoError, esperar, fetchJson } from "../http.js";
import { USER_AGENT_DESCUBRIMIENTO } from "./himalayas.js";

export type AtsSondeable = "greenhouse" | "lever" | "ashby";

export interface AtsEncontrado {
  ats: AtsSondeable;
  slug: string;
  urlEmpleo: string;
}

export interface OpcionesSondeo {
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  esperaEntrePeticionesMs?: number;
}

function tieneJobs(json: unknown): boolean {
  return (
    typeof json === "object" &&
    json !== null &&
    Array.isArray((json as { jobs?: unknown }).jobs)
  );
}

const SONDAS: {
  ats: AtsSondeable;
  url: (slug: string) => string;
  valido: (json: unknown) => boolean;
  urlEmpleo: (slug: string) => string;
}[] = [
  {
    ats: "greenhouse",
    url: (s) => `https://boards-api.greenhouse.io/v1/boards/${s}/jobs`,
    valido: tieneJobs,
    urlEmpleo: (s) => `https://boards.greenhouse.io/${s}`,
  },
  {
    ats: "lever",
    url: (s) => `https://api.lever.co/v0/postings/${s}?mode=json`,
    valido: (json) => Array.isArray(json),
    urlEmpleo: (s) => `https://jobs.lever.co/${s}`,
  },
  {
    ats: "ashby",
    url: (s) => `https://api.ashbyhq.com/posting-api/job-board/${s}`,
    valido: tieneJobs,
    urlEmpleo: (s) => `https://jobs.ashbyhq.com/${s}`,
  },
];

/** Prueba cada slug en Greenhouse, Lever y Ashby y devuelve el primer ATS valido. */
export async function sondearAts(
  slugs: readonly string[],
  opciones: OpcionesSondeo = {},
): Promise<AtsEncontrado | null> {
  const sleep = opciones.sleep ?? esperar;
  const espera = opciones.esperaEntrePeticionesMs ?? 1000;
  let primera = true;

  for (const slug of slugs) {
    const codificado = encodeURIComponent(slug);
    for (const sonda of SONDAS) {
      if (!primera) {
        await sleep(espera);
      }
      primera = false;
      try {
        const json = await fetchJson(sonda.url(codificado), {
          fetchImpl: opciones.fetchImpl,
          sleep: opciones.sleep,
          userAgent: USER_AGENT_DESCUBRIMIENTO,
          maxReintentos: 0,
        });
        if (sonda.valido(json)) {
          return { ats: sonda.ats, slug, urlEmpleo: sonda.urlEmpleo(codificado) };
        }
      } catch (error) {
        if (error instanceof ApagadoError) {
          throw error;
        }
        // Sin tablero en este ATS: se prueba el siguiente.
      }
    }
  }
  return null;
}
