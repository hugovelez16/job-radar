import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import { fetchTeamtailor } from "../src/connectors/teamtailor.js";
import {
  BoardNoEncontradoError,
  RespuestaInvalidaError,
} from "../src/connectors/greenhouse.js";
import {
  CuerpoDemasiadoGrandeError,
  HttpError,
  RedError,
  USER_AGENT_POR_DEFECTO,
} from "../src/http.js";

const SLUG = "careers.acme.example";
const BASE = `https://${SLUG}`;
const URL_ROBOTS = `${BASE}/robots.txt`;
const URL_FEED = `${BASE}/jobs.rss`;

const GUID_A = "7db8d7c4-bb9d-4e35-9cfe-5b91cf13afc7";
const GUID_B = "3f1a2b4c-0d9e-4a7b-8c6d-2e5f1a9b8c7d";
const GUID_C = "9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6e";
const GUID_D = "0c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f";

const UN_MIB = 1024 * 1024;

interface Respuesta {
  status: number;
  cuerpo: string;
}

// Un Error en el mapa simula un fallo de red (la promesa de fetch se rechaza).
type Resultado = Respuesta | Error;

interface Mapa {
  robots?: Resultado;
  feed?: Resultado;
}

type Opciones = NonNullable<Parameters<typeof fetchTeamtailor>[1]>;

function leerFixture(nombre: string): string {
  return readFileSync(new URL(`./fixtures/teamtailor/${nombre}`, import.meta.url), "utf8");
}

function robots(cuerpo: string): Respuesta {
  return { status: 200, cuerpo };
}

function mapaFixtures(sobrescribe: Mapa = {}): Mapa {
  return { feed: { status: 200, cuerpo: leerFixture("feed.xml") }, ...sobrescribe };
}

/** Fetch falso que responde segun el mapa y registra las peticiones. Las rutas no previstas devuelven 418 (no se reintenta). */
function fetchConRutas(mapa: Mapa) {
  return vi.fn<typeof fetch>(async (url) => {
    const texto = String(url);
    const resultado: Resultado =
      texto === URL_ROBOTS
        ? (mapa.robots ?? { status: 404, cuerpo: "no encontrado" })
        : texto === URL_FEED
          ? (mapa.feed ?? { status: 418, cuerpo: "" })
          : { status: 418, cuerpo: "" };
    if (resultado instanceof Error) {
      throw resultado;
    }
    return new Response(resultado.cuerpo, {
      status: resultado.status,
      headers: {
        "content-type": resultado.status === 200 ? "application/rss+xml; charset=utf-8" : "text/plain",
      },
    });
  });
}

function sleepEspia() {
  return vi.fn<(ms: number) => Promise<void>>(async () => {});
}

function errorTimeout(): Error {
  return Object.assign(new Error("La operacion ha caducado"), { name: "TimeoutError" });
}

/** Ejecuta el conector con fetch falso, sleep espia y sin reintentos salvo que se indique. */
function ejecutar(mapa: Mapa = mapaFixtures(), opciones: Partial<Opciones> = {}) {
  const fetchImpl = fetchConRutas(mapa);
  const sleep = sleepEspia();
  const promesa = fetchTeamtailor(SLUG, { fetchImpl, sleep, maxReintentos: 0, ...opciones });
  return { fetchImpl, sleep, promesa };
}

async function capturarError(promesa: Promise<unknown>): Promise<unknown> {
  return promesa.then(
    () => undefined,
    (error: unknown) => error,
  );
}

function urlsPedidas(fetchImpl: ReturnType<typeof fetchConRutas>): string[] {
  return fetchImpl.mock.calls.map(([url]) => String(url));
}

function porGuid<T extends { idExterno: string }>(ofertas: T[], guid: string): T {
  const encontrada = ofertas.find((o) => o.idExterno === guid);
  if (!encontrada) {
    throw new Error(`No hay oferta con idExterno ${guid}`);
  }
  return encontrada;
}

interface ItemOpciones {
  titulo?: string | null;
  guid?: string | null;
  link?: string | null;
  descripcion?: string | null;
  pubDate?: string | null;
  remoteStatus?: string | null;
  ubicaciones?: string;
  departamento?: string | null;
}

/** Construye un <item> del feed. null omite el elemento; los textos se pasan ya escapados. */
function item(op: ItemOpciones = {}): string {
  const partes = [
    op.titulo === null ? "" : `<title>${op.titulo ?? "Oferta de prueba"}</title>`,
    op.descripcion ? `<description>${op.descripcion}</description>` : "",
    op.pubDate ? `<pubDate>${op.pubDate}</pubDate>` : "",
    op.link === null ? "" : `<link>${op.link ?? `${BASE}/jobs/1`}</link>`,
    op.remoteStatus ? `<remoteStatus>${op.remoteStatus}</remoteStatus>` : "",
    op.guid === null ? "" : `<guid>${op.guid ?? "guid-prueba"}</guid>`,
    op.ubicaciones ?? "",
    op.departamento ? `<tt:department>${op.departamento}</tt:department>` : "",
  ];
  return `<item>\n${partes.filter(Boolean).join("\n")}\n</item>`;
}

function ubicacion(ciudad: string | null, pais: string | null): string {
  const city = ciudad === null ? "" : `<tt:city>${ciudad}</tt:city>`;
  const country = pais === null ? "" : `<tt:country>${pais}</tt:country>`;
  return `<tt:locations><tt:location>${city}${country}</tt:location></tt:locations>`;
}

function feedGenerado(...items: string[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:tt="https://teamtailor.com/locations">\n<channel>\n<title>Acme</title>\n${items.join("\n")}\n</channel>\n</rss>\n`;
}

describe("fetchTeamtailor", () => {
  describe("validacion del slug", () => {
    it.each([
      "",
      "   ",
      "acme",
      "https://careers.acme.example",
      "http://careers.acme.example/",
      "careers.acme.example/jobs",
      "careers acme.example",
      "127.0.0.1",
      "10.0.0.5",
      "169.254.169.254",
      "intranet.local",
      "metadata.internal",
    ])("rechaza el slug %j sin hacer peticiones", async (slug) => {
      const fetchImpl = fetchConRutas(mapaFixtures());

      const error = await capturarError(
        fetchTeamtailor(slug, { fetchImpl, sleep: sleepEspia() }),
      );

      expect(error).toBeInstanceOf(RespuestaInvalidaError);
      expect(fetchImpl).not.toHaveBeenCalled();
    });
  });

  describe("peticiones", () => {
    it("pide robots.txt y despues jobs.rss, y solo esas dos URL, con el User-Agent del worker", async () => {
      const { fetchImpl, promesa } = ejecutar();

      await promesa;

      expect(urlsPedidas(fetchImpl)).toEqual([URL_ROBOTS, URL_FEED]);
      for (const [, init] of fetchImpl.mock.calls) {
        expect(new Headers(init?.headers).get("user-agent")).toBe(USER_AGENT_POR_DEFECTO);
      }
    });

    it("espera pausaMs por defecto de 1000 ms entre robots.txt y el feed", async () => {
      const { fetchImpl, sleep, promesa } = ejecutar();

      await promesa;

      expect(sleep).toHaveBeenCalledTimes(1);
      expect(sleep).toHaveBeenCalledWith(1000);
      expect(sleep.mock.invocationCallOrder[0]).toBeGreaterThan(fetchImpl.mock.invocationCallOrder[0]!);
      expect(sleep.mock.invocationCallOrder[0]).toBeLessThan(fetchImpl.mock.invocationCallOrder[1]!);
    });

    it("usa el pausaMs indicado en la opcion", async () => {
      const { sleep, promesa } = ejecutar(mapaFixtures(), { pausaMs: 250 });

      await promesa;

      expect(sleep).toHaveBeenCalledWith(250);
    });
  });

  describe("robots.txt", () => {
    it("un robots.txt 404 significa todo permitido y se pide el feed", async () => {
      const { fetchImpl, promesa } = ejecutar(mapaFixtures({ robots: { status: 404, cuerpo: "" } }));

      const ofertas = await promesa;

      expect(ofertas).toHaveLength(4);
      expect(urlsPedidas(fetchImpl)).toEqual([URL_ROBOTS, URL_FEED]);
    });

    it("un robots.txt 410 significa todo permitido y se pide el feed", async () => {
      const { fetchImpl, promesa } = ejecutar(mapaFixtures({ robots: { status: 410, cuerpo: "" } }));

      const ofertas = await promesa;

      expect(ofertas).toHaveLength(4);
      expect(urlsPedidas(fetchImpl)).toEqual([URL_ROBOTS, URL_FEED]);
    });

    it("un robots.txt 418 relanza HttpError y no asume permitido", async () => {
      const { fetchImpl, promesa } = ejecutar(mapaFixtures({ robots: { status: 418, cuerpo: "" } }));

      const error = await capturarError(promesa);

      expect(error).toBeInstanceOf(HttpError);
      expect(urlsPedidas(fetchImpl)).toEqual([URL_ROBOTS]);
    });

    it("un robots.txt 503 relanza HttpError y no pide el feed", async () => {
      const { fetchImpl, promesa } = ejecutar(mapaFixtures({ robots: { status: 503, cuerpo: "" } }));

      const error = await capturarError(promesa);

      expect(error).toBeInstanceOf(HttpError);
      expect(urlsPedidas(fetchImpl)).toEqual([URL_ROBOTS]);
    });

    it("un robots.txt con timeout relanza RedError y no pide el feed", async () => {
      const { fetchImpl, promesa } = ejecutar(mapaFixtures({ robots: errorTimeout() }));

      const error = await capturarError(promesa);

      expect(error).toBeInstanceOf(RedError);
      expect(urlsPedidas(fetchImpl)).toEqual([URL_ROBOTS]);
    });

    it("Disallow /jobs.rss para el agente * veta el feed sin pedirlo", async () => {
      const { fetchImpl, promesa } = ejecutar(
        mapaFixtures({ robots: robots("User-agent: *\nDisallow: /jobs.rss\n") }),
      );

      const error = await capturarError(promesa);

      expect(error).toBeInstanceOf(RespuestaInvalidaError);
      expect(urlsPedidas(fetchImpl)).toEqual([URL_ROBOTS]);
    });

    it("Disallow / para el agente job-radar veta el feed sin pedirlo", async () => {
      const { fetchImpl, promesa } = ejecutar(
        mapaFixtures({ robots: robots("User-agent: job-radar\nDisallow: /\n") }),
      );

      const error = await capturarError(promesa);

      expect(error).toBeInstanceOf(RespuestaInvalidaError);
      expect(urlsPedidas(fetchImpl)).toEqual([URL_ROBOTS]);
    });

    it("Disallow /jobs (prefijo) tambien veta /jobs.rss", async () => {
      const { fetchImpl, promesa } = ejecutar(
        mapaFixtures({ robots: robots("User-agent: *\nDisallow: /jobs\n") }),
      );

      const error = await capturarError(promesa);

      expect(error).toBeInstanceOf(RespuestaInvalidaError);
      expect(urlsPedidas(fetchImpl)).toEqual([URL_ROBOTS]);
    });

    it("un Disallow dirigido solo a otro agente no veta el feed", async () => {
      const { fetchImpl, promesa } = ejecutar(
        mapaFixtures({ robots: robots("User-agent: otro-bot\nDisallow: /\n") }),
      );

      const ofertas = await promesa;

      expect(ofertas).toHaveLength(4);
      expect(urlsPedidas(fetchImpl)).toEqual([URL_ROBOTS, URL_FEED]);
    });
  });

  describe("feed", () => {
    it("un feed 404 devuelve BoardNoEncontradoError", async () => {
      const { promesa } = ejecutar(mapaFixtures({ feed: { status: 404, cuerpo: "" } }));

      const error = await capturarError(promesa);

      expect(error).toBeInstanceOf(BoardNoEncontradoError);
    });

    it("un feed 403 relanza HttpError y no es BoardNoEncontradoError", async () => {
      const { promesa } = ejecutar(mapaFixtures({ feed: { status: 403, cuerpo: "" } }));

      const error = await capturarError(promesa);

      expect(error).toBeInstanceOf(HttpError);
      expect(error).not.toBeInstanceOf(BoardNoEncontradoError);
    });

    it("un feed 500 relanza HttpError", async () => {
      const { promesa } = ejecutar(mapaFixtures({ feed: { status: 500, cuerpo: "" } }));

      const error = await capturarError(promesa);

      expect(error).toBeInstanceOf(HttpError);
    });

    it("un feed con timeout relanza RedError", async () => {
      const { promesa } = ejecutar(mapaFixtures({ feed: errorTimeout() }));

      const error = await capturarError(promesa);

      expect(error).toBeInstanceOf(RedError);
    });

    it("un cuerpo de mas de 1 MiB devuelve CuerpoDemasiadoGrandeError", async () => {
      const { promesa } = ejecutar(
        mapaFixtures({ feed: { status: 200, cuerpo: "x".repeat(UN_MIB + 1) } }),
      );

      const error = await capturarError(promesa);

      expect(error).toBeInstanceOf(CuerpoDemasiadoGrandeError);
    });

    it("un maxBytes menor que el feed devuelve CuerpoDemasiadoGrandeError", async () => {
      const { promesa } = ejecutar(mapaFixtures(), { maxBytes: 100 });

      const error = await capturarError(promesa);

      expect(error).toBeInstanceOf(CuerpoDemasiadoGrandeError);
    });

    it("un maxBytes mayor de 1 MiB no eleva el tope de 1 MiB", async () => {
      const { promesa } = ejecutar(
        mapaFixtures({ feed: { status: 200, cuerpo: "x".repeat(UN_MIB + 1) } }),
        { maxBytes: 10 * UN_MIB },
      );

      const error = await capturarError(promesa);

      expect(error).toBeInstanceOf(CuerpoDemasiadoGrandeError);
    });
  });

  describe("validacion del XML", () => {
    it("un cuerpo sin <rss> devuelve RespuestaInvalidaError", async () => {
      const { promesa } = ejecutar(
        mapaFixtures({ feed: { status: 200, cuerpo: "<html><body>Pagina</body></html>" } }),
      );

      const error = await capturarError(promesa);

      expect(error).toBeInstanceOf(RespuestaInvalidaError);
    });

    it("un feed truncado a mitad de un item devuelve RespuestaInvalidaError", async () => {
      const { promesa } = ejecutar(
        mapaFixtures({ feed: { status: 200, cuerpo: leerFixture("feed-roto.xml") } }),
      );

      const error = await capturarError(promesa);

      expect(error).toBeInstanceOf(RespuestaInvalidaError);
    });

    it("un item sin </item> con </rss> presente devuelve RespuestaInvalidaError", async () => {
      const cuerpo = `<?xml version="1.0"?>\n<rss version="2.0"><channel><item><title>Sin cierre</title><guid>g-1</guid></channel></rss>\n`;
      const { promesa } = ejecutar(mapaFixtures({ feed: { status: 200, cuerpo } }));

      const error = await capturarError(promesa);

      expect(error).toBeInstanceOf(RespuestaInvalidaError);
    });

    it("un feed valido sin items devuelve RespuestaInvalidaError y no lista vacia", async () => {
      const { promesa } = ejecutar(
        mapaFixtures({ feed: { status: 200, cuerpo: leerFixture("feed-vacio.xml") } }),
      );

      const error = await capturarError(promesa);

      expect(error).toBeInstanceOf(RespuestaInvalidaError);
    });
  });

  describe("items descartados", () => {
    it("descarta un item sin titulo y conserva los demas", async () => {
      const cuerpo = feedGenerado(
        item({ titulo: null, guid: "g-sin-titulo" }),
        item({ titulo: "Valida", guid: "g-ok" }),
      );
      const { promesa } = ejecutar(mapaFixtures({ feed: { status: 200, cuerpo } }));

      const ofertas = await promesa;

      expect(ofertas.map((o) => o.idExterno)).toEqual(["g-ok"]);
    });

    it("descarta un item sin guid ni link y conserva los demas", async () => {
      const cuerpo = feedGenerado(
        item({ titulo: "Sin identificador", guid: null, link: null }),
        item({ titulo: "Valida", guid: "g-ok" }),
      );
      const { promesa } = ejecutar(mapaFixtures({ feed: { status: 200, cuerpo } }));

      const ofertas = await promesa;

      expect(ofertas.map((o) => o.idExterno)).toEqual(["g-ok"]);
    });

    it("si todos los items se descartan devuelve RespuestaInvalidaError", async () => {
      const cuerpo = feedGenerado(
        item({ titulo: null, guid: "g-1" }),
        item({ titulo: "Sin identificador", guid: null, link: null }),
      );
      const { promesa } = ejecutar(mapaFixtures({ feed: { status: 200, cuerpo } }));

      const error = await capturarError(promesa);

      expect(error).toBeInstanceOf(RespuestaInvalidaError);
    });

    it("una oferta duplicada (mismo guid) aparece una sola vez", async () => {
      const cuerpo = feedGenerado(
        item({ titulo: "Misma oferta", guid: "g-dup" }),
        item({ titulo: "Misma oferta", guid: "g-dup" }),
      );
      const { promesa } = ejecutar(mapaFixtures({ feed: { status: 200, cuerpo } }));

      const ofertas = await promesa;

      expect(ofertas.map((o) => o.idExterno)).toEqual(["g-dup"]);
    });
  });

  describe("mapeo del feed de ejemplo", () => {
    it("devuelve las 4 ofertas del feed con ats teamtailor y el host como slug", async () => {
      const { promesa } = ejecutar();

      const ofertas = await promesa;

      expect(ofertas).toHaveLength(4);
      for (const oferta of ofertas) {
        expect(oferta.ats).toBe("teamtailor");
        expect(oferta.slug).toBe(SLUG);
      }
    });

    it("mapea el item con modalidad hibrida, departamento y entidades decodificadas", async () => {
      const { promesa } = ejecutar();

      const oferta = porGuid(await promesa, GUID_A);

      expect(oferta).toMatchObject({
        titulo: "Junior IT/Site Reliability Engineer",
        url: "https://careers.acme.example/jobs/8892844-junior-it-site-reliability-engineer",
        ubicacion: "Barcelona, Spain (hibrido)",
      });
      expect(oferta.fechaPublicacion).toEqual(new Date("2026-12-16T08:18:17.000Z"));
      expect(oferta.texto.startsWith("Departamento: IT. ")).toBe(true);
      expect(oferta.texto).toContain("Gestion de Linux RHEL, Ansible y Docker & Podman.");
      expect(oferta.texto).toContain("Prometheus");
      expect(oferta.texto).not.toMatch(/[<>]|&amp;|&[a-z]+;/);
    });

    it("mapea el item con modalidad remota, titulo con entidad y sin departamento", async () => {
      const { promesa } = ejecutar();

      const oferta = porGuid(await promesa, GUID_B);

      expect(oferta).toMatchObject({
        titulo: "Ingeniero de datos & BI",
        url: "https://careers.acme.example/jobs/8892845-ingeniero-de-datos-bi",
        ubicacion: "Madrid, Spain (remoto)",
        texto: "Diseno de pipelines de datos y cuadros de mando.",
      });
      expect(oferta.fechaPublicacion).toEqual(new Date("2026-12-14T09:00:00.000Z"));
    });

    it("mapea el item sin ubicacion sin descartarlo y con ubicacion vacia", async () => {
      const { promesa } = ejecutar();

      const oferta = porGuid(await promesa, GUID_C);

      expect(oferta).toMatchObject({
        titulo: "Agente de soporte a usuarios",
        ubicacion: "",
        texto: "Soporte a usuarios internos.",
      });
      expect(oferta.fechaPublicacion).toEqual(new Date("2026-12-11T11:30:00.000Z"));
    });

    it("mapea el item sin descripcion y sin pubDate con texto vacio y fecha indefinida", async () => {
      const { promesa } = ejecutar();

      const oferta = porGuid(await promesa, GUID_D);

      expect(oferta).toMatchObject({
        titulo: "Comercial en Valencia",
        url: "https://careers.acme.example/jobs/8892847-comercial-valencia",
        ubicacion: "Valencia, Spain",
        texto: "",
      });
      expect(oferta.fechaPublicacion).toBeUndefined();
    });
  });

  describe("reglas de mapeo", () => {
    it("usa solo el pais cuando el item no tiene ciudad", async () => {
      const cuerpo = feedGenerado(
        item({ guid: "g-pais", ubicaciones: ubicacion(null, "Portugal") }),
      );
      const { promesa } = ejecutar(mapaFixtures({ feed: { status: 200, cuerpo } }));

      const oferta = porGuid(await promesa, "g-pais");

      expect(oferta.ubicacion).toBe("Portugal");
    });

    it("toma la primera ciudad y su pais cuando hay varias ubicaciones", async () => {
      const ubicaciones =
        "<tt:locations>" +
        "<tt:location><tt:city>Barcelona</tt:city><tt:country>Spain</tt:country></tt:location>" +
        "<tt:location><tt:city>Madrid</tt:city><tt:country>Spain</tt:country></tt:location>" +
        "</tt:locations>";
      const cuerpo = feedGenerado(item({ guid: "g-varias", ubicaciones }));
      const { promesa } = ejecutar(mapaFixtures({ feed: { status: 200, cuerpo } }));

      const oferta = porGuid(await promesa, "g-varias");

      expect(oferta.ubicacion).toBe("Barcelona, Spain");
    });

    it("una oferta fully sin ubicacion muestra solo Remoto", async () => {
      const cuerpo = feedGenerado(item({ guid: "g-remoto", remoteStatus: "fully" }));
      const { promesa } = ejecutar(mapaFixtures({ feed: { status: 200, cuerpo } }));

      const oferta = porGuid(await promesa, "g-remoto");

      expect(oferta.ubicacion).toBe("Remoto");
    });

    it("una oferta hybrid sin ubicacion muestra solo Hibrido", async () => {
      const cuerpo = feedGenerado(item({ guid: "g-hibrido", remoteStatus: "hybrid" }));
      const { promesa } = ejecutar(mapaFixtures({ feed: { status: 200, cuerpo } }));

      const oferta = porGuid(await promesa, "g-hibrido");

      expect(oferta.ubicacion).toBe("Hibrido");
    });

    it("solo con departamento el texto es la cabecera de departamento", async () => {
      const cuerpo = feedGenerado(item({ guid: "g-dep", departamento: "Ventas" }));
      const { promesa } = ejecutar(mapaFixtures({ feed: { status: 200, cuerpo } }));

      const oferta = porGuid(await promesa, "g-dep");

      expect(oferta.texto.trim()).toBe("Departamento: Ventas.");
    });

    it("sin descripcion ni departamento el texto es cadena vacia", async () => {
      const cuerpo = feedGenerado(item({ guid: "g-vacio" }));
      const { promesa } = ejecutar(mapaFixtures({ feed: { status: 200, cuerpo } }));

      const oferta = porGuid(await promesa, "g-vacio");

      expect(oferta.texto).toBe("");
    });

    it("usa el link como idExterno cuando falta el guid", async () => {
      const link = `${BASE}/jobs/555-sin-guid`;
      const cuerpo = feedGenerado(item({ guid: null, link }));
      const { promesa } = ejecutar(mapaFixtures({ feed: { status: 200, cuerpo } }));

      const [oferta] = await promesa;

      expect(oferta?.idExterno).toBe(link);
    });

    it("usa el guid como url cuando el link no es https y el guid si es una URL https", async () => {
      const guid = `${BASE}/jobs/77`;
      const cuerpo = feedGenerado(item({ guid, link: "http://careers.acme.example/jobs/1" }));
      const { promesa } = ejecutar(mapaFixtures({ feed: { status: 200, cuerpo } }));

      const [oferta] = await promesa;

      expect(oferta?.url).toBe(guid);
    });

    it("usa la pagina de ofertas del host cuando ni el link ni el guid son URL https", async () => {
      const cuerpo = feedGenerado(item({ guid: "abc-123", link: "http://otro.example/1" }));
      const { promesa } = ejecutar(mapaFixtures({ feed: { status: 200, cuerpo } }));

      const [oferta] = await promesa;

      expect(oferta?.url).toBe(`${BASE}/jobs`);
    });

    it("deja fechaPublicacion indefinida cuando pubDate no se puede parsear", async () => {
      const cuerpo = feedGenerado(item({ guid: "g-fecha", pubDate: "no es una fecha" }));
      const { promesa } = ejecutar(mapaFixtures({ feed: { status: 200, cuerpo } }));

      const [oferta] = await promesa;

      expect(oferta?.fechaPublicacion).toBeUndefined();
    });
  });

  describe("maxOfertas", () => {
    it("con maxOfertas 2 devuelve solo las dos primeras del feed", async () => {
      const { promesa } = ejecutar(mapaFixtures(), { maxOfertas: 2 });

      const ofertas = await promesa;

      expect(ofertas.map((o) => o.idExterno)).toEqual([GUID_A, GUID_B]);
    });

    it("por defecto devuelve como mucho 300 ofertas", async () => {
      const items = Array.from({ length: 301 }, (_, i) => item({ guid: `g-${i}`, titulo: `Oferta ${i}` }));
      const cuerpo = feedGenerado(...items);
      const { promesa } = ejecutar(mapaFixtures({ feed: { status: 200, cuerpo } }));

      const ofertas = await promesa;

      expect(ofertas).toHaveLength(300);
    });
  });
});
