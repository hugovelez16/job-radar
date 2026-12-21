import { describe, it, expect, vi } from "vitest";
import {
  CuerpoDemasiadoGrandeError,
  fetchJson,
  fetchTexto,
  HttpError,
  RedError,
  RedireccionError,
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

  describe("redirecciones", () => {
    it("pide siempre con redirect manual para revisar cada salto", async () => {
      const fetchImpl = fetchConRespuestas(respuestaJson({ ok: true }));

      await fetchJson(URL_PRUEBA, { fetchImpl, sleep: sleepEspia() });

      expect(fetchImpl.mock.calls[0]?.[1]?.redirect).toBe("manual");
    });

    it("una redireccion 302 a otro host lanza RedireccionError sin reintentar", async () => {
      const fetchImpl = fetchConRespuestas(
        new Response(null, { status: 302, headers: { location: "https://otro.invalid/x" } }),
      );
      const sleep = sleepEspia();

      const error = await fetchJson(URL_PRUEBA, { fetchImpl, sleep }).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(RedireccionError);
      expect((error as RedireccionError).url).toBe(URL_PRUEBA);
      expect((error as RedireccionError).destino).toBe("https://otro.invalid");
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect(sleep).not.toHaveBeenCalled();
    });

    it("una redireccion 301 a otro puerto del mismo hostname lanza RedireccionError", async () => {
      const fetchImpl = fetchConRespuestas(
        new Response(null, {
          status: 301,
          headers: { location: "https://example.invalid:8443/v1/recurso" },
        }),
      );

      const error = await fetchJson(URL_PRUEBA, { fetchImpl, sleep: sleepEspia() }).catch(
        (e: unknown) => e,
      );

      expect(error).toBeInstanceOf(RedireccionError);
      expect((error as RedireccionError).destino).toBe("https://example.invalid:8443");
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    });

    it("una redireccion https a http en el mismo host lanza RedireccionError sin reintentar", async () => {
      const fetchImpl = fetchConRespuestas(
        new Response(null, {
          status: 301,
          headers: { location: "http://example.invalid/v1/recurso" },
        }),
      );
      const sleep = sleepEspia();

      const error = await fetchJson(URL_PRUEBA, { fetchImpl, sleep }).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(RedireccionError);
      expect((error as RedireccionError).destino).toBe("http://example.invalid");
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect(sleep).not.toHaveBeenCalled();
    });

    it("un destino con protocolo distinto de http o https lanza RedireccionError", async () => {
      const fetchImpl = fetchConRespuestas(
        new Response(null, { status: 302, headers: { location: "ftp://example.invalid/x" } }),
      );

      const error = await fetchJson(URL_PRUEBA, { fetchImpl, sleep: sleepEspia() }).catch(
        (e: unknown) => e,
      );

      expect(error).toBeInstanceOf(RedireccionError);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    });

    it("destino no incluye ruta, query ni userinfo", async () => {
      const fetchImpl = fetchConRespuestas(
        new Response(null, {
          status: 302,
          headers: { location: "https://usuario:secreto@otro.example/ruta?token=abc" },
        }),
      );

      const error = await fetchJson(URL_PRUEBA, { fetchImpl, sleep: sleepEspia() }).catch(
        (e: unknown) => e,
      );

      expect(error).toBeInstanceOf(RedireccionError);
      expect((error as RedireccionError).destino).toBe("https://otro.example");
      expect((error as RedireccionError).message).not.toContain("secreto");
      expect((error as RedireccionError).message).not.toContain("token");
    });

    it("un Location no parseable da destino vacio y un mensaje distinto al de sin Location", async () => {
      const sinLocation = await fetchJson(URL_PRUEBA, {
        fetchImpl: fetchConRespuestas(new Response(null, { status: 302 })),
        sleep: sleepEspia(),
      }).catch((e: unknown) => e);
      const invalido = await fetchJson(URL_PRUEBA, {
        fetchImpl: fetchConRespuestas(
          new Response(null, { status: 302, headers: { location: "http://" } }),
        ),
        sleep: sleepEspia(),
      }).catch((e: unknown) => e);

      expect(invalido).toBeInstanceOf(RedireccionError);
      expect((invalido as RedireccionError).destino).toBe("");
      expect((invalido as RedireccionError).message).not.toBe((sinLocation as RedireccionError).message);
    });

    it("una Location relativa en el mismo host se sigue y devuelve el JSON", async () => {
      const fetchImpl = fetchConRespuestas(
        new Response(null, { status: 302, headers: { location: "/v2/recurso" } }),
        respuestaJson({ ok: true }),
      );
      const sleep = sleepEspia();

      const datos = await fetchJson(URL_PRUEBA, { fetchImpl, sleep });

      expect(datos).toEqual({ ok: true });
      expect(fetchImpl).toHaveBeenCalledTimes(2);
      expect(fetchImpl.mock.calls[1]?.[0]).toBe("https://example.invalid/v2/recurso");
      expect(sleep).not.toHaveBeenCalled();
    });

    it("un 307 en POST al mismo host reenvia metodo y cuerpo identicos", async () => {
      const fetchImpl = fetchConRespuestas(
        new Response(null, { status: 307, headers: { location: "/v2/recurso" } }),
        respuestaJson({ ok: true }),
      );
      const cuerpo = { offset: 0, limit: 20 };

      await fetchJson(URL_PRUEBA, { fetchImpl, sleep: sleepEspia(), method: "POST", body: cuerpo });

      expect(fetchImpl).toHaveBeenCalledTimes(2);
      const segundo = fetchImpl.mock.calls[1]?.[1];
      expect(fetchImpl.mock.calls[1]?.[0]).toBe("https://example.invalid/v2/recurso");
      expect(segundo?.method).toBe("POST");
      expect(segundo?.body).toBe(JSON.stringify(cuerpo));
    });

    it("supera maxRedirecciones (2) con saltos al mismo host y lanza RedireccionError", async () => {
      const fetchImpl = vi.fn<typeof fetch>(
        async () => new Response(null, { status: 302, headers: { location: "/bucle" } }),
      );

      const error = await fetchJson(URL_PRUEBA, {
        fetchImpl,
        sleep: sleepEspia(),
        maxRedirecciones: 2,
      }).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(RedireccionError);
      expect(fetchImpl).toHaveBeenCalledTimes(3);
    });

    it("un 302 sin cabecera Location lanza RedireccionError con destino vacio", async () => {
      const fetchImpl = fetchConRespuestas(new Response(null, { status: 302 }));

      const error = await fetchJson(URL_PRUEBA, { fetchImpl, sleep: sleepEspia() }).catch(
        (e: unknown) => e,
      );

      expect(error).toBeInstanceOf(RedireccionError);
      expect((error as RedireccionError).destino).toBe("");
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    });
  });

  describe("tope de tamano del cuerpo", () => {
    it("Content-Length mayor que maxBytes lanza CuerpoDemasiadoGrandeError sin leer el cuerpo", async () => {
      const fetchImpl = fetchConRespuestas(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "content-type": "application/json", "content-length": "1000" },
        }),
      );
      const sleep = sleepEspia();

      const error = await fetchJson(URL_PRUEBA, { fetchImpl, sleep, maxBytes: 100 }).catch(
        (e: unknown) => e,
      );

      expect(error).toBeInstanceOf(CuerpoDemasiadoGrandeError);
      expect((error as CuerpoDemasiadoGrandeError).limiteBytes).toBe(100);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect(sleep).not.toHaveBeenCalled();
    });

    it("sin Content-Length corta el stream al superar maxBytes y lo cancela", async () => {
      const encoder = new TextEncoder();
      const cancel = vi.fn();
      let chunksEmitidos = 0;
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          chunksEmitidos++;
          if (chunksEmitidos > 10) {
            controller.close();
            return;
          }
          controller.enqueue(encoder.encode("x".repeat(60)));
        },
        cancel,
      });
      const fetchImpl = fetchConRespuestas(
        new Response(stream, { status: 200, headers: { "content-type": "application/json" } }),
      );
      const sleep = sleepEspia();

      const error = await fetchJson(URL_PRUEBA, { fetchImpl, sleep, maxBytes: 100 }).catch(
        (e: unknown) => e,
      );

      expect(error).toBeInstanceOf(CuerpoDemasiadoGrandeError);
      expect(cancel).toHaveBeenCalledTimes(1);
      expect(chunksEmitidos).toBeLessThan(10);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect(sleep).not.toHaveBeenCalled();
    });

    it("un fallo al leer el stream se reintenta y devuelve el exito", async () => {
      const roto = new ReadableStream<Uint8Array>({
        pull(controller) {
          controller.error(new Error("lectura abortada"));
        },
      });
      const fetchImpl = fetchConRespuestas(
        new Response(roto, { status: 200, headers: { "content-type": "application/json" } }),
        respuestaJson({ ok: true }),
      );
      const sleep = sleepEspia();

      const datos = await fetchJson(URL_PRUEBA, { fetchImpl, sleep });

      expect(datos).toEqual({ ok: true });
      expect(fetchImpl).toHaveBeenCalledTimes(2);
      expect(sleep).toHaveBeenCalledTimes(1);
    });

    it("un fallo persistente al leer el stream termina en RedError con la causa", async () => {
      const fetchImpl = vi.fn<typeof fetch>(
        async () =>
          new Response(
            new ReadableStream<Uint8Array>({
              pull(controller) {
                controller.error(new Error("lectura abortada"));
              },
            }),
            { status: 200 },
          ),
      );

      const error = await fetchJson(URL_PRUEBA, { fetchImpl, sleep: sleepEspia() }).catch(
        (e: unknown) => e,
      );

      expect(error).toBeInstanceOf(RedError);
      expect((error as RedError).intentos).toBe(4);
      expect(((error as RedError).cause as Error).message).toBe("lectura abortada");
      expect(fetchImpl).toHaveBeenCalledTimes(4);
    });

    it("un JSON invalido sigue lanzando SyntaxError sin reintentar", async () => {
      const fetchImpl = fetchConRespuestas(new Response("{no es json", { status: 200 }));
      const sleep = sleepEspia();

      const error = await fetchJson(URL_PRUEBA, { fetchImpl, sleep }).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(SyntaxError);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect(sleep).not.toHaveBeenCalled();
    });

    it("un cuerpo JSON de exactamente maxBytes bytes se parsea bien", async () => {
      const texto = `{"a":"${"x".repeat(92)}"}`;
      expect(new TextEncoder().encode(texto).byteLength).toBe(100);
      const fetchImpl = fetchConRespuestas(
        new Response(texto, { status: 200, headers: { "content-type": "application/json" } }),
      );

      const datos = await fetchJson(URL_PRUEBA, { fetchImpl, sleep: sleepEspia(), maxBytes: 100 });

      expect(datos).toEqual({ a: "x".repeat(92) });
    });

    it("por defecto el tope es 5 MiB: Content-Length de 5 MiB + 1 falla y uno pequeno pasa", async () => {
      const limite = 5 * 1024 * 1024;
      const fetchImpl = fetchConRespuestas(
        new Response("{}", {
          status: 200,
          headers: { "content-type": "application/json", "content-length": String(limite + 1) },
        }),
      );

      const error = await fetchJson(URL_PRUEBA, { fetchImpl, sleep: sleepEspia() }).catch(
        (e: unknown) => e,
      );

      expect(error).toBeInstanceOf(CuerpoDemasiadoGrandeError);
      expect((error as CuerpoDemasiadoGrandeError).limiteBytes).toBe(limite);

      const fetchPequeno = fetchConRespuestas(respuestaJson({ ok: true }));
      await expect(
        fetchJson(URL_PRUEBA, { fetchImpl: fetchPequeno, sleep: sleepEspia() }),
      ).resolves.toEqual({ ok: true });
    });
  });
});

describe("fetchJson: causa del RedError", () => {
  it("HTTP 429 persistente indica la causa HTTP 429 en el mensaje", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response("", { status: 429 }));

    const error = await fetchJson(URL_PRUEBA, { fetchImpl, sleep: sleepEspia() }).catch(
      (e: unknown) => e,
    );

    expect(error).toBeInstanceOf(RedError);
    expect((error as RedError).message).toContain("(causa: HTTP 429)");
    expect((error as RedError).message).toContain(URL_PRUEBA);
  });

  it("HTTP 503 persistente indica la causa HTTP 503 en el mensaje", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response("", { status: 503 }));

    const error = await fetchJson(URL_PRUEBA, { fetchImpl, sleep: sleepEspia() }).catch(
      (e: unknown) => e,
    );

    expect(error).toBeInstanceOf(RedError);
    expect((error as RedError).message).toContain("(causa: HTTP 503)");
  });

  it("error de fetch con cause.code ECONNRESET indica ECONNRESET", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      throw new TypeError("fetch failed", { cause: { code: "ECONNRESET" } });
    });

    const error = await fetchJson(URL_PRUEBA, { fetchImpl, sleep: sleepEspia() }).catch(
      (e: unknown) => e,
    );

    expect(error).toBeInstanceOf(RedError);
    expect((error as RedError).message).toContain("ECONNRESET");
  });

  it("error de fetch con cause.code ETIMEDOUT indica ETIMEDOUT", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      throw new TypeError("fetch failed", { cause: { code: "ETIMEDOUT" } });
    });

    const error = await fetchJson(URL_PRUEBA, { fetchImpl, sleep: sleepEspia() }).catch(
      (e: unknown) => e,
    );

    expect(error).toBeInstanceOf(RedError);
    expect((error as RedError).message).toContain("ETIMEDOUT");
  });

  it("un error con name TimeoutError indica timeout", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      throw new DOMException("The operation timed out", "TimeoutError");
    });

    const error = await fetchJson(URL_PRUEBA, { fetchImpl, sleep: sleepEspia() }).catch(
      (e: unknown) => e,
    );

    expect(error).toBeInstanceOf(RedError);
    expect((error as RedError).message).toContain("timeout");
  });

  it("un fallo al leer el stream del cuerpo indica lectura del cuerpo", async () => {
    const fetchImpl = vi.fn<typeof fetch>(
      async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            pull(controller) {
              controller.error(new Error("lectura abortada"));
            },
          }),
          { status: 200 },
        ),
    );

    const error = await fetchJson(URL_PRUEBA, { fetchImpl, sleep: sleepEspia() }).catch(
      (e: unknown) => e,
    );

    expect(error).toBeInstanceOf(RedError);
    expect((error as RedError).message).toContain("lectura del cuerpo");
  });

  it("una causa que no es Error indica desconocida", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => Promise.reject("cadena"));

    const error = await fetchJson(URL_PRUEBA, { fetchImpl, sleep: sleepEspia() }).catch(
      (e: unknown) => e,
    );

    expect(error).toBeInstanceOf(RedError);
    expect((error as RedError).message).toContain("desconocida");
  });

  it("el error original se conserva en cause", async () => {
    const original = new TypeError("fetch failed", { cause: { code: "ECONNRESET" } });
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      throw original;
    });

    const error = await fetchJson(URL_PRUEBA, { fetchImpl, sleep: sleepEspia() }).catch(
      (e: unknown) => e,
    );

    expect(error).toBeInstanceOf(RedError);
    expect((error as RedError).cause).toBe(original);
  });

  it("el mensaje no incluye cuerpo, cabeceras ni texto de error sin codigo", async () => {
    const respuesta503 = new Response("SECRETO-CUERPO", {
      status: 503,
      headers: { "x-secreto": "SECRETO-CAB" },
    });
    const fetchImpl = fetchConRespuestas(respuesta503);
    const errorHttp = await fetchJson(URL_PRUEBA, {
      fetchImpl,
      sleep: sleepEspia(),
      maxReintentos: 0,
    }).catch((e: unknown) => e);

    const fetchMsg = vi.fn<typeof fetch>(async () => {
      throw new Error("SECRETO-MSG");
    });
    const errorRed = await fetchJson(URL_PRUEBA, {
      fetchImpl: fetchMsg,
      sleep: sleepEspia(),
      maxReintentos: 0,
    }).catch((e: unknown) => e);

    for (const error of [errorHttp, errorRed]) {
      expect(error).toBeInstanceOf(RedError);
      const mensaje = (error as RedError).message;
      expect(mensaje).not.toContain("SECRETO-CUERPO");
      expect(mensaje).not.toContain("SECRETO-CAB");
      expect(mensaje).not.toContain("SECRETO-MSG");
    }
  });
});

describe("fetchTexto", () => {
  it("devuelve el cuerpo tal cual como texto, incluido HTML o XML que no es JSON", async () => {
    const cuerpo = '<?xml version="1.0"?><urlset><url><loc>https://example.invalid/a</loc></url></urlset>';
    const fetchImpl = fetchConRespuestas(
      new Response(cuerpo, { status: 200, headers: { "content-type": "application/xml" } }),
    );

    const texto = await fetchTexto(URL_PRUEBA, { fetchImpl, sleep: sleepEspia() });

    expect(texto).toBe(cuerpo);
  });

  it("envia User-Agent identificable y la cabecera Accept de HTML", async () => {
    const fetchImpl = fetchConRespuestas(new Response("<html></html>", { status: 200 }));

    await fetchTexto(URL_PRUEBA, { fetchImpl, sleep: sleepEspia() });

    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    const cabeceras = new Headers(init?.headers);
    expect(url).toBe(URL_PRUEBA);
    expect(init?.method ?? "GET").toBe("GET");
    expect(cabeceras.get("User-Agent")).toBe(USER_AGENT_POR_DEFECTO);
    expect(cabeceras.get("Accept")).toBe(
      "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    );
  });

  it("reintenta un 503 y devuelve el texto de la respuesta posterior", async () => {
    const fetchImpl = fetchConRespuestas(
      new Response("", { status: 503 }),
      new Response("<p>ok</p>", { status: 200 }),
    );
    const sleep = sleepEspia();

    const texto = await fetchTexto(URL_PRUEBA, { fetchImpl, sleep, esperaBaseMs: 500 });

    expect(texto).toBe("<p>ok</p>");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledTimes(1);
  });

  it("un 404 lanza HttpError sin reintentar", async () => {
    const fetchImpl = fetchConRespuestas(new Response("", { status: 404 }));
    const sleep = sleepEspia();

    const error = await fetchTexto(URL_PRUEBA, { fetchImpl, sleep }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(HttpError);
    expect((error as HttpError).status).toBe(404);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("superar maxBytes lanza CuerpoDemasiadoGrandeError", async () => {
    const fetchImpl = fetchConRespuestas(new Response("x".repeat(200), { status: 200 }));

    const error = await fetchTexto(URL_PRUEBA, {
      fetchImpl,
      sleep: sleepEspia(),
      maxBytes: 100,
    }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(CuerpoDemasiadoGrandeError);
    expect((error as CuerpoDemasiadoGrandeError).limiteBytes).toBe(100);
  });
});
