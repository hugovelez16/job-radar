import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import {
  fetchSmartRecruiters,
  fetchSmartRecruitersConOmitidas,
} from "../src/connectors/smartrecruiters.js";
import {
  BoardNoEncontradoError,
  RespuestaInvalidaError,
  htmlATexto,
} from "../src/connectors/greenhouse.js";
import type { OfertaNormalizada } from "../src/connectors/types.js";
import { HttpError, RedError } from "../src/http.js";

const SLUG = "acme";
const BASE = "https://api.smartrecruiters.com/v1/companies/acme/postings";
const RUTA_LISTADO = "/v1/companies/acme/postings";
const SLUG_CON_GUION = "T-SystemsIberia";
const BASE_CON_GUION = "https://api.smartrecruiters.com/v1/companies/T-SystemsIberia/postings";

const URL_DETALLE_001 = `${BASE}/743999000000001`;
const URL_DETALLE_002 = `${BASE}/743999000000002`;
const URL_DETALLE_003 = `${BASE}/743999000000003`;
const URL_DETALLE_004 = `${BASE}/743999000000004`;

const DETALLES_FIXTURE: Record<string, string> = {
  [URL_DETALLE_001]: "detalle-001.json",
  [URL_DETALLE_002]: "detalle-002.json",
  [URL_DETALLE_003]: "detalle-003.json",
  [URL_DETALLE_004]: "detalle-004.json",
};

const TEXTO_001 = [
  htmlATexto("<p>Acme es una empresa ficticia.</p>"),
  htmlATexto("<p>Buscamos un ingeniero de backend.</p>"),
  htmlATexto("<ul><li>Node.js</li><li>Java &amp; Kotlin</li></ul>"),
  htmlATexto("<p>Horario flexible.</p>"),
].join("\n\n");

interface Respuesta {
  status: number;
  cuerpo: string;
}

interface Peticion {
  url: string;
  metodo: string;
}

type Manejador = (peticion: Peticion) => Respuesta;

interface OpcionesGenerado {
  tamanoPagina?: number;
  fallos?: (n: number) => Respuesta | undefined;
}

function leerFixture(nombre: string): string {
  return readFileSync(new URL(`./fixtures/smartrecruiters/${nombre}`, import.meta.url), "utf8");
}

function json(cuerpo: string, status = 200): Respuesta {
  return { status, cuerpo };
}

/** Ruta absoluta sin query string, para comparar la URL pedida con las rutas conocidas. */
function rutaSinQuery(url: string): string {
  const u = new URL(url);
  return `${u.origin}${u.pathname}`;
}

/** Envuelve un manejador en un fetch falso que registra las peticiones. Las rutas no previstas devuelven 418. */
function fetchConManejador(manejador: Manejador) {
  return vi.fn<typeof fetch>(async (url, init) => {
    const respuesta = manejador({ url: String(url), metodo: init?.method ?? "GET" });
    return new Response(respuesta.cuerpo, {
      status: respuesta.status,
      headers: { "content-type": "application/json" },
    });
  });
}

/** Manejador con las fixtures de acme; `sobrescribe` cambia la respuesta de una ruta concreta (sin query). */
function manejadorFixtures(
  sobrescribe: Record<string, Respuesta> = {},
  listado = leerFixture("listado.json"),
): Manejador {
  return ({ url, metodo }) => {
    const ruta = rutaSinQuery(url);
    if (ruta in sobrescribe) {
      return sobrescribe[ruta] as Respuesta;
    }
    if (metodo === "GET" && ruta === BASE) {
      return json(listado);
    }
    if (metodo === "GET" && ruta in DETALLES_FIXTURE) {
      return json(leerFixture(DETALLES_FIXTURE[ruta] as string));
    }
    return json("{}", 418);
  };
}

function postingGenerado(n: number) {
  return {
    id: `id-${n}`,
    name: `Oferta ${n}`,
    releasedDate: "2026-03-01T00:00:00.000Z",
    location: { city: "Madrid", country: "es", remote: false, hybrid: false },
  };
}

function listadoGenerado(desde: number, hasta: number, total: number): string {
  const content: ReturnType<typeof postingGenerado>[] = [];
  for (let n = desde; n < hasta; n++) {
    content.push(postingGenerado(n));
  }
  return JSON.stringify({ offset: desde, limit: 100, totalFound: total, content });
}

function detalleGenerado(n: number): string {
  return JSON.stringify({
    id: `id-${n}`,
    name: `Oferta ${n}`,
    postingUrl: `https://jobs.smartrecruiters.com/acme/id-${n}`,
    releasedDate: "2026-03-01T00:00:00.000Z",
    location: { city: "Madrid", country: "es", remote: false, hybrid: false },
    jobAd: {
      sections: {
        jobDescription: { title: "Descripcion", text: `<p>Descripcion ${n}</p>` },
      },
    },
  });
}

/** Manejador con `total` ofertas generadas. `tamanoPagina` fija el tamano de cada pagina del listado. */
function manejadorGenerado(total: number, { tamanoPagina = 100, fallos }: OpcionesGenerado = {}): Manejador {
  return ({ url }) => {
    const u = new URL(url);
    if (`${u.origin}${u.pathname}` === BASE) {
      const offset = Number(u.searchParams.get("offset"));
      return json(listadoGenerado(offset, Math.min(offset + tamanoPagina, total), total));
    }
    const n = Number(/\/id-(\d+)$/.exec(u.pathname)?.[1]);
    if (!Number.isInteger(n) || n >= total) {
      return json("{}", 418);
    }
    return fallos?.(n) ?? json(detalleGenerado(n));
  };
}

function llamadas(fetchImpl: ReturnType<typeof fetchConManejador>): string[] {
  return fetchImpl.mock.calls.map(([url]) => String(url));
}

function paginasPedidas(fetchImpl: ReturnType<typeof fetchConManejador>): URL[] {
  return fetchImpl.mock.calls
    .map(([url]) => new URL(String(url)))
    .filter((u) => u.pathname === RUTA_LISTADO);
}

function oferta(ofertas: OfertaNormalizada[], idExterno: string): OfertaNormalizada {
  const encontrada = ofertas.find((o) => o.idExterno === idExterno);
  if (encontrada === undefined) {
    throw new Error(`falta la oferta ${idExterno}`);
  }
  return encontrada;
}

const sleepInmediato = async (): Promise<void> => {};

function sleepEspia() {
  return vi.fn<(ms: number) => Promise<void>>(async () => {});
}

describe("fetchSmartRecruiters", () => {
  describe("validacion del slug", () => {
    it.each(["acme/empleo", "acme.wd3", "acme corp", "acme?x=1", ""])(
      "el slug '%s' lanza RespuestaInvalidaError sin hacer peticiones",
      async (slugInvalido) => {
        const fetchImpl = fetchConManejador(manejadorFixtures());

        const error = await fetchSmartRecruiters(slugInvalido, { fetchImpl, sleep: sleepInmediato }).catch(
          (e: unknown) => e,
        );

        expect(error).toBeInstanceOf(RespuestaInvalidaError);
        expect((error as RespuestaInvalidaError).message).toContain("SmartRecruiters");
        expect(fetchImpl).not.toHaveBeenCalled();
      },
    );

    it("acepta un slug con guion y pide el listado de esa empresa", async () => {
      const fetchImpl = fetchConManejador(() => json(leerFixture("listado-vacio.json")));

      const ofertas = await fetchSmartRecruiters(SLUG_CON_GUION, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas).toEqual([]);
      expect(llamadas(fetchImpl)[0]?.startsWith(BASE_CON_GUION)).toBe(true);
    });
  });

  describe("listado", () => {
    it("pagina unica: devuelve las ofertas con los campos normalizados", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures());

      const ofertas = await fetchSmartRecruiters(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas).toHaveLength(4);
      expect(ofertas[0]).toMatchObject({
        ats: "smartrecruiters",
        slug: SLUG,
        idExterno: "743999000000001",
        titulo: "Ingeniero de backend",
        url: "https://jobs.smartrecruiters.com/acme/743999000000001-ingeniero-de-backend",
        fechaPublicacion: new Date("2026-03-02T10:00:00.000Z"),
      });
      expect(paginasPedidas(fetchImpl)).toHaveLength(1);
      expect(llamadas(fetchImpl)).toEqual([
        `${BASE}?limit=100&offset=0`,
        URL_DETALLE_001,
        URL_DETALLE_002,
        URL_DETALLE_003,
        URL_DETALLE_004,
      ]);
    });

    it("varias paginas: pide los offsets 0, 100 y 200 hasta totalFound y no pide mas", async () => {
      const fetchImpl = fetchConManejador(manejadorGenerado(250));

      const ofertas = await fetchSmartRecruiters(SLUG, { fetchImpl, sleep: sleepInmediato });

      const paginas = paginasPedidas(fetchImpl);
      expect(paginas.map((u) => u.searchParams.get("offset"))).toEqual(["0", "100", "200"]);
      expect(paginas.every((u) => u.searchParams.get("limit") === "100")).toBe(true);
      expect(ofertas).toHaveLength(250);
    });

    it("varias paginas: aplica la pausa entre peticiones y no antes de la primera", async () => {
      const fetchImpl = fetchConManejador(manejadorGenerado(250));
      const sleep = sleepEspia();

      await fetchSmartRecruiters(SLUG, { fetchImpl, sleep });

      // 3 listados y 250 detalles: una pausa entre cada par de peticiones consecutivas.
      expect(fetchImpl.mock.calls.length).toBe(253);
      expect(sleep).toHaveBeenCalledTimes(252);
      expect(sleep).toHaveBeenCalledWith(500);
    });

    it("la pausa entre peticiones alterna peticion y pausa, empezando por la peticion", async () => {
      const registro: string[] = [];
      const base = fetchConManejador(manejadorFixtures());
      const fetchImpl = vi.fn<typeof fetch>(async (url, init) => {
        registro.push("peticion");
        return base(url, init);
      });
      const sleep = vi.fn<(ms: number) => Promise<void>>(async () => {
        registro.push("pausa");
      });

      await fetchSmartRecruiters(SLUG, { fetchImpl, sleep });

      // 1 listado y 4 detalles: 5 peticiones y 4 pausas intercaladas.
      expect(registro).toHaveLength(9);
      expect(registro.every((evento, i) => evento === (i % 2 === 0 ? "peticion" : "pausa"))).toBe(true);
    });

    it("la pagina vacia corta la paginacion aunque totalFound no se haya alcanzado", async () => {
      const manejador: Manejador = ({ url }) => {
        const u = new URL(url);
        if (`${u.origin}${u.pathname}` === BASE) {
          const offset = Number(u.searchParams.get("offset"));
          return json(listadoGenerado(offset, offset === 0 ? 2 : offset, 500));
        }
        return json(detalleGenerado(Number(/\/id-(\d+)$/.exec(u.pathname)?.[1])));
      };
      const fetchImpl = fetchConManejador(manejador);

      const ofertas = await fetchSmartRecruiters(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(paginasPedidas(fetchImpl).map((u) => u.searchParams.get("offset"))).toEqual(["0", "2"]);
      expect(ofertas).toHaveLength(2);
    });

    it("listado vacio devuelve un array vacio sin pedir detalles", async () => {
      const fetchImpl = fetchConManejador(() => json(leerFixture("listado-vacio.json")));

      const ofertas = await fetchSmartRecruiters(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas).toEqual([]);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    });

    it("una oferta duplicada por id se descarta y solo se pide su detalle una vez", async () => {
      const fetchImpl = fetchConManejador(
        manejadorFixtures({}, leerFixture("listado-duplicado.json")),
      );

      const ofertas = await fetchSmartRecruiters(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas.map((o) => o.idExterno)).toEqual(["743999000000001", "743999000000002"]);
      expect(llamadas(fetchImpl).filter((u) => u === URL_DETALLE_001)).toHaveLength(1);
    });

    it("content que no es un array lanza RespuestaInvalidaError", async () => {
      const fetchImpl = fetchConManejador(() => json(leerFixture("listado-sin-array.json")));

      await expect(fetchSmartRecruiters(SLUG, { fetchImpl, sleep: sleepInmediato })).rejects.toBeInstanceOf(
        RespuestaInvalidaError,
      );
    });

    it("JSON invalido en el listado lanza SyntaxError sin reintentar", async () => {
      const fetchImpl = fetchConManejador(() => json("{no es json"));

      await expect(fetchSmartRecruiters(SLUG, { fetchImpl, sleep: sleepInmediato })).rejects.toBeInstanceOf(
        SyntaxError,
      );
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    });

    it("404 en el listado se convierte en BoardNoEncontradoError con ATS SmartRecruiters", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures({ [BASE]: json("{}", 404) }));

      const error = await fetchSmartRecruiters(SLUG, { fetchImpl, sleep: sleepInmediato }).catch(
        (e: unknown) => e,
      );

      expect(error).toBeInstanceOf(BoardNoEncontradoError);
      expect((error as Error).message).toContain("SmartRecruiters");
      expect((error as Error).message).toContain(SLUG);
    });

    it("403 en el listado lanza HttpError sin reintentar", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures({ [BASE]: json("{}", 403) }));

      const error = await fetchSmartRecruiters(SLUG, { fetchImpl, sleep: sleepInmediato }).catch(
        (e: unknown) => e,
      );

      expect(error).toBeInstanceOf(HttpError);
      expect((error as HttpError).status).toBe(403);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    });

    it("500 en el listado agota los reintentos y lanza RedError", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures({ [BASE]: json("{}", 500) }));

      await expect(
        fetchSmartRecruiters(SLUG, { fetchImpl, sleep: sleepInmediato, maxReintentos: 0 }),
      ).rejects.toBeInstanceOf(RedError);
    });

    it("el tiempo de espera agotado en el listado se propaga como RedError", async () => {
      const fetchImpl = vi.fn<typeof fetch>(
        (_url, init) =>
          new Promise<Response>((_resolver, rechazar) => {
            const senal = init?.signal;
            senal?.addEventListener("abort", () => rechazar(senal?.reason));
          }),
      );

      await expect(
        fetchSmartRecruiters(SLUG, { fetchImpl, sleep: sleepInmediato, timeoutMs: 20, maxReintentos: 0 }),
      ).rejects.toBeInstanceOf(RedError);
    });
  });

  describe("normalizacion del detalle", () => {
    it("el texto une las secciones presentes en orden, con linea en blanco y HTML convertido", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures());

      const ofertas = await fetchSmartRecruiters(SLUG, { fetchImpl, sleep: sleepInmediato });

      const texto = oferta(ofertas, "743999000000001").texto;
      expect(texto).toBe(TEXTO_001);
      expect(texto).toContain("Java & Kotlin");
      expect(texto).not.toContain("<");
    });

    it("con solo una seccion el texto es esa seccion, sin separadores sobrantes", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures());

      const ofertas = await fetchSmartRecruiters(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(oferta(ofertas, "743999000000004").texto).toBe("Soporte tecnico a usuarios ficticios.");
    });

    it("la ubicacion une ciudad, region y pais en mayusculas, sin los campos vacios", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures());

      const ofertas = await fetchSmartRecruiters(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(oferta(ofertas, "743999000000001").ubicacion).toBe("Madrid, Comunidad de Madrid, ES");
      expect(oferta(ofertas, "743999000000002").ubicacion).toBe("Valencia, ES (remoto)");
    });

    it("hybrid true anade la modalidad hibrido a la ubicacion", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures());

      const ofertas = await fetchSmartRecruiters(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(oferta(ofertas, "743999000000003").ubicacion).toBe("Sevilla, Andalucia, ES (hibrido)");
    });

    it("remote y hybrid en false no anaden modalidad", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures());

      const ofertas = await fetchSmartRecruiters(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(oferta(ofertas, "743999000000001").ubicacion).not.toMatch(/remoto|hibrido|presencial/i);
    });

    it("oferta sin location tiene ubicacion vacia y no falla", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures());

      const ofertas = await fetchSmartRecruiters(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(oferta(ofertas, "743999000000004").ubicacion).toBe("");
    });

    it("sin postingUrl la URL cae en jobs.smartrecruiters.com con slug e id", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures());

      const ofertas = await fetchSmartRecruiters(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(oferta(ofertas, "743999000000004").url).toBe("https://jobs.smartrecruiters.com/acme/743999000000004");
    });

    it("un postingUrl que no es https cae en la URL de respaldo", async () => {
      const detalle = JSON.stringify({ id: "743999000000001", name: "Oferta", postingUrl: "javascript:alert(1)" });
      const fetchImpl = fetchConManejador(manejadorFixtures({ [URL_DETALLE_001]: json(detalle) }));

      const ofertas = await fetchSmartRecruiters(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(oferta(ofertas, "743999000000001").url).toBe("https://jobs.smartrecruiters.com/acme/743999000000001");
    });

    it("el sueldo queda indefinido", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures());

      const ofertas = await fetchSmartRecruiters(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(oferta(ofertas, "743999000000001").sueldo).toBeUndefined();
    });

    it("un detalle que no es un objeto lanza RespuestaInvalidaError", async () => {
      const fetchImpl = fetchConManejador(
        manejadorFixtures({ [URL_DETALLE_001]: json(leerFixture("detalle-invalido.json")) }),
      );

      await expect(fetchSmartRecruiters(SLUG, { fetchImpl, sleep: sleepInmediato })).rejects.toBeInstanceOf(
        RespuestaInvalidaError,
      );
    });
  });

  describe("tolerancia a fallos en los detalles", () => {
    it("un detalle con 500 se omite, el resto llega bien y omitidas vale 1", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures({ [URL_DETALLE_002]: json("{}", 500) }));

      const { ofertas, omitidas } = await fetchSmartRecruitersConOmitidas(SLUG, {
        fetchImpl,
        sleep: sleepInmediato,
        maxReintentos: 0,
      });

      expect(ofertas.map((o) => o.idExterno)).toEqual(["743999000000001", "743999000000003", "743999000000004"]);
      expect(omitidas).toBe(1);
    });

    it("un detalle con 403 se omite y se cuenta como omitido", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures({ [URL_DETALLE_003]: json("{}", 403) }));

      const { ofertas, omitidas } = await fetchSmartRecruitersConOmitidas(SLUG, {
        fetchImpl,
        sleep: sleepInmediato,
      });

      expect(ofertas).toHaveLength(3);
      expect(omitidas).toBe(1);
    });

    it("un detalle con 404 se omite sin contarse en omitidas", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures({ [URL_DETALLE_003]: json("{}", 404) }));

      const { ofertas, omitidas } = await fetchSmartRecruitersConOmitidas(SLUG, {
        fetchImpl,
        sleep: sleepInmediato,
      });

      expect(ofertas.map((o) => o.idExterno)).not.toContain("743999000000003");
      expect(ofertas).toHaveLength(3);
      expect(omitidas).toBe(0);
    });

    it("el tiempo de espera agotado en un detalle lo omite y cuenta como omitido", async () => {
      const respuestas = fetchConManejador(manejadorFixtures());
      const fetchImpl = vi.fn<typeof fetch>((url, init) => {
        if (String(url) !== URL_DETALLE_002) {
          return respuestas(url, init);
        }
        return new Promise<Response>((_resolver, rechazar) => {
          const senal = init?.signal;
          senal?.addEventListener("abort", () => rechazar(senal?.reason));
        });
      });

      const { ofertas, omitidas } = await fetchSmartRecruitersConOmitidas(SLUG, {
        fetchImpl,
        sleep: sleepInmediato,
        timeoutMs: 20,
        maxReintentos: 0,
      });

      expect(ofertas.map((o) => o.idExterno)).toEqual(["743999000000001", "743999000000003", "743999000000004"]);
      expect(omitidas).toBe(1);
    });

    it("un detalle con JSON invalido lanza SyntaxError y no se omite", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures({ [URL_DETALLE_002]: json("{no es json") }));

      await expect(fetchSmartRecruitersConOmitidas(SLUG, { fetchImpl, sleep: sleepInmediato })).rejects.toBeInstanceOf(
        SyntaxError,
      );
    });

    it("con 20 ofertas, 5 detalles fallidos no lanzan y omitidas vale 5", async () => {
      const fetchImpl = fetchConManejador(
        manejadorGenerado(20, { fallos: (n) => (n < 5 ? json("{}", 403) : undefined) }),
      );

      const { ofertas, omitidas } = await fetchSmartRecruitersConOmitidas(SLUG, {
        fetchImpl,
        sleep: sleepInmediato,
        maxReintentos: 0,
      });

      expect(ofertas).toHaveLength(15);
      expect(omitidas).toBe(5);
    });

    it("con 20 ofertas, 6 detalles fallidos superan el tope y se relanza el ultimo error", async () => {
      const fetchImpl = fetchConManejador(
        manejadorGenerado(20, { fallos: (n) => (n < 6 ? json("{}", 403) : undefined) }),
      );

      await expect(
        fetchSmartRecruitersConOmitidas(SLUG, { fetchImpl, sleep: sleepInmediato, maxReintentos: 0 }),
      ).rejects.toBeInstanceOf(HttpError);
    });

    it("con 20 ofertas, los 404 no cuentan para el tope y no lanzan", async () => {
      const fetchImpl = fetchConManejador(
        manejadorGenerado(20, { fallos: (n) => (n < 10 ? json("{}", 404) : undefined) }),
      );

      const { ofertas, omitidas } = await fetchSmartRecruitersConOmitidas(SLUG, {
        fetchImpl,
        sleep: sleepInmediato,
      });

      expect(ofertas).toHaveLength(10);
      expect(omitidas).toBe(0);
    });
  });

  describe("maxOfertas", () => {
    it("limita las ofertas y los detalles pedidos al valor indicado", async () => {
      const fetchImpl = fetchConManejador(manejadorGenerado(250));

      const ofertas = await fetchSmartRecruiters(SLUG, { fetchImpl, sleep: sleepInmediato, maxOfertas: 3 });

      expect(ofertas).toHaveLength(3);
      // 1 listado (la primera pagina ya supera el tope) y 3 detalles.
      expect(fetchImpl.mock.calls.length).toBe(4);
    });
  });

  describe("cabeceras y opciones", () => {
    it("envia una cabecera User-Agent identificable en listado y detalles", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures());

      await fetchSmartRecruiters(SLUG, { fetchImpl, sleep: sleepInmediato });

      for (const [, init] of fetchImpl.mock.calls) {
        const userAgent = new Headers(init?.headers).get("User-Agent");
        expect(userAgent).toBeTruthy();
        expect(userAgent).toContain("job-radar");
      }
    });

    it("usa el userAgent indicado en las opciones en listado y detalles", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures());

      await fetchSmartRecruiters(SLUG, { fetchImpl, sleep: sleepInmediato, userAgent: "agente-de-prueba/1.0" });

      for (const [, init] of fetchImpl.mock.calls) {
        expect(new Headers(init?.headers).get("User-Agent")).toBe("agente-de-prueba/1.0");
      }
    });

    it("usa la pausa indicada en pausaMs", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures());
      const sleep = sleepEspia();

      await fetchSmartRecruiters(SLUG, { fetchImpl, sleep, pausaMs: 1234 });

      expect(sleep).toHaveBeenCalledWith(1234);
      expect(sleep).not.toHaveBeenCalledWith(500);
    });
  });

  it("devuelve solo el array de ofertas, sin el contador de omitidas", async () => {
    const fetchImpl = fetchConManejador(manejadorFixtures());

    const ofertas = await fetchSmartRecruiters(SLUG, { fetchImpl, sleep: sleepInmediato });

    expect(Array.isArray(ofertas)).toBe(true);
    expect(ofertas).toHaveLength(4);
  });
});
