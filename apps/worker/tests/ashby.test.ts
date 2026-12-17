import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import { fetchAshby } from "../src/connectors/ashby.js";
import {
  BoardNoEncontradoError,
  RespuestaInvalidaError,
} from "../src/connectors/greenhouse.js";
import { HttpError, RedError } from "../src/http.js";

const NAME = "acme-ejemplo";
const URL_ESPERADA = `https://api.ashbyhq.com/posting-api/job-board/${NAME}?includeCompensation=true`;
const ID_ANUAL = "5b1e7c20-2d3f-4a6b-8c9d-0e1f2a3b4c01";
const ID_MENSUAL = "5b1e7c20-2d3f-4a6b-8c9d-0e1f2a3b4c02";
const ID_SIN_COMPENSACION = "5b1e7c20-2d3f-4a6b-8c9d-0e1f2a3b4c03";

function leerFixture(nombre: string): string {
  return readFileSync(new URL(`./fixtures/ashby/${nombre}`, import.meta.url), "utf8");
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

type Registro = Record<string, unknown>;

function jobBoardModificado(modificar: (jobs: Registro[]) => void): string {
  const datos = JSON.parse(leerFixture("job-board.json")) as { apiVersion: string; jobs: Registro[] };
  modificar(datos.jobs);
  return JSON.stringify(datos);
}

function jobBoardCon(jobs: Registro[]): string {
  return JSON.stringify({ apiVersion: "1", jobs });
}

const sleepInmediato = async (): Promise<void> => {};

describe("fetchAshby", () => {
  describe("caso feliz", () => {
    it("devuelve una oferta por cada job listado y descarta los no listados", async () => {
      const fetchImpl = fetchQueDevuelve(leerFixture("job-board.json"));

      const ofertas = await fetchAshby(NAME, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas).toHaveLength(3);
      expect(ofertas.map((o) => o.idExterno)).not.toContain(
        "5b1e7c20-2d3f-4a6b-8c9d-0e1f2a3b4c04",
      );
    });

    it("mapea los campos de la oferta completa", async () => {
      const fetchImpl = fetchQueDevuelve(leerFixture("job-board.json"));

      const [oferta] = await fetchAshby(NAME, { fetchImpl, sleep: sleepInmediato });

      expect(oferta).toMatchObject({
        ats: "ashby",
        slug: NAME,
        idExterno: ID_ANUAL,
        titulo: "Ingeniero/a de datos",
        ubicacion: "Madrid",
        url: `https://jobs.ashbyhq.com/acme-ejemplo/${ID_ANUAL}`,
        texto: "Construir pipelines de datos para producto. Python y SQL.",
      });
    });

    it("convierte publishedAt en Date", async () => {
      const fetchImpl = fetchQueDevuelve(leerFixture("job-board.json"));

      const [oferta] = await fetchAshby(NAME, { fetchImpl, sleep: sleepInmediato });

      expect(oferta?.fechaPublicacion).toEqual(new Date("2026-02-15T10:00:00.000Z"));
    });

    it("forma el sueldo anual con periodo ano a partir del componente Salary", async () => {
      const fetchImpl = fetchQueDevuelve(leerFixture("job-board.json"));

      const [oferta] = await fetchAshby(NAME, { fetchImpl, sleep: sleepInmediato });

      expect(oferta?.sueldo).toBe("50000-70000 EUR/ano");
    });

    it("forma el sueldo mensual con periodo mes", async () => {
      const fetchImpl = fetchQueDevuelve(leerFixture("job-board.json"));

      const ofertas = await fetchAshby(NAME, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas[1]?.idExterno).toBe(ID_MENSUAL);
      expect(ofertas[1]?.sueldo).toBe("4000-5000 EUR/mes");
    });
  });

  describe("campos ausentes", () => {
    it("deja sueldo indefinido cuando el job no tiene compensation", async () => {
      const fetchImpl = fetchQueDevuelve(leerFixture("job-board.json"));

      const ofertas = await fetchAshby(NAME, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas[2]?.idExterno).toBe(ID_SIN_COMPENSACION);
      expect(ofertas[2]?.sueldo).toBeUndefined();
    });

    it("deja sueldo indefinido cuando no hay componente Salary", async () => {
      const fetchImpl = fetchQueDevuelve(
        jobBoardCon([
          {
            id: ID_ANUAL,
            title: "Ingeniero/a de datos",
            jobUrl: `https://jobs.ashbyhq.com/acme-ejemplo/${ID_ANUAL}`,
            descriptionPlain: "Texto.",
            isListed: true,
            compensation: {
              compensationTierSummary: "0.1 - 0.2 %",
              summaryComponents: [
                { compensationType: "EquityPercentage", interval: "0-PERIOD", minValue: 0.1, maxValue: 0.2, currencyCode: null },
              ],
            },
          },
        ]),
      );

      const [oferta] = await fetchAshby(NAME, { fetchImpl, sleep: sleepInmediato });

      expect(oferta?.sueldo).toBeUndefined();
    });

    it("deja sueldo indefinido cuando el componente Salary no tiene maxValue", async () => {
      const fetchImpl = fetchQueDevuelve(
        jobBoardModificado((jobs) => {
          jobs[0] = {
            ...jobs[0],
            compensation: {
              summaryComponents: [
                { compensationType: "Salary", interval: "1 YEAR", currencyCode: "EUR", minValue: 50000 },
              ],
            },
          };
        }),
      );

      const [oferta] = await fetchAshby(NAME, { fetchImpl, sleep: sleepInmediato });

      expect(oferta?.sueldo).toBeUndefined();
    });

    it("omite el periodo cuando el intervalo no se reconoce", async () => {
      const fetchImpl = fetchQueDevuelve(
        jobBoardModificado((jobs) => {
          jobs[0] = {
            ...jobs[0],
            compensation: {
              summaryComponents: [
                { compensationType: "Salary", interval: "1 WEEK", currencyCode: "EUR", minValue: 1000, maxValue: 1200 },
              ],
            },
          };
        }),
      );

      const [oferta] = await fetchAshby(NAME, { fetchImpl, sleep: sleepInmediato });

      expect(oferta?.sueldo).toBe("1000-1200 EUR");
    });

    it.each([
      ["1 HOUR", "hora"],
      ["1 DAY", "dia"],
    ])("traduce el intervalo %s al periodo %s", async (intervalo, periodo) => {
      const fetchImpl = fetchQueDevuelve(
        jobBoardModificado((jobs) => {
          jobs[0] = {
            ...jobs[0],
            compensation: {
              summaryComponents: [
                { compensationType: "Salary", interval: intervalo, currencyCode: "EUR", minValue: 20, maxValue: 30 },
              ],
            },
          };
        }),
      );

      const [oferta] = await fetchAshby(NAME, { fetchImpl, sleep: sleepInmediato });

      expect(oferta?.sueldo).toBe(`20-30 EUR/${periodo}`);
    });

    it("usa descriptionHtml convertido a texto cuando falta descriptionPlain", async () => {
      const fetchImpl = fetchQueDevuelve(leerFixture("job-board.json"));

      const ofertas = await fetchAshby(NAME, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas[2]?.idExterno).toBe(ID_SIN_COMPENSACION);
      expect(ofertas[2]?.texto).toBe(
        "Coordinacion de operaciones & procesos. Gestion de proveedores",
      );
    });

    it("deja fechaPublicacion indefinida cuando falta publishedAt", async () => {
      const fetchImpl = fetchQueDevuelve(
        jobBoardModificado((jobs) => {
          delete jobs[1]?.publishedAt;
        }),
      );

      const ofertas = await fetchAshby(NAME, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas[1]?.fechaPublicacion).toBeUndefined();
    });

    it("usa cadena vacia en ubicacion cuando falta location", async () => {
      const fetchImpl = fetchQueDevuelve(
        jobBoardModificado((jobs) => {
          delete jobs[0]?.location;
        }),
      );

      const [oferta] = await fetchAshby(NAME, { fetchImpl, sleep: sleepInmediato });

      expect(oferta?.ubicacion).toBe("");
    });

    it("devuelve lista vacia cuando el board no tiene jobs", async () => {
      const fetchImpl = fetchQueDevuelve('{"apiVersion":"1","jobs":[]}');

      const ofertas = await fetchAshby(NAME, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas).toEqual([]);
    });
  });

  describe("peticion HTTP", () => {
    it("llama exactamente a la URL del job board con includeCompensation", async () => {
      const fetchImpl = fetchQueDevuelve(leerFixture("job-board.json"));

      await fetchAshby(NAME, { fetchImpl, sleep: sleepInmediato });

      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect(fetchImpl.mock.calls[0]?.[0]).toBe(URL_ESPERADA);
    });

    it("envia una cabecera User-Agent identificable", async () => {
      const fetchImpl = fetchQueDevuelve(leerFixture("job-board.json"));

      await fetchAshby(NAME, { fetchImpl, sleep: sleepInmediato });

      const init = fetchImpl.mock.calls[0]?.[1];
      const userAgent = new Headers(init?.headers).get("User-Agent");
      expect(userAgent).toBeTruthy();
      expect(userAgent).toContain("job-radar");
    });

    it("reintenta un 500 y recupera la respuesta en el siguiente intento", async () => {
      const fetchImpl = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(respuestaJson("", 500))
        .mockResolvedValueOnce(respuestaJson(leerFixture("job-board.json")));

      const ofertas = await fetchAshby(NAME, { fetchImpl, sleep: sleepInmediato });

      expect(fetchImpl).toHaveBeenCalledTimes(2);
      expect(ofertas).toHaveLength(3);
    });

    it("tiempo de espera agotado en cada intento se propaga como RedError", async () => {
      const fetchImpl = vi.fn<typeof fetch>(
        (_url, init) =>
          new Promise<Response>((_resolver, rechazar) => {
            const senal = init?.signal;
            senal?.addEventListener("abort", () => rechazar(senal?.reason));
          }),
      );

      await expect(
        fetchAshby(NAME, { fetchImpl, sleep: sleepInmediato, timeoutMs: 20, maxReintentos: 0 }),
      ).rejects.toBeInstanceOf(RedError);
    });
  });

  describe("errores", () => {
    it("404 se convierte en BoardNoEncontradoError con el nombre del board", async () => {
      const fetchImpl = fetchQueDevuelve(leerFixture("no-encontrado.json"), 404);

      const error = await fetchAshby(NAME, { fetchImpl, sleep: sleepInmediato }).catch(
        (e: unknown) => e,
      );

      expect(error).toBeInstanceOf(BoardNoEncontradoError);
      expect((error as BoardNoEncontradoError).slug).toBe(NAME);
    });

    it("respuesta sin array jobs lanza RespuestaInvalidaError", async () => {
      const fetchImpl = fetchQueDevuelve(leerFixture("invalido.json"));

      await expect(
        fetchAshby(NAME, { fetchImpl, sleep: sleepInmediato }),
      ).rejects.toBeInstanceOf(RespuestaInvalidaError);
    });

    it.each(["id", "title", "jobUrl"])(
      "job sin %s lanza RespuestaInvalidaError",
      async (campo) => {
        const fetchImpl = fetchQueDevuelve(
          jobBoardModificado((jobs) => {
            delete jobs[0]?.[campo];
          }),
        );

        await expect(
          fetchAshby(NAME, { fetchImpl, sleep: sleepInmediato }),
        ).rejects.toBeInstanceOf(RespuestaInvalidaError);
      },
    );

    it("un 500 persistente se propaga como RedError tras los reintentos", async () => {
      const fetchImpl = fetchQueDevuelve("", 500);

      await expect(
        fetchAshby(NAME, { fetchImpl, sleep: sleepInmediato }),
      ).rejects.toBeInstanceOf(RedError);
      expect(fetchImpl).toHaveBeenCalledTimes(4);
    });

    it("un 403 se propaga como HttpError sin reintentar y no como BoardNoEncontradoError", async () => {
      const fetchImpl = fetchQueDevuelve("{}", 403);

      const error = await fetchAshby(NAME, { fetchImpl, sleep: sleepInmediato }).catch(
        (e: unknown) => e,
      );

      expect(error).toBeInstanceOf(HttpError);
      expect(error).not.toBeInstanceOf(BoardNoEncontradoError);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    });
  });
});
