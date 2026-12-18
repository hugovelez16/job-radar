import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import { fetchWorkday } from "../src/connectors/workday.js";
import {
  BoardNoEncontradoError,
  RespuestaInvalidaError,
} from "../src/connectors/greenhouse.js";
import { HttpError, RedError } from "../src/http.js";

const SLUG = "acme.wd3/ExternalCareers";
const BASE = "https://acme.wd3.myworkdayjobs.com/wday/cxs/acme/ExternalCareers";
const URL_LISTADO = `${BASE}/jobs`;
const URL_DETALLE_R101 = `${BASE}/job/Madrid/Ingeniero-de-backend_R101`;
const URL_DETALLE_R102 = `${BASE}/job/Valencia/Analista-de-datos_R102`;
const URL_DETALLE_R103 = `${BASE}/job/Sevilla/Coordinador-de-operaciones_R103`;

const DETALLES_FIXTURE: Record<string, string> = {
  [URL_DETALLE_R101]: "detalle-R101.json",
  [URL_DETALLE_R102]: "detalle-R102.json",
  [URL_DETALLE_R103]: "detalle-R103.json",
};

interface Respuesta {
  status: number;
  cuerpo: string;
}

interface Peticion {
  url: string;
  metodo: string;
  cuerpo: unknown;
}

type Manejador = (peticion: Peticion) => Respuesta;

function leerFixture(nombre: string): string {
  return readFileSync(new URL(`./fixtures/workday/${nombre}`, import.meta.url), "utf8");
}

function json(cuerpo: string, status = 200): Respuesta {
  return { status, cuerpo };
}

/** Envuelve un manejador en un fetch falso que registra las peticiones. Las rutas no previstas devuelven 418 (no se reintenta). */
function fetchConManejador(manejador: Manejador) {
  return vi.fn<typeof fetch>(async (url, init) => {
    const cuerpo = typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : undefined;
    const respuesta = manejador({ url: String(url), metodo: init?.method ?? "GET", cuerpo });
    return new Response(respuesta.cuerpo, {
      status: respuesta.status,
      headers: { "content-type": "application/json" },
    });
  });
}

/** Manejador con las fixtures de acme; `sobrescribe` permite cambiar una URL concreta. */
function manejadorFixtures(
  sobrescribe: Record<string, Respuesta> = {},
  listado = leerFixture("listado.json"),
): Manejador {
  return ({ url, metodo }) => {
    if (url in sobrescribe) {
      return sobrescribe[url] as Respuesta;
    }
    if (metodo === "POST" && url === URL_LISTADO) {
      return json(listado);
    }
    if (metodo === "GET" && url in DETALLES_FIXTURE) {
      return json(leerFixture(DETALLES_FIXTURE[url] as string));
    }
    return json("{}", 418);
  };
}

function postingGenerado(n: number) {
  const req = `R${n}`;
  return {
    title: `Oferta ${n}`,
    externalPath: `/job/Madrid/Oferta-${n}_${req}`,
    locationsText: "Madrid",
    postedOn: "Posted Today",
    bulletFields: [req],
  };
}

function listadoGenerado(desde: number, hasta: number, total: number): string {
  const jobPostings: ReturnType<typeof postingGenerado>[] = [];
  for (let n = desde; n < hasta; n++) {
    jobPostings.push(postingGenerado(n));
  }
  return JSON.stringify({ total, jobPostings });
}

function detalleGenerado(n: number): string {
  const req = `R${n}`;
  return JSON.stringify({
    jobPostingInfo: {
      id: `acme-job-${n}`,
      title: `Oferta ${n}`,
      jobDescription: `<p>Descripcion ${n}</p>`,
      location: "Madrid",
      startDate: "2026-01-01",
      externalUrl: `https://acme.wd3.myworkdayjobs.com/en-US/ExternalCareers/job/Madrid/Oferta-${n}_${req}`,
      jobReqId: req,
    },
  });
}

/** Manejador con `total` ofertas generadas y paginacion de 20 por pagina. */
function manejadorGenerado(total: number): Manejador {
  return ({ url, metodo, cuerpo }) => {
    if (metodo === "POST" && url === URL_LISTADO) {
      const offset = (cuerpo as { offset: number }).offset;
      return json(listadoGenerado(offset, Math.min(offset + 20, total), total));
    }
    const n = Number(/_R(\d+)$/.exec(url)?.[1]);
    if (metodo === "GET" && Number.isInteger(n) && n < total) {
      return json(detalleGenerado(n));
    }
    return json("{}", 418);
  };
}

const sleepInmediato = async (): Promise<void> => {};

function sleepEspia() {
  return vi.fn<(ms: number) => Promise<void>>(async () => {});
}

function peticionesPost(fetchImpl: ReturnType<typeof fetchConManejador>) {
  return fetchImpl.mock.calls.filter(([, init]) => init?.method === "POST");
}

function peticionesGet(fetchImpl: ReturnType<typeof fetchConManejador>) {
  return fetchImpl.mock.calls.filter(([, init]) => init?.method !== "POST");
}

describe("fetchWorkday", () => {
  describe("validacion del slug", () => {
    it.each(["acme", "acme.wd3", "acme/ExternalCareers", "acme.wdX/ExternalCareers", ""])(
      "el slug '%s' lanza RespuestaInvalidaError sin hacer peticiones",
      async (slugInvalido) => {
        const fetchImpl = fetchConManejador(manejadorFixtures());

        await expect(
          fetchWorkday(slugInvalido, { fetchImpl, sleep: sleepInmediato }),
        ).rejects.toBeInstanceOf(RespuestaInvalidaError);
        expect(fetchImpl).not.toHaveBeenCalled();
      },
    );

    it("el error de slug invalido indica que el ATS es Workday", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures());

      const error = await fetchWorkday("acme", { fetchImpl, sleep: sleepInmediato }).catch(
        (e: unknown) => e,
      );

      expect((error as Error).message).toContain("Workday");
    });
  });

  describe("caso feliz", () => {
    it("devuelve una oferta normalizada por cada posting del listado", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures());

      const ofertas = await fetchWorkday(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas).toHaveLength(3);
      expect(ofertas.map((o) => o.idExterno)).toEqual(["R101", "Analista-de-datos_R102", "R103"]);
    });

    it("mapea los campos de la oferta completa", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures());

      const [oferta] = await fetchWorkday(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(oferta).toMatchObject({
        ats: "workday",
        slug: SLUG,
        idExterno: "R101",
        titulo: "Ingeniero/a de backend",
        ubicacion: "Madrid",
        url: "https://acme.wd3.myworkdayjobs.com/en-US/ExternalCareers/job/Madrid/Ingeniero-de-backend_R101",
        texto: "Somos acme, servicios para pymes. Stack: Python & SQL.",
      });
    });

    it("convierte startDate en Date", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures());

      const [oferta] = await fetchWorkday(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(oferta?.fechaPublicacion).toEqual(new Date("2026-01-01T00:00:00Z"));
    });

    it("deja sueldo indefinido en todas las ofertas porque Workday no lo publica", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures());

      const ofertas = await fetchWorkday(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas.every((o) => o.sueldo === undefined)).toBe(true);
    });
  });

  describe("campos ausentes", () => {
    it("usa locationsText del listado como ubicacion cuando falta location en el detalle", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures());

      const ofertas = await fetchWorkday(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas[1]?.ubicacion).toBe("Remoto");
    });

    it("usa el ultimo segmento de externalPath como idExterno cuando falta jobReqId", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures());

      const ofertas = await fetchWorkday(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas[1]?.idExterno).toBe("Analista-de-datos_R102");
    });

    it("deja fechaPublicacion indefinida cuando falta startDate", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures());

      const ofertas = await fetchWorkday(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas[1]?.fechaPublicacion).toBeUndefined();
    });

    it("deja fechaPublicacion indefinida cuando startDate no es una fecha valida", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures());

      const ofertas = await fetchWorkday(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas[2]?.fechaPublicacion).toBeUndefined();
    });

    it("convierte una lista HTML sin texto en texto plano separado por espacios", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures());

      const ofertas = await fetchWorkday(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas[1]?.texto).toBe("SQL Power BI");
    });

    it("deja texto vacio cuando jobDescription es cadena vacia", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures());

      const ofertas = await fetchWorkday(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas[2]?.texto).toBe("");
    });

    it("devuelve lista vacia cuando el listado tiene total 0 y sin ofertas, sin pedir detalles", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures({}, leerFixture("listado-vacio.json")));

      const ofertas = await fetchWorkday(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas).toEqual([]);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    });
  });

  describe("duplicados", () => {
    it("no devuelve dos veces la misma oferta cuando el listado repite un bulletFields", async () => {
      const listado = JSON.parse(leerFixture("listado.json")) as {
        total: number;
        jobPostings: unknown[];
      };
      const [primera, segunda] = listado.jobPostings;
      listado.jobPostings = [primera, primera, segunda];
      const fetchImpl = fetchConManejador(manejadorFixtures({}, JSON.stringify(listado)));

      const ofertas = await fetchWorkday(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas.map((o) => o.idExterno)).toEqual(["R101", "Analista-de-datos_R102"]);
    });
  });

  describe("paginacion", () => {
    it("pide la segunda pagina con offset 20 cuando total es 25 y devuelve las 25 ofertas", async () => {
      const fetchImpl = fetchConManejador(manejadorGenerado(25));

      const ofertas = await fetchWorkday(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas).toHaveLength(25);
      const offsets = peticionesPost(fetchImpl).map(([, init]) => {
        return (JSON.parse(String(init?.body)) as { offset: number }).offset;
      });
      expect(offsets).toEqual([0, 20]);
    });

    it("no pide una pagina extra cuando la primera ya cubre total", async () => {
      const fetchImpl = fetchConManejador(manejadorGenerado(20));

      const ofertas = await fetchWorkday(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas).toHaveLength(20);
      expect(peticionesPost(fetchImpl)).toHaveLength(1);
    });

    it("se detiene en maxOfertas aunque total sea mayor", async () => {
      const fetchImpl = fetchConManejador(manejadorGenerado(25));

      const ofertas = await fetchWorkday(SLUG, {
        fetchImpl,
        sleep: sleepInmediato,
        maxOfertas: 10,
      });

      expect(ofertas).toHaveLength(10);
      expect(peticionesGet(fetchImpl)).toHaveLength(10);
    });
  });

  describe("peticion HTTP", () => {
    it("pide el listado con POST, cuerpo JSON y Content-Type application/json", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures());

      await fetchWorkday(SLUG, { fetchImpl, sleep: sleepInmediato });

      const [url, init] = peticionesPost(fetchImpl)[0] ?? [];
      expect(url).toBe(URL_LISTADO);
      expect(init?.method).toBe("POST");
      expect(new Headers(init?.headers).get("Content-Type")).toBe("application/json");
      expect(JSON.parse(String(init?.body))).toEqual({
        appliedFacets: {},
        limit: 20,
        offset: 0,
        searchText: "",
      });
    });

    it("pide cada detalle con GET a la URL externalPath de la oferta", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures());

      await fetchWorkday(SLUG, { fetchImpl, sleep: sleepInmediato });

      const urls = peticionesGet(fetchImpl).map(([url]) => url);
      expect(urls).toEqual([URL_DETALLE_R101, URL_DETALLE_R102, URL_DETALLE_R103]);
    });

    it("envia una cabecera User-Agent identificable en listado y detalles", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures());

      await fetchWorkday(SLUG, { fetchImpl, sleep: sleepInmediato });

      for (const [, init] of fetchImpl.mock.calls) {
        const userAgent = new Headers(init?.headers).get("User-Agent");
        expect(userAgent).toBeTruthy();
        expect(userAgent).toContain("job-radar");
      }
    });

    it("usa el userAgent indicado en las opciones en listado y detalles", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures());

      await fetchWorkday(SLUG, {
        fetchImpl,
        sleep: sleepInmediato,
        userAgent: "agente-de-prueba/1.0",
      });

      for (const [, init] of fetchImpl.mock.calls) {
        expect(new Headers(init?.headers).get("User-Agent")).toBe("agente-de-prueba/1.0");
      }
    });

    it("espera 500 ms por defecto entre peticiones consecutivas (1 listado y 3 detalles, 3 pausas)", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures());
      const sleep = sleepEspia();

      await fetchWorkday(SLUG, { fetchImpl, sleep });

      const pausas = sleep.mock.calls.filter(([ms]) => ms === 500);
      expect(pausas).toHaveLength(3);
    });

    it("usa pausaMs para el ritmo entre peticiones", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures());
      const sleep = sleepEspia();

      await fetchWorkday(SLUG, { fetchImpl, sleep, pausaMs: 1500 });

      expect(sleep).toHaveBeenCalledWith(1500);
      expect(sleep.mock.calls.some(([ms]) => ms === 500)).toBe(false);
      expect(sleep.mock.calls.filter(([ms]) => ms === 1500)).toHaveLength(3);
    });

    it("con maxOfertas 2 y 5 ofertas en el listado solo pide 2 detalles", async () => {
      const fetchImpl = fetchConManejador(manejadorGenerado(5));

      const ofertas = await fetchWorkday(SLUG, {
        fetchImpl,
        sleep: sleepInmediato,
        maxOfertas: 2,
      });

      expect(ofertas).toHaveLength(2);
      expect(peticionesGet(fetchImpl)).toHaveLength(2);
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
        fetchWorkday(SLUG, { fetchImpl, sleep: sleepInmediato, timeoutMs: 20, maxReintentos: 0 }),
      ).rejects.toBeInstanceOf(RedError);
    });
  });

  describe("errores", () => {
    it("404 del listado se convierte en BoardNoEncontradoError con el slug y ATS Workday", async () => {
      const fetchImpl = fetchConManejador(
        manejadorFixtures({ [URL_LISTADO]: json(leerFixture("no-encontrado.json"), 404) }),
      );

      const error = await fetchWorkday(SLUG, { fetchImpl, sleep: sleepInmediato }).catch(
        (e: unknown) => e,
      );

      expect(error).toBeInstanceOf(BoardNoEncontradoError);
      expect((error as BoardNoEncontradoError).slug).toBe(SLUG);
      expect((error as Error).message).toContain("Workday");
    });

    it("el listado sin jobPostings lanza RespuestaInvalidaError", async () => {
      const fetchImpl = fetchConManejador(
        manejadorFixtures({}, JSON.stringify({ total: 3 })),
      );

      await expect(
        fetchWorkday(SLUG, { fetchImpl, sleep: sleepInmediato }),
      ).rejects.toBeInstanceOf(RespuestaInvalidaError);
    });

    it("el listado con jobPostings que no es array lanza RespuestaInvalidaError", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures({}, leerFixture("listado-sin-array.json")));

      await expect(
        fetchWorkday(SLUG, { fetchImpl, sleep: sleepInmediato }),
      ).rejects.toBeInstanceOf(RespuestaInvalidaError);
    });

    it("un 500 persistente del listado se propaga como RedError tras los reintentos", async () => {
      const fetchImpl = fetchConManejador(
        manejadorFixtures({ [URL_LISTADO]: json("", 500) }),
      );

      await expect(
        fetchWorkday(SLUG, { fetchImpl, sleep: sleepInmediato }),
      ).rejects.toBeInstanceOf(RedError);
      expect(peticionesPost(fetchImpl)).toHaveLength(4);
    });

    it("un 403 del listado se propaga como HttpError sin reintentar y no como BoardNoEncontradoError", async () => {
      const fetchImpl = fetchConManejador(
        manejadorFixtures({ [URL_LISTADO]: json("{}", 403) }),
      );

      const error = await fetchWorkday(SLUG, { fetchImpl, sleep: sleepInmediato }).catch(
        (e: unknown) => e,
      );

      expect(error).toBeInstanceOf(HttpError);
      expect(error).not.toBeInstanceOf(BoardNoEncontradoError);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    });

    it("detalle con 404 se omite y no rompe las demas ofertas", async () => {
      const fetchImpl = fetchConManejador(
        manejadorFixtures({ [URL_DETALLE_R102]: json("{}", 404) }),
      );

      const ofertas = await fetchWorkday(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas.map((o) => o.idExterno)).toEqual(["R101", "R103"]);
    });

    it("detalle con 500 persistente se propaga como RedError", async () => {
      const fetchImpl = fetchConManejador(
        manejadorFixtures({ [URL_DETALLE_R102]: json("", 500) }),
      );

      await expect(
        fetchWorkday(SLUG, { fetchImpl, sleep: sleepInmediato }),
      ).rejects.toBeInstanceOf(RedError);
    });

    it("detalle con 403 se propaga como HttpError y no se omite", async () => {
      const fetchImpl = fetchConManejador(
        manejadorFixtures({ [URL_DETALLE_R102]: json("{}", 403) }),
      );

      const error = await fetchWorkday(SLUG, { fetchImpl, sleep: sleepInmediato }).catch(
        (e: unknown) => e,
      );

      expect(error).toBeInstanceOf(HttpError);
    });

    it("detalle con forma invalida lanza RespuestaInvalidaError", async () => {
      const fetchImpl = fetchConManejador(
        manejadorFixtures({ [URL_DETALLE_R101]: json(leerFixture("detalle-invalido.json")) }),
      );

      await expect(
        fetchWorkday(SLUG, { fetchImpl, sleep: sleepInmediato }),
      ).rejects.toBeInstanceOf(RespuestaInvalidaError);
    });
  });
});
