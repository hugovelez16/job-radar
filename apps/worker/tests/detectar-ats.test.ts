import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { detectarAts, detectarAtsEnHtml } from "../src/discovery/detectar-ats";

// Todas las pruebas usan fixtures locales o fetch simulado. Ninguna toca la red.

const URL_EMPRESA = "https://empresa-ejemplo.test/empleo";
const LIMITE_CUERPO = 2 * 1024 * 1024;

function leerFixture(nombre: string): string {
  const ruta = fileURLToPath(new URL(`./fixtures/detector/${nombre}`, import.meta.url));
  return readFileSync(ruta, "utf8");
}

function enlace(url: string): string {
  return `<main><a href="${url}">Ofertas</a></main>`;
}

function codificar(texto: string): Uint8Array {
  return new TextEncoder().encode(texto);
}

interface OpcionesRespuesta {
  status?: number;
  cabeceras?: Record<string, string>;
  sinContentType?: boolean;
}

// Respuesta real de Response. Por defecto es HTML; sinContentType quita la cabecera.
// El cuerpo se pasa siempre como bytes o stream para que Response no añada un content-type propio.
function crearRespuesta(
  cuerpo: string | ReadableStream<Uint8Array> | null,
  opciones: OpcionesRespuesta = {},
): Response {
  const cabeceras = new Headers(opciones.cabeceras);
  if (!opciones.sinContentType && !cabeceras.has("content-type")) {
    cabeceras.set("content-type", "text/html; charset=utf-8");
  }
  const cuerpoBytes = typeof cuerpo === "string" ? codificar(cuerpo) : cuerpo;
  return new Response(cuerpoBytes, { status: opciones.status ?? 200, headers: cabeceras });
}

// Respuesta de redireccion sin cuerpo; location es opcional para probar la ausencia de cabecera.
function redireccion(status: number, location?: string): Response {
  return new Response(null, { status, headers: location === undefined ? {} : { location } });
}

// Respuesta cuyo cuerpo no debe leerse: cualquier acceso a body o a text() invoca cuerpoLeido.
function crearRespuestaEspia(cabeceras: Record<string, string>, cuerpoLeido: () => void): Response {
  const cuerpo = codificar(enlace("https://jobs.lever.co/contoso"));
  return {
    ok: true,
    status: 200,
    url: "",
    headers: new Headers(cabeceras),
    get body() {
      cuerpoLeido();
      return new ReadableStream<Uint8Array>({
        start(controlador) {
          controlador.enqueue(cuerpo);
          controlador.close();
        },
      });
    },
    text: async () => {
      cuerpoLeido();
      return enlace("https://jobs.lever.co/contoso");
    },
  } as unknown as Response;
}

// Bytes totales del flujo grande de prueba: el doble del tope, para que cualquier lectura completa lo supere.
// Es finito a propósito: un flujo realmente infinito con pull síncrono bloquea el event loop y el test no termina.
const BYTES_FLUJO_GRANDE = 4 * LIMITE_CUERPO;

// Flujo que entrega primero los trozos indicados y despues `relleno` hasta BYTES_FLUJO_GRANDE.
// Al cancelarse invoca alCancelar.
function flujoGrande(trozos: Uint8Array[], relleno: Uint8Array, alCancelar: () => void): ReadableStream<Uint8Array> {
  const cola = [...trozos];
  let restante = BYTES_FLUJO_GRANDE;
  return new ReadableStream<Uint8Array>({
    pull(controlador) {
      const trozo = cola.shift();
      if (trozo !== undefined) {
        controlador.enqueue(trozo);
        return;
      }
      if (restante <= 0) {
        controlador.close();
        return;
      }
      restante -= relleno.byteLength;
      controlador.enqueue(relleno);
    },
    cancel() {
      alCancelar();
    },
  });
}

// Fetch simulado que responde en orden con las respuestas indicadas.
function fetchSecuencia(...respuestas: Response[]) {
  const fetchMock = vi.fn<typeof fetch>();
  for (const respuesta of respuestas) {
    fetchMock.mockResolvedValueOnce(respuesta);
  }
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("detectarAtsEnHtml sobre fixtures", () => {
  it.each([
    ["greenhouse-enlace.html", { ats: "greenhouse", slug: "acme" }],
    ["greenhouse-iframe-embed.html", { ats: "greenhouse", slug: "contoso" }],
    ["lever.html", { ats: "lever", slug: "initech" }],
    ["ashby-script.html", { ats: "ashby", slug: "globex" }],
    ["workable.html", { ats: "workable", slug: "umbrella" }],
    ["recruitee.html", { ats: "recruitee", slug: "hooli" }],
    ["personio.html", { ats: "personio", slug: "wayneco" }],
    ["workday.html", { ats: "workday", slug: "acme.wd5/Careers" }],
    ["sin-ats.html", null],
    ["multiples-ats.html", { ats: "lever", slug: "stark" }],
  ])("%s devuelve el resultado esperado", (fixture, esperado) => {
    expect(detectarAtsEnHtml(leerFixture(fixture))).toEqual(esperado);
  });
});

describe("detectarAtsEnHtml reglas por ATS", () => {
  it.each([
    ["greenhouse job-boards", "https://job-boards.greenhouse.io/acme", { ats: "greenhouse", slug: "acme" }],
    [
      "greenhouse embed con parametro for",
      "https://boards.greenhouse.io/embed/job_board?for=acme",
      { ats: "greenhouse", slug: "acme" },
    ],
    [
      "greenhouse boards-api",
      "https://boards-api.greenhouse.io/v1/boards/acme/jobs",
      { ats: "greenhouse", slug: "acme" },
    ],
    ["lever EU", "https://jobs.eu.lever.co/initech", { ats: "lever", slug: "initech" }],
    [
      "lever api de postings",
      "https://api.lever.co/v0/postings/initech?mode=json",
      { ats: "lever", slug: "initech" },
    ],
    [
      "ashby posting-api",
      "https://api.ashbyhq.com/posting-api/job-board/globex",
      { ats: "ashby", slug: "globex" },
    ],
    ["workable con ruta de oferta", "https://apply.workable.com/umbrella/j/ABC123/", { ats: "workable", slug: "umbrella" }],
    ["recruitee", "https://hooli.recruitee.com/", { ats: "recruitee", slug: "hooli" }],
    ["personio dominio .com", "https://wayneco.jobs.personio.com/", { ats: "personio", slug: "wayneco" }],
    ["workday sin locale", "https://acme.wd5.myworkdayjobs.com/Careers", { ats: "workday", slug: "acme.wd5/Careers" }],
    [
      "workday con locale es-ES",
      "https://acme.wd1.myworkdayjobs.com/es-ES/Externo",
      { ats: "workday", slug: "acme.wd1/Externo" },
    ],
  ])("reconoce %s", (_descripcion, url, esperado) => {
    expect(detectarAtsEnHtml(enlace(url))).toEqual(esperado);
  });

  it.each([
    ["greenhouse con slug reservado embed", "https://boards.greenhouse.io/embed"],
    ["workable en la web de marketing", "https://www.workable.com/umbrella"],
    ["recruitee con host www", "https://www.recruitee.com/"],
    ["recruitee con host api", "https://api.recruitee.com/v1/companies/hooli"],
    ["greenhouse en el blog", "https://greenhouse.io/blog/contratar-mejor"],
    ["linkedin", "https://www.linkedin.com/company/acme"],
  ])("no reconoce %s", (_descripcion, url) => {
    expect(detectarAtsEnHtml(enlace(url))).toBeNull();
  });

  it("ignora mayusculas en el host", () => {
    expect(detectarAtsEnHtml(enlace("https://BOARDS.Greenhouse.IO/acme"))).toEqual({
      ats: "greenhouse",
      slug: "acme",
    });
    expect(detectarAtsEnHtml(enlace("https://JOBS.LEVER.CO/contoso"))).toEqual({
      ats: "lever",
      slug: "contoso",
    });
  });

  it("busca en los atributos data-src y action", () => {
    expect(detectarAtsEnHtml('<img data-src="https://jobs.lever.co/contoso">')).toEqual({
      ats: "lever",
      slug: "contoso",
    });
    expect(detectarAtsEnHtml('<form action="https://apply.workable.com/umbrella/"></form>')).toEqual({
      ats: "workable",
      slug: "umbrella",
    });
  });

  it("no cuenta una URL que aparece como texto y no en un atributo", () => {
    const html = "<p>Escribe a https://boards.greenhouse.io/acme para postular.</p>";
    expect(detectarAtsEnHtml(html)).toBeNull();
  });

  it("devuelve null con HTML vacio", () => {
    expect(detectarAtsEnHtml("")).toBeNull();
  });
});

describe("detectarAts", () => {
  it("devuelve el resultado con una sola peticion bien formada", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => crearRespuesta(leerFixture("greenhouse-enlace.html")));

    const resultado = await detectarAts(URL_EMPRESA, { fetch: fetchMock });

    expect(resultado).toEqual({ ats: "greenhouse", slug: "acme" });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const primeraLlamada = fetchMock.mock.calls[0];
    expect(primeraLlamada).toBeDefined();
    const [entrada, init] = primeraLlamada as [RequestInfo | URL, RequestInit | undefined];
    expect(String(entrada)).toBe(URL_EMPRESA);

    const cabeceras = new Headers(init?.headers);
    expect(cabeceras.get("user-agent")).toContain("job-radar");
    expect(cabeceras.get("accept")).toContain("text/html");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(init?.redirect).toBe("manual");
  });

  it("usa globalThis.fetch cuando no se pasa opciones.fetch", async () => {
    const fetchGlobal = vi.fn<typeof fetch>(async () => crearRespuesta(enlace("https://jobs.lever.co/contoso")));
    vi.stubGlobal("fetch", fetchGlobal);

    const resultado = await detectarAts(URL_EMPRESA);

    expect(resultado).toEqual({ ats: "lever", slug: "contoso" });
    expect(fetchGlobal).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["404", 404],
    ["500", 500],
  ])("devuelve null si la respuesta HTTP es %s", async (_descripcion, status) => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      crearRespuesta(leerFixture("greenhouse-enlace.html"), { status }),
    );

    await expect(detectarAts(URL_EMPRESA, { fetch: fetchMock })).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("devuelve null si fetch lanza un error de red", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => {
      throw new TypeError("fetch failed");
    });

    await expect(detectarAts(URL_EMPRESA, { fetch: fetchMock })).resolves.toBeNull();
  });

  it("devuelve null si el tiempo de espera se agota", async () => {
    const fetchColgado = vi.fn<typeof fetch>(
      (_entrada, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("Tiempo de espera agotado", "AbortError")),
          );
        }),
    );

    const resultado = await detectarAts(URL_EMPRESA, { fetch: fetchColgado, timeoutMs: 50 });

    expect(resultado).toBeNull();
    expect(fetchColgado).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["esquema ftp", "ftp://boards.greenhouse.io/acme"],
    ["esquema file", "file:///etc/hosts"],
    ["cadena que no es URL", "no es una url"],
  ])("rechaza %s sin llamar a fetch", async (_descripcion, url) => {
    const fetchMock = vi.fn<typeof fetch>(async () => crearRespuesta(enlace("https://jobs.lever.co/contoso")));

    await expect(detectarAts(url, { fetch: fetchMock })).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("devuelve null si el cuerpo no contiene ningun ATS", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => crearRespuesta(leerFixture("sin-ats.html")));

    await expect(detectarAts(URL_EMPRESA, { fetch: fetchMock })).resolves.toBeNull();
  });

  it("devuelve null con cuerpo vacio", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => crearRespuesta(""));

    await expect(detectarAts(URL_EMPRESA, { fetch: fetchMock })).resolves.toBeNull();
  });
});

describe("detectarAts redirecciones", () => {
  it.each([301, 302, 303, 307, 308])(
    "sigue una redireccion %i con Location relativa resolviendola contra la URL actual",
    async (status) => {
      const fetchMock = fetchSecuencia(
        redireccion(status, "/empleo/v2"),
        crearRespuesta(enlace("https://jobs.lever.co/contoso")),
      );

      await expect(detectarAts(URL_EMPRESA, { fetch: fetchMock })).resolves.toEqual({
        ats: "lever",
        slug: "contoso",
      });
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(String(fetchMock.mock.calls[1]?.[0])).toBe("https://empresa-ejemplo.test/empleo/v2");
      expect(fetchMock.mock.calls.every(([, init]) => init?.redirect === "manual")).toBe(true);
    },
  );

  it("sigue hasta tres redirecciones", async () => {
    const fetchMock = fetchSecuencia(
      redireccion(301, "/paso-1"),
      redireccion(302, "/paso-2"),
      redireccion(307, "/paso-3"),
      crearRespuesta(enlace("https://jobs.lever.co/contoso")),
    );

    await expect(detectarAts(URL_EMPRESA, { fetch: fetchMock })).resolves.toEqual({
      ats: "lever",
      slug: "contoso",
    });
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("devuelve null en la cuarta redireccion sin seguirla", async () => {
    const fetchMock = fetchSecuencia(
      redireccion(301, "/paso-1"),
      redireccion(302, "/paso-2"),
      redireccion(307, "/paso-3"),
      redireccion(308, "/paso-4"),
      crearRespuesta(enlace("https://jobs.lever.co/contoso")),
    );

    await expect(detectarAts(URL_EMPRESA, { fetch: fetchMock })).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it.each([
    ["file", "file:///etc/hosts"],
    ["ftp", "ftp://boards.greenhouse.io/acme"],
    ["localhost con puerto", "http://localhost:8080/admin"],
    ["metadatos de nube", "http://169.254.169.254/latest/meta-data/"],
    ["red privada", "https://10.0.0.5/"],
    ["sufijo .internal", "https://servicio.internal/"],
  ])("no sigue una redireccion a %s y no llama a fetch para ese destino", async (_descripcion, location) => {
    const fetchMock = fetchSecuencia(redireccion(302, location), crearRespuesta(enlace("https://jobs.lever.co/contoso")));

    await expect(detectarAts(URL_EMPRESA, { fetch: fetchMock })).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("devuelve null si la redireccion no trae Location", async () => {
    const fetchMock = fetchSecuencia(redireccion(302), crearRespuesta(enlace("https://jobs.lever.co/contoso")));

    await expect(detectarAts(URL_EMPRESA, { fetch: fetchMock })).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("devuelve null si falla un salto intermedio", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(redireccion(302, "/paso-1"))
      .mockRejectedValueOnce(new TypeError("fetch failed"));

    await expect(detectarAts(URL_EMPRESA, { fetch: fetchMock })).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("detecta el ATS por la URL final tras redirecciones si el cuerpo no tiene ATS", async () => {
    const fetchMock = fetchSecuencia(
      redireccion(302, "https://jobs.lever.co/acme"),
      crearRespuesta(leerFixture("sin-ats.html")),
    );

    await expect(detectarAts(URL_EMPRESA, { fetch: fetchMock })).resolves.toEqual({
      ats: "lever",
      slug: "acme",
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("usa la URL del ultimo salto y no la de un salto intermedio", async () => {
    const fetchMock = fetchSecuencia(
      redireccion(301, "https://boards.greenhouse.io/acme"),
      redireccion(302, "https://jobs.lever.co/contoso"),
      crearRespuesta(leerFixture("sin-ats.html")),
    );

    await expect(detectarAts(URL_EMPRESA, { fetch: fetchMock })).resolves.toEqual({
      ats: "lever",
      slug: "contoso",
    });
  });

  it("prioriza el ATS del cuerpo frente a la URL final", async () => {
    const fetchMock = fetchSecuencia(
      redireccion(302, "https://boards.greenhouse.io/acme"),
      crearRespuesta(enlace("https://jobs.lever.co/contoso")),
    );

    await expect(detectarAts(URL_EMPRESA, { fetch: fetchMock })).resolves.toEqual({
      ats: "lever",
      slug: "contoso",
    });
  });
});

describe("detectarAts hosts permitidos y rechazados", () => {
  it.each([
    ["localhost", "http://localhost/empleo"],
    ["foo.localhost", "http://foo.localhost/empleo"],
    ["127.0.0.1", "http://127.0.0.1/"],
    ["127.1.2.3", "http://127.1.2.3/"],
    ["10.0.0.5", "http://10.0.0.5/"],
    ["172.16.0.1", "http://172.16.0.1/"],
    ["172.31.255.255", "http://172.31.255.255/"],
    ["192.168.1.10", "http://192.168.1.10/"],
    ["169.254.169.254", "http://169.254.169.254/latest/meta-data/"],
    ["0.0.0.0", "http://0.0.0.0/"],
    ["100.64.0.1", "http://100.64.0.1/"],
    ["[::1]", "http://[::1]/"],
    ["[::]", "http://[::]/"],
    ["[fc00::1]", "http://[fc00::1]/"],
    ["[fd12:3456::1]", "http://[fd12:3456::1]/"],
    ["[fe80::1]", "http://[fe80::1]/"],
    ["[::ffff:127.0.0.1]", "http://[::ffff:127.0.0.1]/"],
    ["[::ffff:10.0.0.1]", "http://[::ffff:10.0.0.1]/"],
    ["entero equivalente a 127.0.0.1", "http://2130706433/"],
    ["hexadecimal equivalente a 127.0.0.1", "http://0x7f000001/"],
    ["sufijo .local", "https://equipo.local/empleo"],
    ["sufijo .internal", "https://servicio.internal/empleo"],
  ])("rechaza el host %s sin llamar a fetch", async (_descripcion, url) => {
    const fetchMock = fetchSecuencia(crearRespuesta(enlace("https://jobs.lever.co/contoso")));

    await expect(detectarAts(url, { fetch: fetchMock })).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ["172.15.0.1", "http://172.15.0.1/"],
    ["172.32.0.1", "http://172.32.0.1/"],
    ["8.8.8.8", "https://8.8.8.8/"],
    ["empresa-ejemplo.test", "https://empresa-ejemplo.test/empleo"],
  ])("permite el host publico %s", async (_descripcion, url) => {
    const fetchMock = fetchSecuencia(crearRespuesta(leerFixture("sin-ats.html")));

    await expect(detectarAts(url, { fetch: fetchMock })).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("detectarAts cuerpo y cabeceras", () => {
  it.each([
    ["text/html", "text/html; charset=utf-8"],
    ["application/xhtml+xml", "application/xhtml+xml; charset=utf-8"],
  ])("lee el cuerpo con content-type %s", async (_descripcion, contentType) => {
    const fetchMock = fetchSecuencia(
      crearRespuesta(enlace("https://jobs.lever.co/contoso"), { cabeceras: { "content-type": contentType } }),
    );

    await expect(detectarAts(URL_EMPRESA, { fetch: fetchMock })).resolves.toEqual({
      ats: "lever",
      slug: "contoso",
    });
  });

  it.each([
    ["application/json", { "content-type": "application/json" }],
    ["application/pdf", { "content-type": "application/pdf" }],
    ["ausente", {}],
  ])("devuelve null sin leer el cuerpo si el content-type es %s", async (_descripcion, cabeceras) => {
    const cuerpoLeido = vi.fn();
    const fetchMock = fetchSecuencia(crearRespuestaEspia(cabeceras, cuerpoLeido));

    await expect(detectarAts(URL_EMPRESA, { fetch: fetchMock })).resolves.toBeNull();
    expect(cuerpoLeido).not.toHaveBeenCalled();
  });

  it("devuelve null sin leer el cuerpo si Content-Length supera 2 MB", async () => {
    const cuerpoLeido = vi.fn();
    const fetchMock = fetchSecuencia(
      crearRespuestaEspia(
        { "content-type": "text/html", "content-length": String(LIMITE_CUERPO + 1) },
        cuerpoLeido,
      ),
    );

    await expect(detectarAts(URL_EMPRESA, { fetch: fetchMock })).resolves.toBeNull();
    expect(cuerpoLeido).not.toHaveBeenCalled();
  });

  it("devuelve null si la respuesta no tiene cuerpo", async () => {
    const fetchMock = fetchSecuencia(crearRespuesta(null));

    await expect(detectarAts(URL_EMPRESA, { fetch: fetchMock })).resolves.toBeNull();
  });

  it("detecta un ATS situado dentro de los primeros 2 MB", async () => {
    const relleno = codificar("x".repeat(64 * 1024));
    const cancelar = vi.fn();
    const flujo = flujoGrande(
      [codificar(`${enlace("https://jobs.lever.co/contoso")}${"x".repeat(1000)}`)],
      relleno,
      cancelar,
    );
    const fetchMock = fetchSecuencia(crearRespuesta(flujo));

    await expect(detectarAts(URL_EMPRESA, { fetch: fetchMock })).resolves.toEqual({
      ats: "lever",
      slug: "contoso",
    });
  });

  it("corta la lectura en 2 MB y cancela el flujo si no hay ATS", async () => {
    const relleno = codificar("x".repeat(64 * 1024));
    const cancelar = vi.fn();
    const flujo = flujoGrande([], relleno, cancelar);
    const fetchMock = fetchSecuencia(crearRespuesta(flujo));

    await expect(detectarAts(URL_EMPRESA, { fetch: fetchMock })).resolves.toBeNull();
    expect(cancelar).toHaveBeenCalled();
  });

  it("no analiza lo que llega pasado el tope de 2 MB", async () => {
    const relleno = codificar("x".repeat(64 * 1024));
    const cancelar = vi.fn();
    const flujo = flujoGrande(
      [codificar("x".repeat(LIMITE_CUERPO)), codificar(enlace("https://jobs.lever.co/contoso"))],
      relleno,
      cancelar,
    );
    const fetchMock = fetchSecuencia(crearRespuesta(flujo));

    await expect(detectarAts(URL_EMPRESA, { fetch: fetchMock })).resolves.toBeNull();
    expect(cancelar).toHaveBeenCalled();
  });

  it("cuenta el tope en bytes y no en caracteres", async () => {
    // Cada "ñ" ocupa 2 bytes en UTF-8: 1.500.000 caracteres son 3 MB, por encima del tope.
    const relleno = codificar("x".repeat(64 * 1024));
    const cancelar = vi.fn();
    const flujo = flujoGrande(
      [codificar("ñ".repeat(1_500_000) + enlace("https://jobs.lever.co/contoso"))],
      relleno,
      cancelar,
    );
    const fetchMock = fetchSecuencia(crearRespuesta(flujo));

    await expect(detectarAts(URL_EMPRESA, { fetch: fetchMock })).resolves.toBeNull();
    expect(cancelar).toHaveBeenCalled();
  });
});
