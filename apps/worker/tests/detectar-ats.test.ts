import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { detectarAts, detectarAtsEnHtml } from "../src/discovery/detectar-ats";

// Todas las pruebas usan fixtures locales o fetch simulado. Ninguna toca la red.

const URL_EMPRESA = "https://empresa-ejemplo.test/empleo";

function leerFixture(nombre: string): string {
  const ruta = fileURLToPath(new URL(`./fixtures/detector/${nombre}`, import.meta.url));
  return readFileSync(ruta, "utf8");
}

function enlace(url: string): string {
  return `<main><a href="${url}">Ofertas</a></main>`;
}

// Respuesta mínima compatible con lo que usa el detector: ok, status, url y text().
function crearRespuesta(cuerpo: string, opciones: { status?: number; url?: string } = {}): Response {
  const status = opciones.status ?? 200;
  return {
    ok: status >= 200 && status < 300,
    status,
    url: opciones.url ?? "",
    text: async () => cuerpo,
  } as unknown as Response;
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
    ["503", 503],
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

  it("recurre a la URL final tras redirecciones si el cuerpo no tiene ATS", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      crearRespuesta(leerFixture("sin-ats.html"), { url: "https://boards.greenhouse.io/acme" }),
    );

    const resultado = await detectarAts(URL_EMPRESA, { fetch: fetchMock });

    expect(resultado).toEqual({ ats: "greenhouse", slug: "acme" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("ignora res.url vacia si el cuerpo no tiene ATS", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => crearRespuesta(leerFixture("sin-ats.html"), { url: "" }));

    await expect(detectarAts(URL_EMPRESA, { fetch: fetchMock })).resolves.toBeNull();
  });

  it("prioriza el ATS del cuerpo frente a res.url", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      crearRespuesta(enlace("https://jobs.lever.co/contoso"), { url: "https://boards.greenhouse.io/acme" }),
    );

    await expect(detectarAts(URL_EMPRESA, { fetch: fetchMock })).resolves.toEqual({
      ats: "lever",
      slug: "contoso",
    });
  });
});
