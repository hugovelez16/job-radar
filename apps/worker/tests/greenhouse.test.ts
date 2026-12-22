import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import {
  fetchGreenhouse,
  BoardNoEncontradoError,
  RespuestaInvalidaError,
} from "../src/connectors/greenhouse.js";
import { CuerpoDemasiadoGrandeError, HttpError, RedError } from "../src/http.js";

const SLUG = "acme-ejemplo";
const URL_ESPERADA = `https://boards-api.greenhouse.io/v1/boards/${SLUG}/jobs?content=true`;
const MIB = 1024 * 1024;

function leerFixture(nombre: string): string {
  return readFileSync(new URL(`./fixtures/greenhouse/${nombre}`, import.meta.url), "utf8");
}

function respuestaJson(cuerpo: string, status = 200): Response {
  return new Response(cuerpo, {
    status,
    headers: { "content-type": "application/json" },
  });
}

function fetchQueDevuelve(cuerpo: string, status = 200) {
  return vi.fn<typeof fetch>(async () => respuestaJson(cuerpo, status));
}

const sleepInmediato = async (): Promise<void> => {};

/** Devuelve el fixture jobs.json con el content del primer job inflado hasta superar bytesObjetivo. */
function jobsConContenidoDe(bytesObjetivo: number): string {
  const datos = JSON.parse(leerFixture("jobs.json")) as { jobs: Array<Record<string, unknown>> };
  const job = datos.jobs[0];
  if (job === undefined) {
    throw new Error("el fixture jobs.json no tiene jobs");
  }
  const original = typeof job.content === "string" ? job.content : "";
  const relleno = "Texto de relleno para un board grande. ";
  job.content = `${original}<p>${relleno.repeat(Math.ceil(bytesObjetivo / relleno.length))}</p>`;
  return JSON.stringify(datos);
}

describe("fetchGreenhouse", () => {
  describe("caso feliz", () => {
    it("devuelve una oferta normalizada por cada job de la respuesta", async () => {
      const fetchImpl = fetchQueDevuelve(leerFixture("jobs.json"));

      const ofertas = await fetchGreenhouse(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas).toHaveLength(3);
    });

    it("mapea los campos de la oferta completa", async () => {
      const fetchImpl = fetchQueDevuelve(leerFixture("jobs.json"));

      const [oferta] = await fetchGreenhouse(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(oferta).toMatchObject({
        ats: "greenhouse",
        slug: SLUG,
        idExterno: "4001",
        titulo: "Ingeniero/a de backend",
        ubicacion: "Madrid",
        url: "https://boards.greenhouse.io/acme-ejemplo/jobs/4001",
      });
    });

    it("convierte el contenido HTML escapado en texto plano", async () => {
      const fetchImpl = fetchQueDevuelve(leerFixture("jobs.json"));

      const [oferta] = await fetchGreenhouse(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(oferta?.texto).toContain("Somos acme-ejemplo, productos & servicios para pymes.");
      expect(oferta?.texto).toContain("Python");
      expect(oferta?.texto).toContain("SQL");
      expect(oferta?.texto).toContain("Trabajo h\u00edbrido.");
    });

    it("el texto no conserva etiquetas, entidades ni espacios repetidos", async () => {
      const fetchImpl = fetchQueDevuelve(leerFixture("jobs.json"));

      const [oferta] = await fetchGreenhouse(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(oferta?.texto).not.toMatch(/[<>]/);
      expect(oferta?.texto).not.toContain("&lt;");
      expect(oferta?.texto).not.toContain("&amp;");
      expect(oferta?.texto).not.toContain("&iacute;");
      expect(oferta?.texto).not.toMatch(/\s{2,}/);
    });

    it("rellena sueldo a partir de pay_input_ranges cuando existe", async () => {
      const fetchImpl = fetchQueDevuelve(leerFixture("jobs.json"));

      const [oferta] = await fetchGreenhouse(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(oferta?.sueldo).toBe("50000-70000 EUR");
    });

    it("convierte first_published en Date cuando existe", async () => {
      const fetchImpl = fetchQueDevuelve(leerFixture("jobs.json"));

      const [oferta] = await fetchGreenhouse(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(oferta?.fechaPublicacion).toEqual(new Date("2026-03-10T09:00:00-04:00"));
    });
  });

  describe("campos ausentes", () => {
    it("deja sueldo indefinido cuando no hay pay_input_ranges", async () => {
      const fetchImpl = fetchQueDevuelve(leerFixture("jobs.json"));

      const [, sinSueldo] = await fetchGreenhouse(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(sinSueldo?.idExterno).toBe("4002");
      expect(sinSueldo?.sueldo).toBeUndefined();
    });

    it("deja sueldo indefinido cuando pay_input_ranges esta vacio", async () => {
      const fetchImpl = fetchQueDevuelve(leerFixture("jobs.json"));

      const ofertas = await fetchGreenhouse(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas[2]?.idExterno).toBe("4003");
      expect(ofertas[2]?.sueldo).toBeUndefined();
    });

    it("deja fechaPublicacion indefinida cuando falta first_published", async () => {
      const fetchImpl = fetchQueDevuelve(leerFixture("jobs.json"));

      const ofertas = await fetchGreenhouse(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas[2]?.fechaPublicacion).toBeUndefined();
    });

    it("usa cadena vacia en ubicacion cuando falta location.name", async () => {
      const datos = JSON.parse(leerFixture("jobs.json")) as {
        jobs: Array<Record<string, unknown>>;
      };
      delete datos.jobs[0]?.location;
      const fetchImpl = fetchQueDevuelve(JSON.stringify(datos));

      const [oferta] = await fetchGreenhouse(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(oferta?.ubicacion).toBe("");
    });

    it("devuelve lista vacia cuando el board no tiene ofertas", async () => {
      const fetchImpl = fetchQueDevuelve('{"jobs":[],"meta":{"total":0}}');

      const ofertas = await fetchGreenhouse(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas).toEqual([]);
    });
  });

  describe("peticion HTTP", () => {
    it("llama exactamente a la URL del board con content=true", async () => {
      const fetchImpl = fetchQueDevuelve(leerFixture("jobs.json"));

      await fetchGreenhouse(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect(fetchImpl.mock.calls[0]?.[0]).toBe(URL_ESPERADA);
    });

    it("codifica el slug en la URL", async () => {
      const fetchImpl = fetchQueDevuelve('{"jobs":[]}');

      await fetchGreenhouse("acme/ejemplo", { fetchImpl, sleep: sleepInmediato });

      expect(fetchImpl.mock.calls[0]?.[0]).toBe(
        "https://boards-api.greenhouse.io/v1/boards/acme%2Fejemplo/jobs?content=true",
      );
    });

    it("envia una cabecera User-Agent identificable", async () => {
      const fetchImpl = fetchQueDevuelve(leerFixture("jobs.json"));

      await fetchGreenhouse(SLUG, { fetchImpl, sleep: sleepInmediato });

      const init = fetchImpl.mock.calls[0]?.[1];
      const userAgent = new Headers(init?.headers).get("User-Agent");
      expect(userAgent).toBeTruthy();
      expect(userAgent).toContain("job-radar");
    });
  });

  describe("errores", () => {
    it("404 se convierte en BoardNoEncontradoError con el slug", async () => {
      const fetchImpl = fetchQueDevuelve(leerFixture("no-encontrado.json"), 404);

      const error = await fetchGreenhouse(SLUG, { fetchImpl, sleep: sleepInmediato }).catch(
        (e: unknown) => e,
      );

      expect(error).toBeInstanceOf(BoardNoEncontradoError);
      expect((error as BoardNoEncontradoError).slug).toBe(SLUG);
    });

    it("JSON sin array jobs lanza RespuestaInvalidaError", async () => {
      const fetchImpl = fetchQueDevuelve(leerFixture("invalido.json"));

      await expect(
        fetchGreenhouse(SLUG, { fetchImpl, sleep: sleepInmediato }),
      ).rejects.toBeInstanceOf(RespuestaInvalidaError);
    });

    it("un 500 persistente se propaga como RedError", async () => {
      const fetchImpl = fetchQueDevuelve("", 500);

      await expect(
        fetchGreenhouse(SLUG, { fetchImpl, sleep: sleepInmediato }),
      ).rejects.toBeInstanceOf(RedError);
    });

    it("un 403 se propaga como HttpError y no como BoardNoEncontradoError", async () => {
      const fetchImpl = fetchQueDevuelve("{}", 403);

      const error = await fetchGreenhouse(SLUG, { fetchImpl, sleep: sleepInmediato }).catch(
        (e: unknown) => e,
      );

      expect(error).toBeInstanceOf(HttpError);
      expect(error).not.toBeInstanceOf(BoardNoEncontradoError);
    });
  });

  describe("tamano de la respuesta", () => {
    it("un board de unos 10 MiB devuelve todas sus ofertas normalizadas", async () => {
      const cuerpo = jobsConContenidoDe(10 * MIB);
      expect(Buffer.byteLength(cuerpo)).toBeGreaterThan(5 * MIB);
      const fetchImpl = fetchQueDevuelve(cuerpo);

      const ofertas = await fetchGreenhouse(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas.map((oferta) => oferta.idExterno)).toEqual(["4001", "4002", "4003"]);
      expect(ofertas[0]?.texto).toContain("Somos acme-ejemplo");
      expect(ofertas[0]?.texto).toContain("Texto de relleno");
    });

    it("una respuesta de mas de 20 MiB lanza CuerpoDemasiadoGrandeError sin reintentar", async () => {
      const cuerpo = jobsConContenidoDe(21 * MIB);
      expect(Buffer.byteLength(cuerpo)).toBeGreaterThan(20 * MIB);
      const fetchImpl = fetchQueDevuelve(cuerpo);

      await expect(
        fetchGreenhouse(SLUG, { fetchImpl, sleep: sleepInmediato }),
      ).rejects.toBeInstanceOf(CuerpoDemasiadoGrandeError);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    });

    it("opts.maxBytes explicito se respeta: un tope pequeno lanza CuerpoDemasiadoGrandeError", async () => {
      const cuerpo = leerFixture("jobs.json");
      expect(Buffer.byteLength(cuerpo)).toBeGreaterThan(1024);
      const fetchImpl = fetchQueDevuelve(cuerpo);

      await expect(
        fetchGreenhouse(SLUG, { fetchImpl, sleep: sleepInmediato, maxBytes: 1024 }),
      ).rejects.toBeInstanceOf(CuerpoDemasiadoGrandeError);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    });
  });
});
