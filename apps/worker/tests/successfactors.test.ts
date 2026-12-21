import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import {
  fetchSuccessFactors,
  fetchSuccessFactorsConOmitidas,
} from "../src/connectors/successfactors.js";
import {
  BoardNoEncontradoError,
  RespuestaInvalidaError,
} from "../src/connectors/greenhouse.js";
import { RedError } from "../src/http.js";

const HOST = "jobs.acme.example";
const BASE = `https://${HOST}`;
const URL_SITEMAP = `${BASE}/sitemap.xml`;
const URL_ROBOTS = `${BASE}/robots.txt`;

// Ofertas del sitemap fixture. El id es el numero final de la URL de la oferta.
const OFERTAS = [
  { id: "1001", slug: "ingeniero-de-software-madrid", fichero: "detalle-1001.html" },
  { id: "1002", slug: "analista-de-datos-valencia", fichero: "detalle-1002.html" },
  { id: "1003", slug: "coordinador-de-operaciones-sevilla", fichero: "detalle-1003.html" },
  { id: "1004", slug: "jefe-de-proyecto-madrid", fichero: "detalle-1004.html" },
  { id: "1005", slug: "tecnico-de-calidad-bilbao", fichero: "detalle-1005.html" },
] as const;

// Orden esperado: lastmod descendente; 1005 no tiene lastmod y queda al final.
const ORDEN_RECIENTE = ["1004", "1002", "1001", "1003", "1005"];

interface Respuesta {
  status: number;
  cuerpo: string;
}

// Clave "sitemap" para el sitemap, "robots" para robots.txt (404 si falta); el id de la oferta para cada detalle.
type Mapa = Record<string, Respuesta>;

function leerFixture(nombre: string): string {
  return readFileSync(new URL(`./fixtures/successfactors/${nombre}`, import.meta.url), "utf8");
}

function mapaFixtures(sobrescribe: Mapa = {}): Mapa {
  const mapa: Mapa = { sitemap: { status: 200, cuerpo: leerFixture("sitemap.xml") } };
  for (const oferta of OFERTAS) {
    mapa[oferta.id] = { status: 200, cuerpo: leerFixture(oferta.fichero) };
  }
  return { ...mapa, ...sobrescribe };
}

/** Extrae el id numerico final de una URL de oferta /job/<slug>/<id>/. */
function idDeUrl(url: string): string | undefined {
  return /\/job\/[^/]+\/(\d+)\/?$/.exec(url)?.[1];
}

/** Fetch falso que responde segun el mapa y registra las peticiones. Las rutas no previstas devuelven 418 (no se reintenta). */
function fetchConMapa(mapa: Mapa) {
  return vi.fn<typeof fetch>(async (url) => {
    const texto = String(url);
    const respuesta: Respuesta =
      texto === URL_ROBOTS
        ? (mapa.robots ?? { status: 404, cuerpo: "no encontrado" })
        : texto === URL_SITEMAP
          ? (mapa.sitemap ?? { status: 418, cuerpo: "" })
          : (mapa[idDeUrl(texto) ?? ""] ?? { status: 418, cuerpo: "" });
    return new Response(respuesta.cuerpo, {
      status: respuesta.status,
      headers: {
        "content-type": respuesta.status === 200 ? "text/html; charset=utf-8" : "text/plain",
      },
    });
  });
}

function sleepEspia() {
  return vi.fn<(ms: number) => Promise<void>>(async () => {});
}

function urlsPedidas(fetchImpl: ReturnType<typeof fetchConMapa>): string[] {
  return fetchImpl.mock.calls.map(([url]) => String(url));
}

/** Sitemap minimo con una URL de oferta por id, sin lastmod. */
function sitemapGenerado(ids: string[]): string {
  const urls = ids
    .map((id) => `  <url><loc>${BASE}/job/oferta-${id}/${id}/</loc></url>`)
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset>\n${urls}\n</urlset>\n`;
}

describe("fetchSuccessFactors", () => {
  describe("validacion del slug", () => {
    it.each(["", "acme", "https://jobs.acme.example", "jobs.acme.example/job", "jobs acme.example", "http://jobs.acme.example/"])(
      "rechaza el slug %j sin hacer peticiones",
      async (slug) => {
        const fetchImpl = fetchConMapa(mapaFixtures());

        const error = await fetchSuccessFactors(slug, { fetchImpl, sleep: sleepEspia() }).catch(
          (e: unknown) => e,
        );

        expect(error).toBeInstanceOf(RespuestaInvalidaError);
        expect(fetchImpl).not.toHaveBeenCalled();
      },
    );
  });

  describe("slug con riesgo de SSRF", () => {
    it.each([
      "127.0.0.1",
      "169.254.169.254",
      "10.0.0.5",
      "metadata.google.internal",
      "x.local",
      "foo.localhost",
      "intranet.corp",
      "jobs.acme.123",
      "127.0.0.0x1",
      "0x7f.0x0.0x0.0x1",
      "10.0.0.01",
      "a.b.test",
      "a.b.invalid",
    ])("rechaza el slug %j sin hacer peticiones", async (slug) => {
      const fetchImpl = fetchConMapa(mapaFixtures());

      const error = await fetchSuccessFactors(slug, { fetchImpl, sleep: sleepEspia() }).catch(
        (e: unknown) => e,
      );

      expect(error).toBeInstanceOf(RespuestaInvalidaError);
      expect(fetchImpl).not.toHaveBeenCalled();
    });

    it("trunca el slug a 100 caracteres en el mensaje de error", async () => {
      const slug = `${"a".repeat(300)}.com/x`;

      const error = await fetchSuccessFactors(slug, { fetchImpl: fetchConMapa({}) }).catch(
        (e: unknown) => e,
      );

      expect(error).toBeInstanceOf(RespuestaInvalidaError);
      expect((error as Error).message).not.toContain("a".repeat(101));
    });
  });

  describe("sitemap", () => {
    it("conserva solo las URL /job/ del mismo host, sin duplicados, ordenadas por lastmod descendente", async () => {
      const fetchImpl = fetchConMapa(mapaFixtures());

      const ofertas = await fetchSuccessFactors(HOST, { fetchImpl, sleep: sleepEspia() });

      expect(ofertas.map((o) => o.idExterno)).toEqual(ORDEN_RECIENTE);
    });

    it("recorta a maxOfertas quedandose con las mas recientes", async () => {
      const fetchImpl = fetchConMapa(mapaFixtures());

      const ofertas = await fetchSuccessFactors(HOST, {
        fetchImpl,
        sleep: sleepEspia(),
        maxOfertas: 2,
      });

      expect(ofertas.map((o) => o.idExterno)).toEqual(["1004", "1002"]);
    });

    it("un sitemap vacio devuelve lista vacia sin pedir detalles", async () => {
      const fetchImpl = fetchConMapa(
        mapaFixtures({
          sitemap: {
            status: 200,
            cuerpo: '<?xml version="1.0"?><urlset></urlset>',
          },
        }),
      );

      const ofertas = await fetchSuccessFactors(HOST, { fetchImpl, sleep: sleepEspia() });

      expect(ofertas).toEqual([]);
      // robots.txt y sitemap.
      expect(fetchImpl).toHaveBeenCalledTimes(2);
    });

    it("sitemap 404 lanza BoardNoEncontradoError", async () => {
      const fetchImpl = fetchConMapa(
        mapaFixtures({ sitemap: { status: 404, cuerpo: "no encontrado" } }),
      );

      const error = await fetchSuccessFactors(HOST, { fetchImpl, sleep: sleepEspia() }).catch(
        (e: unknown) => e,
      );

      expect(error).toBeInstanceOf(BoardNoEncontradoError);
    });
  });

  describe("peticiones permitidas", () => {
    it("solo pide el sitemap y las URL /job/ de cada oferta, una vez por oferta", async () => {
      const fetchImpl = fetchConMapa(mapaFixtures());

      await fetchSuccessFactors(HOST, { fetchImpl, sleep: sleepEspia() });

      const urls = urlsPedidas(fetchImpl);
      expect(urls[0]).toBe(URL_ROBOTS);
      expect(urls[1]).toBe(URL_SITEMAP);
      const detalles = urls.slice(2);
      for (const url of detalles) {
        expect(url).toMatch(new RegExp(`^${BASE}/job/[a-z0-9-]+/\\d+/?$`));
        expect(url).not.toMatch(/\/services\/|\/talentcommunity\/|\/applybutton\/|\/search\//);
      }
      expect(detalles.map((url) => idDeUrl(url))).toEqual(ORDEN_RECIENTE);
      expect(new Set(detalles.map((url) => idDeUrl(url))).size).toBe(detalles.length);
    });
  });

  describe("pausa entre peticiones", () => {
    it("llama a sleep con pausaMs entre peticiones y nunca antes de la primera", async () => {
      const fetchImpl = fetchConMapa(mapaFixtures());
      const sleep = sleepEspia();

      await fetchSuccessFactors(HOST, { fetchImpl, sleep, pausaMs: 250 });

      // robots.txt es la primera peticion; sitemap mas cinco detalles: seis pausas.
      expect(sleep).toHaveBeenCalledTimes(ORDEN_RECIENTE.length + 1);
      for (const [ms] of sleep.mock.calls) {
        expect(ms).toBe(250);
      }
      expect(fetchImpl.mock.invocationCallOrder[0]).toBeLessThan(
        sleep.mock.invocationCallOrder[0] ?? Infinity,
      );
    });

    it("usa 1000 ms por defecto", async () => {
      const fetchImpl = fetchConMapa(mapaFixtures());
      const sleep = sleepEspia();

      await fetchSuccessFactors(HOST, { fetchImpl, sleep, maxOfertas: 1 });

      expect(sleep).toHaveBeenCalledWith(1000);
    });
  });

  describe("normalizacion", () => {
    it("mapea todos los campos de un detalle completo", async () => {
      const fetchImpl = fetchConMapa(mapaFixtures());

      const [oferta] = await fetchSuccessFactors(HOST, {
        fetchImpl,
        sleep: sleepEspia(),
        maxOfertas: 1,
      });

      expect(oferta).toMatchObject({
        ats: "successfactors",
        slug: HOST,
        idExterno: "1004",
        titulo: "Jefe de proyecto & operaciones",
        ubicacion: "Madrid, Comunidad de Madrid, España",
        url: `${BASE}/job/jefe-de-proyecto-madrid/1004/`,
        fechaPublicacion: new Date("2026-12-03T02:00:00Z"),
      });
      expect(oferta?.texto).toContain("Dirigir proyectos de integracion & migracion.");
      expect(oferta?.texto).toContain("Experiencia minima de 5 anos");
      expect(oferta?.texto).not.toContain("<");
      expect(oferta?.sueldo).toBeUndefined();
    });

    it("convierte datePosted en formato Java a Date en UTC", async () => {
      const fetchImpl = fetchConMapa(mapaFixtures());

      const ofertas = await fetchSuccessFactors(HOST, { fetchImpl, sleep: sleepEspia() });

      const ingeniero = ofertas.find((o) => o.idExterno === "1001");
      expect(ingeniero?.fechaPublicacion).toEqual(new Date("2026-12-01T10:30:00Z"));
    });

    it("omite partes vacias de la ubicacion y acepta ES como pais de Espana", async () => {
      const fetchImpl = fetchConMapa(mapaFixtures());

      const ofertas = await fetchSuccessFactors(HOST, { fetchImpl, sleep: sleepEspia() });

      const ingeniero = ofertas.find((o) => o.idExterno === "1001");
      expect(ingeniero?.ubicacion).toBe("Madrid, ES");
    });

    it("detalle sin fecha deja fechaPublicacion indefinida y conserva la oferta", async () => {
      const fetchImpl = fetchConMapa(
        mapaFixtures({ "1001": { status: 200, cuerpo: leerFixture("detalle-sin-fecha.html") } }),
      );

      const ofertas = await fetchSuccessFactorsConOmitidas(HOST, {
        fetchImpl,
        sleep: sleepEspia(),
      });

      const ingeniero = ofertas.ofertas.find((o) => o.idExterno === "1001");
      expect(ingeniero).toBeDefined();
      expect(ingeniero?.fechaPublicacion).toBeUndefined();
      expect(ofertas.omitidas).toBe(0);
    });
  });

  describe("descartes que no cuentan como omitidas", () => {
    it("descarta la oferta cubierta sin contarla como omitida", async () => {
      const fetchImpl = fetchConMapa(
        mapaFixtures({ "1002": { status: 200, cuerpo: leerFixture("detalle-cubierta.html") } }),
      );

      const resultado = await fetchSuccessFactorsConOmitidas(HOST, {
        fetchImpl,
        sleep: sleepEspia(),
      });

      expect(resultado.ofertas.map((o) => o.idExterno)).not.toContain("1002");
      expect(resultado.ofertas).toHaveLength(ORDEN_RECIENTE.length - 1);
      expect(resultado.omitidas).toBe(0);
    });

    it("descarta la oferta de otro pais sin contarla como omitida", async () => {
      const fetchImpl = fetchConMapa(
        mapaFixtures({ "1003": { status: 200, cuerpo: leerFixture("detalle-extranjero.html") } }),
      );

      const resultado = await fetchSuccessFactorsConOmitidas(HOST, {
        fetchImpl,
        sleep: sleepEspia(),
      });

      expect(resultado.ofertas.map((o) => o.idExterno)).not.toContain("1003");
      expect(resultado.omitidas).toBe(0);
    });
  });

  describe("fallos de detalle", () => {
    it("un 404 de detalle se salta sin contarlo como omitida", async () => {
      const fetchImpl = fetchConMapa(
        mapaFixtures({ "1003": { status: 404, cuerpo: "no encontrado" } }),
      );

      const resultado = await fetchSuccessFactorsConOmitidas(HOST, {
        fetchImpl,
        sleep: sleepEspia(),
      });

      expect(resultado.ofertas.map((o) => o.idExterno)).not.toContain("1003");
      expect(resultado.ofertas).toHaveLength(ORDEN_RECIENTE.length - 1);
      expect(resultado.omitidas).toBe(0);
    });

    it("un 503 persistente de un detalle lo cuenta como omitido y el resto sale", async () => {
      const fetchImpl = fetchConMapa(
        mapaFixtures({ "1002": { status: 503, cuerpo: "" } }),
      );

      const resultado = await fetchSuccessFactorsConOmitidas(HOST, {
        fetchImpl,
        sleep: sleepEspia(),
      });

      expect(resultado.ofertas.map((o) => o.idExterno)).toEqual(
        ORDEN_RECIENTE.filter((id) => id !== "1002"),
      );
      expect(resultado.omitidas).toBe(1);
    });

    it("HTML sin microdatos cuenta como omitido", async () => {
      const fetchImpl = fetchConMapa(
        mapaFixtures({ "1005": { status: 200, cuerpo: leerFixture("detalle-sin-microdatos.html") } }),
      );

      const resultado = await fetchSuccessFactorsConOmitidas(HOST, {
        fetchImpl,
        sleep: sleepEspia(),
      });

      expect(resultado.ofertas.map((o) => o.idExterno)).not.toContain("1005");
      expect(resultado.ofertas).toHaveLength(ORDEN_RECIENTE.length - 1);
      expect(resultado.omitidas).toBe(1);
    });

    it("superar el tope de omitidas relanza el ultimo error sin incluir el cuerpo de la respuesta", async () => {
      const ids = ["2001", "2002", "2003", "2004", "2005", "2006", "2007", "2008", "2009", "2010"];
      const mapa: Mapa = {
        sitemap: { status: 200, cuerpo: sitemapGenerado(ids) },
      };
      for (const id of ids) {
        mapa[id] = { status: 503, cuerpo: "SECRETO-CUERPO-503" };
      }
      const fetchImpl = fetchConMapa(mapa);

      const error = await fetchSuccessFactors(HOST, { fetchImpl, sleep: sleepEspia() }).catch(
        (e: unknown) => e,
      );

      expect(error).toBeInstanceOf(RedError);
      expect((error as Error).message).not.toContain("SECRETO-CUERPO-503");
    });
  });

  describe("robots.txt", () => {
    const robots = (cuerpo: string): Mapa => ({ robots: { status: 200, cuerpo } });

    it("sin robots.txt (404) permite todo", async () => {
      const fetchImpl = fetchConMapa(mapaFixtures());

      const ofertas = await fetchSuccessFactors(HOST, { fetchImpl, sleep: sleepEspia() });

      expect(ofertas).toHaveLength(ORDEN_RECIENTE.length);
    });

    it("410 en robots.txt tambien permite todo", async () => {
      const fetchImpl = fetchConMapa(mapaFixtures({ robots: { status: 410, cuerpo: "" } }));

      const ofertas = await fetchSuccessFactors(HOST, { fetchImpl, sleep: sleepEspia() });

      expect(ofertas).toHaveLength(ORDEN_RECIENTE.length);
    });

    it("si veta /job/ salta las ofertas y nunca las pide", async () => {
      const fetchImpl = fetchConMapa(
        mapaFixtures(robots("User-agent: *\nDisallow: /job/\n")),
      );

      const resultado = await fetchSuccessFactorsConOmitidas(HOST, {
        fetchImpl,
        sleep: sleepEspia(),
      });

      expect(resultado.ofertas).toEqual([]);
      expect(resultado.omitidas).toBe(0);
      expect(urlsPedidas(fetchImpl)).toEqual([URL_ROBOTS, URL_SITEMAP]);
    });

    it("si veta /sitemap.xml lanza RespuestaInvalidaError sin pedir el sitemap", async () => {
      const fetchImpl = fetchConMapa(
        mapaFixtures(robots("User-agent: *\nDisallow: /sitemap.xml\n")),
      );

      const error = await fetchSuccessFactors(HOST, { fetchImpl, sleep: sleepEspia() }).catch(
        (e: unknown) => e,
      );

      expect(error).toBeInstanceOf(RespuestaInvalidaError);
      expect((error as Error).message).toContain("robots.txt veta el sitemap");
      expect(urlsPedidas(fetchImpl)).toEqual([URL_ROBOTS]);
    });

    it("un 500 persistente en robots.txt relanza el error", async () => {
      const fetchImpl = fetchConMapa(mapaFixtures({ robots: { status: 500, cuerpo: "" } }));

      const error = await fetchSuccessFactors(HOST, { fetchImpl, sleep: sleepEspia() }).catch(
        (e: unknown) => e,
      );

      expect(error).toBeInstanceOf(Error);
      expect(error).not.toBeInstanceOf(RespuestaInvalidaError);
      expect(urlsPedidas(fetchImpl).every((url) => url === URL_ROBOTS)).toBe(true);
    });

    it("el Allow mas largo gana al Disallow", async () => {
      const fetchImpl = fetchConMapa(
        mapaFixtures(
          robots(
            "User-agent: *\nDisallow: /job/\nAllow: /job/jefe-de-proyecto-madrid/\n",
          ),
        ),
      );

      const ofertas = await fetchSuccessFactors(HOST, { fetchImpl, sleep: sleepEspia() });

      expect(ofertas.map((o) => o.idExterno)).toEqual(["1004"]);
    });

    it("en empate gana Allow", async () => {
      const fetchImpl = fetchConMapa(
        mapaFixtures(robots("User-agent: *\nDisallow: /job/\nAllow: /job/\n")),
      );

      const ofertas = await fetchSuccessFactors(HOST, { fetchImpl, sleep: sleepEspia() });

      expect(ofertas).toHaveLength(ORDEN_RECIENTE.length);
    });

    it("el grupo job-radar tiene prioridad sobre *", async () => {
      const fetchImpl = fetchConMapa(
        mapaFixtures(
          robots("User-agent: *\nDisallow: /\n\nUser-agent: Job-Radar\nDisallow: /job/analista\n"),
        ),
      );

      const ofertas = await fetchSuccessFactors(HOST, { fetchImpl, sleep: sleepEspia() });

      expect(ofertas.map((o) => o.idExterno)).not.toContain("1002");
      expect(ofertas).toHaveLength(ORDEN_RECIENTE.length - 1);
    });

    it("Disallow vacio no veta nada", async () => {
      const fetchImpl = fetchConMapa(mapaFixtures(robots("User-agent: *\nDisallow:\n")));

      const ofertas = await fetchSuccessFactors(HOST, { fetchImpl, sleep: sleepEspia() });

      expect(ofertas).toHaveLength(ORDEN_RECIENTE.length);
    });

    it("un comodin veta solo lo que casa: /job/*/1004/ veta esa oferta y no las demas", async () => {
      const fetchImpl = fetchConMapa(
        mapaFixtures(robots("User-agent: *\nDisallow: /job/*/1004/\n")),
      );

      const ofertas = await fetchSuccessFactors(HOST, { fetchImpl, sleep: sleepEspia() });

      expect(ofertas.map((o) => o.idExterno)).not.toContain("1004");
      expect(ofertas).toHaveLength(ORDEN_RECIENTE.length - 1);
    });

    it("un comodin con ancla $ que no casa no veta nada (/*.pdf$)", async () => {
      const fetchImpl = fetchConMapa(mapaFixtures(robots("User-agent: *\nDisallow: /*.pdf$\n")));

      const ofertas = await fetchSuccessFactors(HOST, { fetchImpl, sleep: sleepEspia() });

      expect(ofertas).toHaveLength(ORDEN_RECIENTE.length);
    });

    it("el ancla $ sin comodin veta solo la ruta exacta", async () => {
      const fetchImpl = fetchConMapa(mapaFixtures(robots("User-agent: *\nDisallow: /job/$\n")));

      const ofertas = await fetchSuccessFactors(HOST, { fetchImpl, sleep: sleepEspia() });

      expect(ofertas).toHaveLength(ORDEN_RECIENTE.length);
    });
  });

  describe("rutas excluidas", () => {
    it("descarta /Services/ sin distinguir mayusculas y sin pedirla", async () => {
      const sitemap = `<urlset>
<url><loc>${BASE}/Services/job/x/3001/</loc></url>
<url><loc>${BASE}/TalentCommunity/job/y/3002/</loc></url>
<url><loc>${BASE}/job/oferta-1004/1004/</loc></url>
</urlset>`;
      const fetchImpl = fetchConMapa(mapaFixtures({ sitemap: { status: 200, cuerpo: sitemap } }));

      await fetchSuccessFactors(HOST, { fetchImpl, sleep: sleepEspia() });

      expect(urlsPedidas(fetchImpl)).toEqual([
        URL_ROBOTS,
        URL_SITEMAP,
        `${BASE}/job/oferta-1004/1004/`,
      ]);
    });
  });

  describe("entrada adversarial", () => {
    const REPETICIONES = 200000;

    async function medir(cuerpo: string, tipo: "sitemap" | "detalle"): Promise<number> {
      const mapa =
        tipo === "sitemap"
          ? mapaFixtures({ sitemap: { status: 200, cuerpo } })
          : mapaFixtures({ "1004": { status: 200, cuerpo } });
      const fetchImpl = fetchConMapa(mapa);
      const inicio = performance.now();
      await fetchSuccessFactorsConOmitidas(HOST, { fetchImpl, sleep: sleepEspia(), maxOfertas: 5 });
      return performance.now() - inicio;
    }

    it("sitemap con <url> sin cierre termina rapido", async () => {
      expect(await medir("<url>".repeat(REPETICIONES), "sitemap")).toBeLessThan(2000);
    });

    it("sitemap con miles de bloques se acota a 5000", async () => {
      const bloques = Array.from(
        { length: 20000 },
        (_, i) => `<url><loc>${BASE}/job/o-${i}/${i + 10}/</loc></url>`,
      ).join("");
      const fetchImpl = fetchConMapa(
        mapaFixtures({ sitemap: { status: 200, cuerpo: bloques } }),
      );
      const inicio = performance.now();
      await fetchSuccessFactors(HOST, { fetchImpl, sleep: sleepEspia(), maxOfertas: 5000 }).catch(
        () => undefined,
      );

      expect(performance.now() - inicio).toBeLessThan(5000);
      // robots.txt, sitemap y como mucho 5000 detalles.
      expect(fetchImpl.mock.calls.length).toBeLessThanOrEqual(5002);
    });

    it("detalle con <meta sin > termina rapido", async () => {
      expect(await medir("<meta ".repeat(REPETICIONES), "detalle")).toBeLessThan(2000);
    });

    it("detalle con <script sin cierre termina rapido", async () => {
      expect(await medir("<script".repeat(REPETICIONES), "detalle")).toBeLessThan(2000);
    });

    it("detalle con <script> sin cierre y muchos &lt; termina rapido", async () => {
      const cuerpo = `<div itemprop="title">${"&lt;a ".repeat(REPETICIONES)}`;
      expect(await medir(cuerpo, "detalle")).toBeLessThan(2000);
    });

    it("detalle con itemprop anidado sin cierre termina rapido", async () => {
      const cuerpo = `<span itemprop="title">${"<span ".repeat(REPETICIONES)}`;
      expect(await medir(cuerpo, "detalle")).toBeLessThan(2000);
    });
  });
});
