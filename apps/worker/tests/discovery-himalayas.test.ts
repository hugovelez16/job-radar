import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import {
  buscarEmpresasHimalayas,
  USER_AGENT_DESCUBRIMIENTO,
} from "../src/discovery/himalayas.js";

const URL_DEVOPS = "https://himalayas.app/jobs/api/search?q=devops&country=Spain";
const URL_CLOUD = "https://himalayas.app/jobs/api/search?q=cloud&country=Spain";

function leerFixture(ruta: string): string {
  return readFileSync(new URL(`./fixtures/himalayas/${ruta}`, import.meta.url), "utf8");
}

function respuestaJson(cuerpo: string, status = 200): Response {
  return new Response(cuerpo, {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** Fetch falso que enruta por URL exacta. Las URL sin ruta devuelven 404. */
function fetchPorUrl(rutas: Record<string, () => Promise<Response>>) {
  return vi.fn<typeof fetch>(async (url) => {
    const ruta = rutas[String(url)];
    if (!ruta) {
      return respuestaJson('{"error":"no encontrado"}', 404);
    }
    return ruta();
  });
}

function devuelve(cuerpo: string, status = 200): () => Promise<Response> {
  return async () => respuestaJson(cuerpo, status);
}

const sleepInmediato = async (): Promise<void> => {};

describe("buscarEmpresasHimalayas", () => {
  describe("caso feliz", () => {
    it("devuelve nombre, slug y URL de la empresa a partir de cada job", async () => {
      const fetchImpl = fetchPorUrl({ [URL_DEVOPS]: devuelve(leerFixture("busqueda-devops.json")) });

      const resultado = await buscarEmpresasHimalayas(["devops"], {
        fetchImpl,
        sleep: sleepInmediato,
      });

      expect(resultado.empresas[0]).toEqual({
        nombre: "Nimbus Ejemplo S.L.",
        slugFuente: "nimbus-ejemplo",
        urlFuente: "https://himalayas.app/companies/nimbus-ejemplo",
      });
      expect(resultado.errores).toEqual([]);
    });

    it("recorta los espacios del nombre de la empresa", async () => {
      const fetchImpl = fetchPorUrl({
        "https://himalayas.app/jobs/api/search?q=cloud&country=Spain": devuelve(
          leerFixture("busqueda-cloud.json"),
        ),
      });

      const resultado = await buscarEmpresasHimalayas(["cloud"], {
        fetchImpl,
        sleep: sleepInmediato,
      });

      expect(resultado.empresas.map((e) => e.nombre)).toContain("Vega Ficticia");
    });

    it("usa pais Spain por defecto", async () => {
      const fetchImpl = fetchPorUrl({ [URL_DEVOPS]: devuelve(leerFixture("vacia.json")) });

      await buscarEmpresasHimalayas(["devops"], { fetchImpl, sleep: sleepInmediato });

      expect(fetchImpl.mock.calls[0]?.[0]).toBe(URL_DEVOPS);
    });

    it("usa el pais indicado en las opciones", async () => {
      const fetchImpl = fetchPorUrl({
        "https://himalayas.app/jobs/api/search?q=devops&country=Portugal": devuelve(
          leerFixture("vacia.json"),
        ),
      });

      await buscarEmpresasHimalayas(["devops"], {
        fetchImpl,
        sleep: sleepInmediato,
        pais: "Portugal",
      });

      expect(fetchImpl.mock.calls[0]?.[0]).toBe(
        "https://himalayas.app/jobs/api/search?q=devops&country=Portugal",
      );
    });
  });

  describe("peticion HTTP", () => {
    it("llama exactamente a la URL de busqueda con el termino y el pais", async () => {
      const fetchImpl = fetchPorUrl({ [URL_DEVOPS]: devuelve(leerFixture("vacia.json")) });

      await buscarEmpresasHimalayas(["devops"], { fetchImpl, sleep: sleepInmediato });

      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect(fetchImpl.mock.calls[0]?.[0]).toBe(URL_DEVOPS);
    });

    it("codifica el termino en el parametro q", async () => {
      const fetchImpl = fetchPorUrl({});

      await buscarEmpresasHimalayas(["ingeniero/a cloud"], {
        fetchImpl,
        sleep: sleepInmediato,
      });

      const url = new URL(String(fetchImpl.mock.calls[0]?.[0]));
      expect(url.searchParams.get("q")).toBe("ingeniero/a cloud");
      expect(url.origin + url.pathname).toBe("https://himalayas.app/jobs/api/search");
    });

    it("pide solo la primera pagina aunque totalCount indique mas resultados", async () => {
      const datos = JSON.parse(leerFixture("busqueda-devops.json")) as Record<string, unknown>;
      datos.totalCount = 45;
      datos.limit = 20;
      const fetchImpl = fetchPorUrl({ [URL_DEVOPS]: devuelve(JSON.stringify(datos)) });

      await buscarEmpresasHimalayas(["devops"], { fetchImpl, sleep: sleepInmediato });

      expect(fetchImpl).toHaveBeenCalledTimes(1);
      const url = new URL(String(fetchImpl.mock.calls[0]?.[0]));
      expect(url.searchParams.has("offset")).toBe(false);
      expect(url.searchParams.has("page")).toBe(false);
    });

    it("envia la cabecera User-Agent de descubrimiento", async () => {
      const fetchImpl = fetchPorUrl({ [URL_DEVOPS]: devuelve(leerFixture("vacia.json")) });

      await buscarEmpresasHimalayas(["devops"], { fetchImpl, sleep: sleepInmediato });

      const init = fetchImpl.mock.calls[0]?.[1];
      const userAgent = new Headers(init?.headers).get("User-Agent");
      expect(userAgent).toBe(USER_AGENT_DESCUBRIMIENTO);
      expect(userAgent).toContain("job-radar");
    });

    it("hace una peticion por termino, en orden", async () => {
      const fetchImpl = fetchPorUrl({
        [URL_DEVOPS]: devuelve(leerFixture("vacia.json")),
        [URL_CLOUD]: devuelve(leerFixture("vacia.json")),
      });

      await buscarEmpresasHimalayas(["devops", "cloud"], { fetchImpl, sleep: sleepInmediato });

      expect(fetchImpl).toHaveBeenCalledTimes(2);
      expect(fetchImpl.mock.calls[0]?.[0]).toBe(URL_DEVOPS);
      expect(fetchImpl.mock.calls[1]?.[0]).toBe(URL_CLOUD);
    });

    it("sin terminos no hace ninguna peticion", async () => {
      const fetchImpl = fetchPorUrl({});

      const resultado = await buscarEmpresasHimalayas([], { fetchImpl, sleep: sleepInmediato });

      expect(fetchImpl).not.toHaveBeenCalled();
      expect(resultado).toEqual({ empresas: [], errores: [] });
    });
  });

  describe("esperas entre peticiones", () => {
    it("no espera antes de la primera peticion y espera entre las siguientes", async () => {
      const eventos: string[] = [];
      const fetchImpl = vi.fn<typeof fetch>(async (url) => {
        eventos.push(`fetch ${String(url)}`);
        return respuestaJson(leerFixture("vacia.json"));
      });
      const sleep = vi.fn(async (ms: number) => {
        eventos.push(`sleep ${ms}`);
      });

      await buscarEmpresasHimalayas(["devops", "cloud"], {
        fetchImpl,
        sleep,
        esperaEntrePeticionesMs: 1500,
      });

      expect(eventos).toEqual([`fetch ${URL_DEVOPS}`, "sleep 1500", `fetch ${URL_CLOUD}`]);
    });

    it("no llama a sleep con un solo termino", async () => {
      const fetchImpl = fetchPorUrl({ [URL_DEVOPS]: devuelve(leerFixture("vacia.json")) });
      const sleep = vi.fn(sleepInmediato);

      await buscarEmpresasHimalayas(["devops"], { fetchImpl, sleep });

      expect(sleep).not.toHaveBeenCalled();
    });

    it("por defecto espera 2000 ms entre peticiones", async () => {
      const fetchImpl = fetchPorUrl({
        [URL_DEVOPS]: devuelve(leerFixture("vacia.json")),
        [URL_CLOUD]: devuelve(leerFixture("vacia.json")),
      });
      const sleep = vi.fn(sleepInmediato);

      await buscarEmpresasHimalayas(["devops", "cloud"], { fetchImpl, sleep });

      expect(sleep).toHaveBeenCalledTimes(1);
      expect(sleep).toHaveBeenCalledWith(2000);
    });

    it("espera entre peticiones aunque la anterior haya fallado", async () => {
      const eventos: string[] = [];
      const fetchImpl = vi.fn<typeof fetch>(async (url) => {
        eventos.push(`fetch ${String(url)}`);
        return respuestaJson('{"error":"no encontrado"}', 404);
      });
      const sleep = vi.fn(async (ms: number) => {
        eventos.push(`sleep ${ms}`);
      });

      await buscarEmpresasHimalayas(["devops", "cloud"], {
        fetchImpl,
        sleep,
        esperaEntrePeticionesMs: 700,
      });

      expect(eventos).toEqual([`fetch ${URL_DEVOPS}`, "sleep 700", `fetch ${URL_CLOUD}`]);
    });
  });

  describe("validacion de la respuesta", () => {
    it("omite los jobs sin companySlug", async () => {
      const fetchImpl = fetchPorUrl({ [URL_DEVOPS]: devuelve(leerFixture("busqueda-devops.json")) });

      const resultado = await buscarEmpresasHimalayas(["devops"], {
        fetchImpl,
        sleep: sleepInmediato,
      });

      expect(resultado.empresas.map((e) => e.nombre)).not.toContain("Sin Identificador SA");
    });

    it("omite los jobs sin companyName", async () => {
      const datos = JSON.parse(leerFixture("busqueda-devops.json")) as {
        jobs: Array<Record<string, unknown>>;
      };
      delete datos.jobs[1]?.companyName;
      const fetchImpl = fetchPorUrl({ [URL_DEVOPS]: devuelve(JSON.stringify(datos)) });

      const resultado = await buscarEmpresasHimalayas(["devops"], {
        fetchImpl,
        sleep: sleepInmediato,
      });

      expect(resultado.empresas.map((e) => e.slugFuente)).not.toContain("cobalto-demo");
      expect(resultado.errores).toEqual([]);
    });

    it("omite el job cuyo companySlug no cumple el formato [a-z0-9-]", async () => {
      const datos = JSON.parse(leerFixture("busqueda-devops.json")) as {
        jobs: Array<Record<string, unknown>>;
      };
      datos.jobs[1] = { ...datos.jobs[1], companySlug: "../x?y" };
      const fetchImpl = fetchPorUrl({ [URL_DEVOPS]: devuelve(JSON.stringify(datos)) });

      const resultado = await buscarEmpresasHimalayas(["devops"], {
        fetchImpl,
        sleep: sleepInmediato,
      });

      expect(resultado.empresas.map((e) => e.slugFuente)).toEqual(["nimbus-ejemplo"]);
      expect(resultado.errores).toEqual([]);
    });

    it("omite el job cuyo companyName supera 200 caracteres", async () => {
      const datos = JSON.parse(leerFixture("busqueda-devops.json")) as {
        jobs: Array<Record<string, unknown>>;
      };
      datos.jobs[1] = { ...datos.jobs[1], companyName: "a".repeat(201) };
      const fetchImpl = fetchPorUrl({ [URL_DEVOPS]: devuelve(JSON.stringify(datos)) });

      const resultado = await buscarEmpresasHimalayas(["devops"], {
        fetchImpl,
        sleep: sleepInmediato,
      });

      expect(resultado.empresas.map((e) => e.slugFuente)).toEqual(["nimbus-ejemplo"]);
      expect(resultado.errores).toEqual([]);
    });

    it("omite el job cuyo companyName no es texto y mantiene el resto", async () => {
      const datos = JSON.parse(leerFixture("busqueda-devops.json")) as {
        jobs: Array<Record<string, unknown>>;
      };
      datos.jobs[1] = { ...datos.jobs[1], companyName: 42 };
      const fetchImpl = fetchPorUrl({ [URL_DEVOPS]: devuelve(JSON.stringify(datos)) });

      const resultado = await buscarEmpresasHimalayas(["devops"], {
        fetchImpl,
        sleep: sleepInmediato,
      });

      expect(resultado.empresas.map((e) => e.slugFuente)).toEqual(["nimbus-ejemplo"]);
    });

    it("una respuesta sin array jobs es un error de ese termino", async () => {
      const fetchImpl = fetchPorUrl({ [URL_DEVOPS]: devuelve(leerFixture("sin-jobs.json")) });

      const resultado = await buscarEmpresasHimalayas(["devops"], {
        fetchImpl,
        sleep: sleepInmediato,
      });

      expect(resultado.empresas).toEqual([]);
      expect(resultado.errores).toHaveLength(1);
      expect(resultado.errores[0]?.termino).toBe("devops");
      expect(resultado.errores[0]?.mensaje).toBeTruthy();
    });
  });

  describe("deduplicacion", () => {
    it("deduplica por companySlug entre terminos y conserva la primera aparicion", async () => {
      const fetchImpl = fetchPorUrl({
        [URL_DEVOPS]: devuelve(leerFixture("busqueda-devops.json")),
        [URL_CLOUD]: devuelve(leerFixture("busqueda-cloud.json")),
      });

      const resultado = await buscarEmpresasHimalayas(["devops", "cloud"], {
        fetchImpl,
        sleep: sleepInmediato,
      });

      expect(resultado.empresas.map((e) => e.slugFuente)).toEqual([
        "nimbus-ejemplo",
        "cobalto-demo",
        "vega-ficticia",
      ]);
      expect(resultado.empresas[0]?.nombre).toBe("Nimbus Ejemplo S.L.");
    });

    it("deduplica un slug repetido dentro del mismo termino", async () => {
      const fetchImpl = fetchPorUrl({ [URL_DEVOPS]: devuelve(leerFixture("busqueda-devops.json")) });

      const resultado = await buscarEmpresasHimalayas(["devops"], {
        fetchImpl,
        sleep: sleepInmediato,
      });

      const slugs = resultado.empresas.map((e) => e.slugFuente);
      expect(slugs.filter((s) => s === "nimbus-ejemplo")).toHaveLength(1);
    });
  });

  describe("respuesta vacia", () => {
    it("devuelve lista vacia y sin errores cuando jobs es []", async () => {
      const fetchImpl = fetchPorUrl({ [URL_DEVOPS]: devuelve(leerFixture("vacia.json")) });

      const resultado = await buscarEmpresasHimalayas(["devops"], {
        fetchImpl,
        sleep: sleepInmediato,
      });

      expect(resultado).toEqual({ empresas: [], errores: [] });
    });
  });

  describe("errores por termino", () => {
    it("un 403 se registra con su termino y sigue con el siguiente", async () => {
      const fetchImpl = fetchPorUrl({
        [URL_DEVOPS]: devuelve('{"error":"prohibido"}', 403),
        [URL_CLOUD]: devuelve(leerFixture("busqueda-cloud.json")),
      });

      const resultado = await buscarEmpresasHimalayas(["devops", "cloud"], {
        fetchImpl,
        sleep: sleepInmediato,
      });

      expect(resultado.errores).toHaveLength(1);
      expect(resultado.errores[0]?.termino).toBe("devops");
      expect(resultado.errores[0]?.mensaje).toContain("403");
      expect(resultado.empresas.map((e) => e.slugFuente)).toEqual(["nimbus-ejemplo", "vega-ficticia"]);
    });

    it("un 404 se registra como error del termino", async () => {
      const fetchImpl = fetchPorUrl({});

      const resultado = await buscarEmpresasHimalayas(["devops"], {
        fetchImpl,
        sleep: sleepInmediato,
      });

      expect(resultado.empresas).toEqual([]);
      expect(resultado.errores).toEqual([
        expect.objectContaining({ termino: "devops" }),
      ]);
    });

    it("un 500 persistente se reintenta y queda registrado como error del termino", async () => {
      const fetchImpl = fetchPorUrl({
        [URL_DEVOPS]: devuelve("", 500),
        [URL_CLOUD]: devuelve(leerFixture("busqueda-cloud.json")),
      });
      const sleep = vi.fn(sleepInmediato);

      const resultado = await buscarEmpresasHimalayas(["devops", "cloud"], {
        fetchImpl,
        sleep,
      });

      // Un termino con 500 agota los reintentos de fetchJson (1 peticion + 3 reintentos).
      const peticionesDevops = fetchImpl.mock.calls.filter((c) => String(c[0]) === URL_DEVOPS);
      expect(peticionesDevops).toHaveLength(4);
      expect(resultado.errores).toEqual([expect.objectContaining({ termino: "devops" })]);
      expect(resultado.empresas.map((e) => e.slugFuente)).toContain("vega-ficticia");
    });

    it("un tiempo de espera agotado se registra como error y no lanza", async () => {
      const fetchImpl = vi.fn<typeof fetch>(async (url) => {
        if (String(url) === URL_DEVOPS) {
          throw new DOMException("The operation timed out.", "TimeoutError");
        }
        return respuestaJson(leerFixture("busqueda-cloud.json"));
      });

      const resultado = await buscarEmpresasHimalayas(["devops", "cloud"], {
        fetchImpl,
        sleep: sleepInmediato,
      });

      expect(resultado.errores).toEqual([expect.objectContaining({ termino: "devops" })]);
      expect(resultado.empresas.map((e) => e.slugFuente)).toEqual(["nimbus-ejemplo", "vega-ficticia"]);
    });

    it("un fallo de red se registra como error del termino", async () => {
      const fetchImpl = vi.fn<typeof fetch>(async () => {
        throw new TypeError("fetch failed");
      });

      const resultado = await buscarEmpresasHimalayas(["devops"], {
        fetchImpl,
        sleep: sleepInmediato,
      });

      expect(resultado.empresas).toEqual([]);
      expect(resultado.errores).toEqual([expect.objectContaining({ termino: "devops" })]);
    });

    it("si todos los terminos fallan no lanza y devuelve un error por termino", async () => {
      const fetchImpl = fetchPorUrl({
        [URL_DEVOPS]: devuelve("", 503),
        [URL_CLOUD]: devuelve('{"error":"prohibido"}', 403),
      });

      const resultado = await buscarEmpresasHimalayas(["devops", "cloud"], {
        fetchImpl,
        sleep: sleepInmediato,
      });

      expect(resultado.empresas).toEqual([]);
      expect(resultado.errores.map((e) => e.termino)).toEqual(["devops", "cloud"]);
    });
  });
});
