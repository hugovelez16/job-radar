import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import { fetchLever } from "../src/connectors/lever.js";
import {
  BoardNoEncontradoError,
  RespuestaInvalidaError,
} from "../src/connectors/greenhouse.js";
import { HttpError, RedError } from "../src/http.js";

const SLUG = "acme-ejemplo";
const URL_ESPERADA = `https://api.lever.co/v0/postings/${SLUG}?mode=json`;
const ID_CON_SALARIO = "3f9c2a10-1b7e-4d2a-9c11-0a1b2c3d4e01";
const ID_SIN_SALARIO = "3f9c2a10-1b7e-4d2a-9c11-0a1b2c3d4e02";
const ID_SOLO_HTML = "3f9c2a10-1b7e-4d2a-9c11-0a1b2c3d4e03";

function leerFixture(nombre: string): string {
  return readFileSync(new URL(`./fixtures/lever/${nombre}`, import.meta.url), "utf8");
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

function postingsModificados(modificar: (postings: Array<Record<string, unknown>>) => void): string {
  const postings = JSON.parse(leerFixture("postings.json")) as Array<Record<string, unknown>>;
  modificar(postings);
  return JSON.stringify(postings);
}

const sleepInmediato = async (): Promise<void> => {};

describe("fetchLever", () => {
  describe("caso feliz", () => {
    it("devuelve una oferta normalizada por cada posting de la respuesta", async () => {
      const fetchImpl = fetchQueDevuelve(leerFixture("postings.json"));

      const ofertas = await fetchLever(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas).toHaveLength(3);
    });

    it("mapea los campos de la oferta completa", async () => {
      const fetchImpl = fetchQueDevuelve(leerFixture("postings.json"));

      const [oferta] = await fetchLever(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(oferta).toMatchObject({
        ats: "lever",
        slug: SLUG,
        idExterno: ID_CON_SALARIO,
        titulo: "Ingeniero/a de backend",
        ubicacion: "Madrid",
        url: `https://jobs.lever.co/acme-ejemplo/${ID_CON_SALARIO}`,
        texto: "Somos acme-ejemplo, servicios para pymes. Stack: Python y SQL.",
      });
    });

    it("usa descriptionPlain como texto cuando existe", async () => {
      const fetchImpl = fetchQueDevuelve(leerFixture("postings.json"));

      const [oferta] = await fetchLever(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(oferta?.texto).toBe("Somos acme-ejemplo, servicios para pymes. Stack: Python y SQL.");
    });

    it("convierte createdAt (ms epoch) en Date", async () => {
      const fetchImpl = fetchQueDevuelve(leerFixture("postings.json"));

      const [oferta] = await fetchLever(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(oferta?.fechaPublicacion).toEqual(new Date("2026-01-01T00:00:00Z"));
    });

    it("forma el sueldo con minimo, maximo, moneda y periodo anual cuando hay salaryRange per-year-salary", async () => {
      const fetchImpl = fetchQueDevuelve(leerFixture("postings.json"));

      const [oferta] = await fetchLever(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(oferta?.sueldo).toBe("60000-80000 EUR/ano");
    });

    it.each([
      { interval: "per-month-salary", min: 1500, max: 2500, esperado: "1500-2500 EUR/mes" },
      { interval: "per-day-salary", min: 100, max: 200, esperado: "100-200 EUR/dia" },
      { interval: "per-hour-wage", min: 20, max: 30, esperado: "20-30 EUR/hora" },
    ])("forma el sueldo con periodo $esperado para interval $interval", async ({ interval, min, max, esperado }) => {
      const fetchImpl = fetchQueDevuelve(
        postingsModificados((postings) => {
          postings[0] = {
            ...postings[0],
            salaryRange: { min, max, currency: "EUR", interval },
          };
        }),
      );

      const [oferta] = await fetchLever(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(oferta?.sueldo).toBe(esperado);
    });
  });

  describe("campos ausentes", () => {
    it("deja sueldo indefinido cuando no hay salaryRange", async () => {
      const fetchImpl = fetchQueDevuelve(leerFixture("postings.json"));

      const ofertas = await fetchLever(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas[1]?.idExterno).toBe(ID_SIN_SALARIO);
      expect(ofertas[1]?.sueldo).toBeUndefined();
    });

    it("omite el periodo cuando interval es desconocido (per-week-salary)", async () => {
      const fetchImpl = fetchQueDevuelve(
        postingsModificados((postings) => {
          postings[0] = {
            ...postings[0],
            salaryRange: { min: 60000, max: 80000, currency: "EUR", interval: "per-week-salary" },
          };
        }),
      );

      const [oferta] = await fetchLever(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(oferta?.sueldo).toBe("60000-80000 EUR");
    });

    it("omite el periodo cuando salaryRange no trae interval", async () => {
      const fetchImpl = fetchQueDevuelve(
        postingsModificados((postings) => {
          postings[0] = {
            ...postings[0],
            salaryRange: { min: 60000, max: 80000, currency: "EUR" },
          };
        }),
      );

      const [oferta] = await fetchLever(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(oferta?.sueldo).toBe("60000-80000 EUR");
    });

    it("deja sueldo indefinido cuando salaryRange no tiene moneda", async () => {
      const fetchImpl = fetchQueDevuelve(
        postingsModificados((postings) => {
          postings[0] = {
            ...postings[0],
            salaryRange: { min: 60000, max: 80000, interval: "per-year-salary" },
          };
        }),
      );

      const [oferta] = await fetchLever(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(oferta?.sueldo).toBeUndefined();
    });

    it("deja sueldo indefinido cuando min o max no son numeros", async () => {
      const fetchImpl = fetchQueDevuelve(
        postingsModificados((postings) => {
          postings[0] = {
            ...postings[0],
            salaryRange: { min: "60000", max: 80000, currency: "EUR", interval: "per-year-salary" },
          };
        }),
      );

      const [oferta] = await fetchLever(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(oferta?.sueldo).toBeUndefined();
    });

    it("convierte description HTML en texto cuando falta descriptionPlain", async () => {
      const fetchImpl = fetchQueDevuelve(leerFixture("postings.json"));

      const ofertas = await fetchLever(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas[2]?.idExterno).toBe(ID_SOLO_HTML);
      expect(ofertas[2]?.texto).toBe(
        "Coordinacion de operaciones & procesos. Gestion de proveedores",
      );
    });

    it("el texto derivado de HTML no conserva etiquetas", async () => {
      const fetchImpl = fetchQueDevuelve(leerFixture("postings.json"));

      const ofertas = await fetchLever(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas[2]?.texto).not.toMatch(/[<>]/);
      expect(ofertas[2]?.texto).not.toContain("&amp;");
    });

    it("deja fechaPublicacion indefinida cuando falta createdAt", async () => {
      const fetchImpl = fetchQueDevuelve(
        postingsModificados((postings) => {
          delete postings[1]?.createdAt;
        }),
      );

      const ofertas = await fetchLever(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas[1]?.fechaPublicacion).toBeUndefined();
    });

    it("usa cadena vacia en ubicacion cuando falta categories.location", async () => {
      const fetchImpl = fetchQueDevuelve(
        postingsModificados((postings) => {
          postings[0] = { ...postings[0], categories: {} };
        }),
      );

      const [oferta] = await fetchLever(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(oferta?.ubicacion).toBe("");
    });

    it("devuelve lista vacia cuando el sitio no tiene postings", async () => {
      const fetchImpl = fetchQueDevuelve("[]");

      const ofertas = await fetchLever(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas).toEqual([]);
    });
  });

  describe("peticion HTTP", () => {
    it("llama exactamente a la URL de postings en modo json", async () => {
      const fetchImpl = fetchQueDevuelve(leerFixture("postings.json"));

      await fetchLever(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect(fetchImpl.mock.calls[0]?.[0]).toBe(URL_ESPERADA);
    });

    it("envia una cabecera User-Agent identificable", async () => {
      const fetchImpl = fetchQueDevuelve(leerFixture("postings.json"));

      await fetchLever(SLUG, { fetchImpl, sleep: sleepInmediato });

      const init = fetchImpl.mock.calls[0]?.[1];
      const userAgent = new Headers(init?.headers).get("User-Agent");
      expect(userAgent).toBeTruthy();
      expect(userAgent).toContain("job-radar");
    });

    it("reintenta un 500 y recupera la respuesta en el siguiente intento", async () => {
      const fetchImpl = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(respuestaJson("", 500))
        .mockResolvedValueOnce(respuestaJson(leerFixture("postings.json")));

      const ofertas = await fetchLever(SLUG, { fetchImpl, sleep: sleepInmediato });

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
        fetchLever(SLUG, { fetchImpl, sleep: sleepInmediato, timeoutMs: 20, maxReintentos: 0 }),
      ).rejects.toBeInstanceOf(RedError);
    });
  });

  describe("errores", () => {
    it("404 se convierte en BoardNoEncontradoError con el slug", async () => {
      const fetchImpl = fetchQueDevuelve(leerFixture("no-encontrado.json"), 404);

      const error = await fetchLever(SLUG, { fetchImpl, sleep: sleepInmediato }).catch(
        (e: unknown) => e,
      );

      expect(error).toBeInstanceOf(BoardNoEncontradoError);
      expect((error as BoardNoEncontradoError).slug).toBe(SLUG);
    });

    it("JSON que no es un array lanza RespuestaInvalidaError", async () => {
      const fetchImpl = fetchQueDevuelve(leerFixture("invalido.json"));

      await expect(
        fetchLever(SLUG, { fetchImpl, sleep: sleepInmediato }),
      ).rejects.toBeInstanceOf(RespuestaInvalidaError);
    });

    it.each(["id", "text", "hostedUrl"])(
      "posting sin %s lanza RespuestaInvalidaError",
      async (campo) => {
        const fetchImpl = fetchQueDevuelve(
          postingsModificados((postings) => {
            delete postings[0]?.[campo];
          }),
        );

        await expect(
          fetchLever(SLUG, { fetchImpl, sleep: sleepInmediato }),
        ).rejects.toBeInstanceOf(RespuestaInvalidaError);
      },
    );

    it("un 500 persistente se propaga como RedError tras los reintentos", async () => {
      const fetchImpl = fetchQueDevuelve("", 500);

      await expect(
        fetchLever(SLUG, { fetchImpl, sleep: sleepInmediato }),
      ).rejects.toBeInstanceOf(RedError);
      expect(fetchImpl).toHaveBeenCalledTimes(4);
    });

    it("un 403 se propaga como HttpError sin reintentar y no como BoardNoEncontradoError", async () => {
      const fetchImpl = fetchQueDevuelve("{}", 403);

      const error = await fetchLever(SLUG, { fetchImpl, sleep: sleepInmediato }).catch(
        (e: unknown) => e,
      );

      expect(error).toBeInstanceOf(HttpError);
      expect(error).not.toBeInstanceOf(BoardNoEncontradoError);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    });
  });
});
