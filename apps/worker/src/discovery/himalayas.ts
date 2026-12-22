import { z } from "zod";
import { fetchJson } from "../http.js";
import { describirError } from "../incidencias/paquete.js";
import { secretosDeEntorno } from "../incidencias/sanear.js";

export interface EmpresaEncontrada {
  nombre: string;
  slugFuente: string;
  urlFuente: string;
}

export interface OpcionesHimalayas {
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  esperaEntrePeticionesMs?: number;
  pais?: string;
}

export interface ResultadoBusqueda {
  empresas: EmpresaEncontrada[];
  errores: { termino: string; mensaje: string }[];
}

export const USER_AGENT_DESCUBRIMIENTO =
  "job-radar/0.1 (herramienta personal; descubrimiento de empresas)";

const jobSchema = z.looseObject({
  companyName: z.string().trim().min(1).max(200),
  companySlug: z.string().regex(/^[a-z0-9-]+$/),
});

const respuestaSchema = z.looseObject({ jobs: z.array(z.unknown()) });

const esperaReal = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/** Busca empresas en la API publica de Himalayas (solo primera pagina por termino). */
export async function buscarEmpresasHimalayas(
  terminos: readonly string[],
  opciones: OpcionesHimalayas = {},
): Promise<ResultadoBusqueda> {
  const sleep = opciones.sleep ?? esperaReal;
  const espera = opciones.esperaEntrePeticionesMs ?? 2000;
  const pais = opciones.pais ?? "Spain";
  const empresas: EmpresaEncontrada[] = [];
  const errores: ResultadoBusqueda["errores"] = [];
  const vistos = new Set<string>();

  for (const [i, termino] of terminos.entries()) {
    if (i > 0) {
      await sleep(espera);
    }
    const params = new URLSearchParams({ q: termino, country: pais });
    const url = `https://himalayas.app/jobs/api/search?${params.toString()}`;
    try {
      const json = await fetchJson(url, {
        fetchImpl: opciones.fetchImpl,
        sleep: opciones.sleep,
        userAgent: USER_AGENT_DESCUBRIMIENTO,
      });
      const respuesta = respuestaSchema.parse(json);
      for (const bruto of respuesta.jobs) {
        const job = jobSchema.safeParse(bruto);
        if (!job.success) {
          continue;
        }
        const slug = job.data.companySlug.trim();
        const nombre = job.data.companyName.trim();
        if (slug === "" || nombre === "" || vistos.has(slug)) {
          continue;
        }
        vistos.add(slug);
        empresas.push({
          nombre,
          slugFuente: slug,
          urlFuente: `https://himalayas.app/companies/${slug}`,
        });
      }
    } catch (error) {
      errores.push({
        termino,
        mensaje: describirError(error, secretosDeEntorno(process.env)),
      });
    }
  }
  return { empresas, errores };
}
