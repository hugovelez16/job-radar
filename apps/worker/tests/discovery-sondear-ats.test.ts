import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import { sondearAts } from "../src/discovery/sondear-ats.js";
import { USER_AGENT_DESCUBRIMIENTO } from "../src/discovery/himalayas.js";

const SLUG = "acme-ejemplo";
const URL_GREENHOUSE = `https://boards-api.greenhouse.io/v1/boards/${SLUG}/jobs`;
const URL_LEVER = `https://api.lever.co/v0/postings/${SLUG}?mode=json`;
const URL_ASHBY = `https://api.ashbyhq.com/posting-api/job-board/${SLUG}`;

function leerFixture(nombre: string): string {
  return readFileSync(new URL(`./fixtures/sondeo/${nombre}`, import.meta.url), "utf8");
}

function respuestaJson(cuerpo: string, status = 200): Response {
  return new Response(cuerpo, {
    status,
    headers: { "content-type": "application/json" },
  });
}

type Respuesta = () => Promise<Response>;

function devuelve(cuerpo: string, status = 200): Respuesta {
  return async () => respuestaJson(cuerpo, status);
}

function falla(error: unknown): Respuesta {
  return async () => {
    throw error;
  };
}

/** Fetch falso que enruta por URL exacta. Las URL sin ruta devuelven 404. */
function fetchPorUrl(rutas: Record<string, Respuesta>) {
  return vi.fn<typeof fetch>(async (url) => {
    const ruta = rutas[String(url)];
    if (!ruta) {
      return respuestaJson(leerFixture("no-encontrado.json"), 404);
    }
    return ruta();
  });
}

const sleepInmediato = async (): Promise<void> => {};

describe("sondearAts", () => {
  describe("orden de sondeo y parada al primer acierto", () => {
    it("prueba greenhouse, lever y ashby en ese orden cuando ninguno responde", async () => {
      const fetchImpl = fetchPorUrl({});

      await sondearAts([SLUG], { fetchImpl, sleep: sleepInmediato });

      expect(fetchImpl.mock.calls.map((c) => String(c[0]))).toEqual([
        URL_GREENHOUSE,
        URL_LEVER,
        URL_ASHBY,
      ]);
    });

    it("devuelve greenhouse y no hace mas peticiones si greenhouse responde", async () => {
      const fetchImpl = fetchPorUrl({
        [URL_GREENHOUSE]: devuelve(leerFixture("greenhouse-jobs.json")),
      });

      const resultado = await sondearAts([SLUG], { fetchImpl, sleep: sleepInmediato });

      expect(resultado).toEqual({
        ats: "greenhouse",
        slug: SLUG,
        urlEmpleo: "https://boards.greenhouse.io/acme-ejemplo",
      });
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    });

    it("devuelve lever cuando greenhouse no responde y lever si", async () => {
      const fetchImpl = fetchPorUrl({
        [URL_LEVER]: devuelve(leerFixture("lever-postings.json")),
      });

      const resultado = await sondearAts([SLUG], { fetchImpl, sleep: sleepInmediato });

      expect(resultado).toEqual({
        ats: "lever",
        slug: SLUG,
        urlEmpleo: "https://jobs.lever.co/acme-ejemplo",
      });
      expect(fetchImpl).toHaveBeenCalledTimes(2);
    });

    it("devuelve ashby cuando greenhouse y lever no responden", async () => {
      const fetchImpl = fetchPorUrl({
        [URL_ASHBY]: devuelve(leerFixture("ashby-job-board.json")),
      });

      const resultado = await sondearAts([SLUG], { fetchImpl, sleep: sleepInmediato });

      expect(resultado).toEqual({
        ats: "ashby",
        slug: SLUG,
        urlEmpleo: "https://jobs.ashbyhq.com/acme-ejemplo",
      });
      expect(fetchImpl).toHaveBeenCalledTimes(3);
    });

    it("ashby con jobs vacio sigue siendo una respuesta valida", async () => {
      const fetchImpl = fetchPorUrl({
        [URL_ASHBY]: devuelve('{"apiVersion":"1","jobs":[]}'),
      });

      const resultado = await sondearAts([SLUG], { fetchImpl, sleep: sleepInmediato });

      expect(resultado?.ats).toBe("ashby");
    });
  });

  describe("validacion de la forma de la respuesta", () => {
    it("greenhouse sin array jobs no cuenta como acierto y sigue con lever", async () => {
      const fetchImpl = fetchPorUrl({
        [URL_GREENHOUSE]: devuelve(leerFixture("otro-formato.json")),
        [URL_LEVER]: devuelve(leerFixture("lever-postings.json")),
      });

      const resultado = await sondearAts([SLUG], { fetchImpl, sleep: sleepInmediato });

      expect(resultado?.ats).toBe("lever");
    });

    it("lever con un objeto en lugar de array no cuenta como acierto", async () => {
      const fetchImpl = fetchPorUrl({
        [URL_LEVER]: devuelve(leerFixture("otro-formato.json")),
        [URL_ASHBY]: devuelve(leerFixture("ashby-job-board.json")),
      });

      const resultado = await sondearAts([SLUG], { fetchImpl, sleep: sleepInmediato });

      expect(resultado?.ats).toBe("ashby");
    });

    it("una respuesta 200 que no es JSON no cuenta como acierto", async () => {
      const fetchImpl = fetchPorUrl({
        [URL_GREENHOUSE]: async () => new Response("<html>mantenimiento</html>", { status: 200 }),
        [URL_LEVER]: devuelve(leerFixture("lever-postings.json")),
      });

      const resultado = await sondearAts([SLUG], { fetchImpl, sleep: sleepInmediato });

      expect(resultado?.ats).toBe("lever");
    });
  });

  describe("errores de cada peticion", () => {
    it("un 404 en greenhouse pasa a lever sin lanzar", async () => {
      const fetchImpl = fetchPorUrl({
        [URL_GREENHOUSE]: devuelve(leerFixture("no-encontrado.json"), 404),
        [URL_LEVER]: devuelve(leerFixture("lever-postings.json")),
      });

      const resultado = await sondearAts([SLUG], { fetchImpl, sleep: sleepInmediato });

      expect(resultado?.ats).toBe("lever");
    });

    it("un 500 no se reintenta y pasa al siguiente ATS", async () => {
      const fetchImpl = fetchPorUrl({
        [URL_GREENHOUSE]: devuelve("", 500),
        [URL_ASHBY]: devuelve(leerFixture("ashby-job-board.json")),
      });

      const resultado = await sondearAts([SLUG], { fetchImpl, sleep: sleepInmediato });

      expect(resultado?.ats).toBe("ashby");
      expect(fetchImpl.mock.calls.filter((c) => String(c[0]) === URL_GREENHOUSE)).toHaveLength(1);
    });

    it("un 403 pasa al siguiente ATS sin lanzar", async () => {
      const fetchImpl = fetchPorUrl({
        [URL_GREENHOUSE]: devuelve("{}", 403),
        [URL_LEVER]: devuelve(leerFixture("lever-postings.json")),
      });

      const resultado = await sondearAts([SLUG], { fetchImpl, sleep: sleepInmediato });

      expect(resultado?.ats).toBe("lever");
    });

    it("un fallo de red pasa al siguiente ATS sin lanzar", async () => {
      const fetchImpl = fetchPorUrl({
        [URL_GREENHOUSE]: falla(new TypeError("fetch failed")),
        [URL_LEVER]: devuelve(leerFixture("lever-postings.json")),
      });

      const resultado = await sondearAts([SLUG], { fetchImpl, sleep: sleepInmediato });

      expect(resultado?.ats).toBe("lever");
    });

    it("un tiempo de espera agotado pasa al siguiente ATS sin lanzar", async () => {
      const fetchImpl = fetchPorUrl({
        [URL_GREENHOUSE]: falla(new DOMException("The operation timed out.", "TimeoutError")),
        [URL_ASHBY]: devuelve(leerFixture("ashby-job-board.json")),
      });

      const resultado = await sondearAts([SLUG], { fetchImpl, sleep: sleepInmediato });

      expect(resultado?.ats).toBe("ashby");
    });

    it("devuelve null cuando todos los ATS fallan, sin lanzar", async () => {
      const fetchImpl = fetchPorUrl({
        [URL_GREENHOUSE]: falla(new TypeError("fetch failed")),
        [URL_LEVER]: devuelve("", 503),
        [URL_ASHBY]: devuelve("{}", 403),
      });

      const resultado = await sondearAts([SLUG], { fetchImpl, sleep: sleepInmediato });

      expect(resultado).toBeNull();
    });
  });

  describe("varios slugs", () => {
    it("prueba los slugs en orden y se detiene al primer acierto", async () => {
      const fetchImpl = fetchPorUrl({
        "https://boards-api.greenhouse.io/v1/boards/segundo-ejemplo/jobs": devuelve(
          leerFixture("greenhouse-jobs.json"),
        ),
      });

      const resultado = await sondearAts(["primero-ejemplo", "segundo-ejemplo"], {
        fetchImpl,
        sleep: sleepInmediato,
      });

      expect(resultado).toEqual({
        ats: "greenhouse",
        slug: "segundo-ejemplo",
        urlEmpleo: "https://boards.greenhouse.io/segundo-ejemplo",
      });
      expect(fetchImpl.mock.calls.map((c) => String(c[0]))).toEqual([
        "https://boards-api.greenhouse.io/v1/boards/primero-ejemplo/jobs",
        "https://api.lever.co/v0/postings/primero-ejemplo?mode=json",
        "https://api.ashbyhq.com/posting-api/job-board/primero-ejemplo",
        "https://boards-api.greenhouse.io/v1/boards/segundo-ejemplo/jobs",
      ]);
    });

    it("no hace peticiones para el segundo slug si el primero acierta", async () => {
      const fetchImpl = fetchPorUrl({
        "https://boards-api.greenhouse.io/v1/boards/primero-ejemplo/jobs": devuelve(
          leerFixture("greenhouse-jobs.json"),
        ),
      });

      await sondearAts(["primero-ejemplo", "segundo-ejemplo"], {
        fetchImpl,
        sleep: sleepInmediato,
      });

      expect(fetchImpl).toHaveBeenCalledTimes(1);
    });

    it("sin slugs devuelve null sin peticiones", async () => {
      const fetchImpl = fetchPorUrl({});

      const resultado = await sondearAts([], { fetchImpl, sleep: sleepInmediato });

      expect(resultado).toBeNull();
      expect(fetchImpl).not.toHaveBeenCalled();
    });
  });

  describe("peticion HTTP", () => {
    it("codifica el slug con encodeURIComponent", async () => {
      const fetchImpl = fetchPorUrl({});

      await sondearAts(["acme/ejemplo"], { fetchImpl, sleep: sleepInmediato });

      expect(fetchImpl.mock.calls[0]?.[0]).toBe(
        "https://boards-api.greenhouse.io/v1/boards/acme%2Fejemplo/jobs",
      );
    });

    it("envia la cabecera User-Agent de descubrimiento en cada peticion", async () => {
      const fetchImpl = fetchPorUrl({});

      await sondearAts([SLUG], { fetchImpl, sleep: sleepInmediato });

      expect(fetchImpl).toHaveBeenCalledTimes(3);
      for (const [, init] of fetchImpl.mock.calls) {
        expect(new Headers(init?.headers).get("User-Agent")).toBe(USER_AGENT_DESCUBRIMIENTO);
      }
    });
  });

  describe("esperas entre peticiones", () => {
    it("no espera antes de la primera y espera entre peticiones consecutivas", async () => {
      const eventos: string[] = [];
      const fetchImpl = vi.fn<typeof fetch>(async (url) => {
        eventos.push(`fetch ${String(url)}`);
        return respuestaJson(leerFixture("no-encontrado.json"), 404);
      });
      const sleep = vi.fn(async (ms: number) => {
        eventos.push(`sleep ${ms}`);
      });

      await sondearAts([SLUG], { fetchImpl, sleep, esperaEntrePeticionesMs: 500 });

      expect(eventos).toEqual([
        `fetch ${URL_GREENHOUSE}`,
        "sleep 500",
        `fetch ${URL_LEVER}`,
        "sleep 500",
        `fetch ${URL_ASHBY}`,
      ]);
    });

    it("espera tambien entre slugs distintos", async () => {
      const eventos: string[] = [];
      const fetchImpl = vi.fn<typeof fetch>(async (url) => {
        eventos.push(`fetch ${String(url)}`);
        return respuestaJson(leerFixture("no-encontrado.json"), 404);
      });
      const sleep = vi.fn(async (ms: number) => {
        eventos.push(`sleep ${ms}`);
      });

      await sondearAts(["uno-ejemplo", "dos-ejemplo"], {
        fetchImpl,
        sleep,
        esperaEntrePeticionesMs: 300,
      });

      expect(eventos[0]).toBe(
        "fetch https://boards-api.greenhouse.io/v1/boards/uno-ejemplo/jobs",
      );
      expect(eventos[1]).toBe("sleep 300");
      expect(eventos[5]).toBe("sleep 300");
      expect(eventos[6]).toBe(
        "fetch https://boards-api.greenhouse.io/v1/boards/dos-ejemplo/jobs",
      );
    });

    it("por defecto espera 1000 ms entre peticiones", async () => {
      const fetchImpl = fetchPorUrl({});
      const sleep = vi.fn(sleepInmediato);

      await sondearAts([SLUG], { fetchImpl, sleep });

      expect(sleep).toHaveBeenCalledTimes(2);
      expect(sleep).toHaveBeenNthCalledWith(1, 1000);
      expect(sleep).toHaveBeenNthCalledWith(2, 1000);
    });

    it("no llama a sleep si solo hay una peticion", async () => {
      const fetchImpl = fetchPorUrl({
        [URL_GREENHOUSE]: devuelve(leerFixture("greenhouse-jobs.json")),
      });
      const sleep = vi.fn(sleepInmediato);

      await sondearAts([SLUG], { fetchImpl, sleep });

      expect(sleep).not.toHaveBeenCalled();
    });
  });
});
