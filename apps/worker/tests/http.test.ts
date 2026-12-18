import { describe, it, expect, vi } from "vitest";
import {
  fetchJson,
  HttpError,
  RedError,
  USER_AGENT_POR_DEFECTO,
} from "../src/http.js";

const URL_PRUEBA = "https://example.invalid/v1/recurso";

function respuestaJson(cuerpo: unknown, status = 200): Response {
  return new Response(JSON.stringify(cuerpo), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function fetchConRespuestas(...respuestas: Array<Response | Error>) {
  const fetchImpl = vi.fn<typeof fetch>();
  for (const respuesta of respuestas) {
    if (respuesta instanceof Response) {
      fetchImpl.mockResolvedValueOnce(respuesta);
    } else {
      fetchImpl.mockRejectedValueOnce(respuesta);
    }
  }
  return fetchImpl;
}

function sleepEspia() {
  return vi.fn<(ms: number) => Promise<void>>(async () => {});
}

describe("fetchJson", () => {
  describe("cabeceras", () => {
    it("envia User-Agent y Accept en la peticion GET", async () => {
      const fetchImpl = fetchConRespuestas(respuestaJson({ ok: true }));

      await fetchJson(URL_PRUEBA, { fetchImpl, sleep: sleepEspia() });

      const [url, init] = fetchImpl.mock.calls[0] ?? [];
      const cabeceras = new Headers(init?.headers);
      expect(url).toBe(URL_PRUEBA);
      expect(init?.method ?? "GET").toBe("GET");
      expect(cabeceras.get("Accept")).toBe("application/json");
      expect(cabeceras.get("User-Agent")).toBe(USER_AGENT_POR_DEFECTO);
    });

    it("el User-Agent por defecto es identificable y contiene job-radar", () => {
      expect(USER_AGENT_POR_DEFECTO).toContain("job-radar");
    });

    it("usa el userAgent indicado en las opciones", async () => {
      const fetchImpl = fetchConRespuestas(respuestaJson({ ok: true }));

      await fetchJson(URL_PRUEBA, {
        fetchImpl,
        sleep: sleepEspia(),
        userAgent: "agente-de-prueba/1.0",
      });

      const init = fetchImpl.mock.calls[0]?.[1];
      expect(new Headers(init?.headers).get("User-Agent")).toBe("agente-de-prueba/1.0");
    });
  });

  describe("exito", () => {
    it("devuelve el JSON parseado a la primera sin esperar", async () => {
      const fetchImpl = fetchConRespuestas(respuestaJson({ ok: true, n: 2 }));
      const sleep = sleepEspia();

      const datos = await fetchJson(URL_PRUEBA, { fetchImpl, sleep });

      expect(datos).toEqual({ ok: true, n: 2 });
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect(sleep).not.toHaveBeenCalled();
    });
  });

  describe("reintentos", () => {
    it("un 500 seguido de 200 reintenta y devuelve el exito", async () => {
      const fetchImpl = fetchConRespuestas(
        new Response("", { status: 500 }),
        respuestaJson({ ok: true }),
      );
      const sleep = sleepEspia();

      const datos = await fetchJson(URL_PRUEBA, { fetchImpl, sleep, esperaBaseMs: 500 });

      expect(datos).toEqual({ ok: true });
      expect(fetchImpl).toHaveBeenCalledTimes(2);
      expect(sleep).toHaveBeenCalledTimes(1);
    });

    it("con maxReintentos por defecto hace como mucho 3 reintentos (4 llamadas) y luego RedError", async () => {
      const fetchImpl = vi.fn<typeof fetch>(async () => new Response("", { status: 500 }));
      const sleep = sleepEspia();

      const error = await fetchJson(URL_PRUEBA, { fetchImpl, sleep }).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(RedError);
      expect((error as RedError).intentos).toBe(4);
      expect(fetchImpl).toHaveBeenCalledTimes(4);
      expect(sleep).toHaveBeenCalledTimes(3);
    });

    it("la espera crece exponencialmente: 500, 1000 y 2000 ms con esperaBaseMs 500", async () => {
      const fetchImpl = vi.fn<typeof fetch>(async () => new Response("", { status: 503 }));
      const sleep = sleepEspia();

      await expect(
        fetchJson(URL_PRUEBA, { fetchImpl, sleep, esperaBaseMs: 500 }),
      ).rejects.toBeInstanceOf(RedError);

      expect(sleep).toHaveBeenNthCalledWith(1, 500);
      expect(sleep).toHaveBeenNthCalledWith(2, 1000);
      expect(sleep).toHaveBeenNthCalledWith(3, 2000);
    });

    it("un 429 se reintenta", async () => {
      const fetchImpl = fetchConRespuestas(
        new Response("", { status: 429 }),
        respuestaJson({ ok: true }),
      );

      const datos = await fetchJson(URL_PRUEBA, { fetchImpl, sleep: sleepEspia() });

      expect(datos).toEqual({ ok: true });
      expect(fetchImpl).toHaveBeenCalledTimes(2);
    });

    it("un 429 persistente termina en RedError", async () => {
      const fetchImpl = vi.fn<typeof fetch>(async () => new Response("", { status: 429 }));

      await expect(
        fetchJson(URL_PRUEBA, { fetchImpl, sleep: sleepEspia() }),
      ).rejects.toBeInstanceOf(RedError);
      expect(fetchImpl).toHaveBeenCalledTimes(4);
    });

    it("un error de red se reintenta y devuelve el exito", async () => {
      const fetchImpl = fetchConRespuestas(
        new TypeError("fetch failed"),
        respuestaJson({ ok: true }),
      );

      const datos = await fetchJson(URL_PRUEBA, { fetchImpl, sleep: sleepEspia() });

      expect(datos).toEqual({ ok: true });
      expect(fetchImpl).toHaveBeenCalledTimes(2);
    });

    it("un error de red persistente termina en RedError", async () => {
      const fetchImpl = vi.fn<typeof fetch>(async () => {
        throw new TypeError("fetch failed");
      });

      const error = await fetchJson(URL_PRUEBA, { fetchImpl, sleep: sleepEspia() }).catch(
        (e: unknown) => e,
      );

      expect(error).toBeInstanceOf(RedError);
      expect(fetchImpl).toHaveBeenCalledTimes(4);
    });

    it("un timeout se reintenta y termina en RedError", async () => {
      const fetchImpl = vi.fn<typeof fetch>(
        (_url, init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () =>
              reject(new DOMException("The operation was aborted", "AbortError")),
            );
          }),
      );

      const error = await fetchJson(URL_PRUEBA, {
        fetchImpl,
        sleep: sleepEspia(),
        timeoutMs: 20,
        maxReintentos: 2,
      }).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(RedError);
      expect((error as RedError).intentos).toBe(3);
      expect(fetchImpl).toHaveBeenCalledTimes(3);
    });

    it("maxReintentos por encima de 3 se topa en 3 reintentos", async () => {
      const fetchImpl = vi.fn<typeof fetch>(async () => new Response("", { status: 500 }));
      const sleep = sleepEspia();

      await expect(
        fetchJson(URL_PRUEBA, { fetchImpl, sleep, maxReintentos: 10 }),
      ).rejects.toBeInstanceOf(RedError);

      expect(fetchImpl).toHaveBeenCalledTimes(4);
      expect(sleep).toHaveBeenCalledTimes(3);
    });
  });

  describe("metodo POST y cuerpo JSON", () => {
    it("envia POST con el cuerpo serializado a JSON y Content-Type application/json", async () => {
      const fetchImpl = fetchConRespuestas(respuestaJson({ ok: true }));
      const cuerpo = { appliedFacets: {}, limit: 20, offset: 0, searchText: "" };

      await fetchJson(URL_PRUEBA, { fetchImpl, sleep: sleepEspia(), method: "POST", body: cuerpo });

      const init = fetchImpl.mock.calls[0]?.[1];
      expect(init?.method).toBe("POST");
      expect(init?.body).toBe(JSON.stringify(cuerpo));
      expect(new Headers(init?.headers).get("Content-Type")).toBe("application/json");
    });

    it("mantiene Accept y User-Agent en la peticion POST", async () => {
      const fetchImpl = fetchConRespuestas(respuestaJson({ ok: true }));

      await fetchJson(URL_PRUEBA, {
        fetchImpl,
        sleep: sleepEspia(),
        method: "POST",
        body: { a: 1 },
        userAgent: "agente-de-prueba/1.0",
      });

      const cabeceras = new Headers(fetchImpl.mock.calls[0]?.[1]?.headers);
      expect(cabeceras.get("Accept")).toBe("application/json");
      expect(cabeceras.get("User-Agent")).toBe("agente-de-prueba/1.0");
    });

    it("reenvia el mismo cuerpo al reintentar un 500 en POST", async () => {
      const fetchImpl = fetchConRespuestas(
        new Response("", { status: 500 }),
        respuestaJson({ ok: true }),
      );
      const cuerpo = { offset: 20, limit: 20 };

      await fetchJson(URL_PRUEBA, { fetchImpl, sleep: sleepEspia(), method: "POST", body: cuerpo });

      expect(fetchImpl).toHaveBeenCalledTimes(2);
      expect(fetchImpl.mock.calls[0]?.[1]?.body).toBe(JSON.stringify(cuerpo));
      expect(fetchImpl.mock.calls[1]?.[1]?.body).toBe(JSON.stringify(cuerpo));
    });

    it("una peticion GET sin body no envia cuerpo ni Content-Type", async () => {
      const fetchImpl = fetchConRespuestas(respuestaJson({ ok: true }));

      await fetchJson(URL_PRUEBA, { fetchImpl, sleep: sleepEspia() });

      const init = fetchImpl.mock.calls[0]?.[1];
      expect(init?.body).toBeUndefined();
      expect(new Headers(init?.headers).get("Content-Type")).toBeNull();
    });

    it("un 404 en POST lanza HttpError sin reintentar", async () => {
      const fetchImpl = fetchConRespuestas(new Response("", { status: 404 }));
      const sleep = sleepEspia();

      const error = await fetchJson(URL_PRUEBA, {
        fetchImpl,
        sleep,
        method: "POST",
        body: {},
      }).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(HttpError);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    });
  });

  describe("errores no reintentables", () => {
    it("un 404 lanza HttpError sin reintentar", async () => {
      const fetchImpl = fetchConRespuestas(new Response("", { status: 404 }));
      const sleep = sleepEspia();

      const error = await fetchJson(URL_PRUEBA, { fetchImpl, sleep }).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(HttpError);
      expect((error as HttpError).status).toBe(404);
      expect((error as HttpError).url).toBe(URL_PRUEBA);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect(sleep).not.toHaveBeenCalled();
    });
  });
});
