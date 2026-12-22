import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchFactorialConOmitidas } from "../src/connectors/factorial.js";
import { fetchOracleHcmConOmitidas } from "../src/connectors/oracle-hcm.js";
import { fetchSmartRecruitersConOmitidas } from "../src/connectors/smartrecruiters.js";
import { fetchSuccessFactorsConOmitidas } from "../src/connectors/successfactors.js";
import { fetchTeamtailor } from "../src/connectors/teamtailor.js";
import { fetchWorkdayConOmitidas } from "../src/connectors/workday.js";
import { buscarEmpresasHimalayas } from "../src/discovery/himalayas.js";
import { sondearAts } from "../src/discovery/sondear-ats.js";
import { ApagadoError, fetchJson, registrarSenalApagado } from "../src/http.js";

const URL_PRUEBA = "https://example.invalid/v1/recurso";

function preparar(): AbortController {
  const controlador = new AbortController();
  registrarSenalApagado(controlador.signal);
  return controlador;
}

// Responde siempre lo mismo y aborta la senal poco despues de la primera peticion, cuando el
// llamador ya esta en una espera (entre paginas o reintentos).
function fetchQueAborta(controlador: AbortController, cuerpo: string, status = 200) {
  return vi.fn<typeof fetch>(async () => {
    setTimeout(() => controlador.abort(), 10);
    return new Response(cuerpo, { status });
  });
}

function fixture(ruta: string): string {
  return readFileSync(new URL(`./fixtures/${ruta}`, import.meta.url), "utf8");
}

afterEach(() => {
  registrarSenalApagado(undefined);
});

describe("capa HTTP durante el apagado", () => {
  it("con la senal abortada no pide nada", async () => {
    preparar().abort();
    const fetchImpl = vi.fn<typeof fetch>();

    await expect(fetchJson(URL_PRUEBA, { fetchImpl })).rejects.toBeInstanceOf(ApagadoError);

    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("cancela la peticion en vuelo y no la reintenta", async () => {
    const controlador = preparar();
    const fetchImpl = vi.fn<typeof fetch>(
      (_url, init) =>
        new Promise((_resolver, rechazar) => {
          init?.signal?.addEventListener("abort", () => rechazar(new Error("abortada")));
          setTimeout(() => controlador.abort(), 10);
        }),
    );

    await expect(fetchJson(URL_PRUEBA, { fetchImpl })).rejects.toBeInstanceOf(ApagadoError);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("corta la espera entre reintentos", async () => {
    const fetchImpl = fetchQueAborta(preparar(), "error", 503);

    await expect(
      fetchJson(URL_PRUEBA, { fetchImpl, esperaBaseMs: 60_000 }),
    ).rejects.toBeInstanceOf(ApagadoError);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

describe("conectores abandonados por el apagado", () => {
  const pausaMs = 60_000;
  const casos: [string, string, (fetchImpl: typeof fetch) => Promise<unknown>][] = [
    [
      "workday",
      fixture("workday/listado.json"),
      (fetchImpl) =>
        fetchWorkdayConOmitidas("acme.wd3/ExternalCareers", { fetchImpl, pausaMs }),
    ],
    [
      "smartrecruiters",
      fixture("smartrecruiters/listado.json"),
      (fetchImpl) => fetchSmartRecruitersConOmitidas("acme", { fetchImpl, pausaMs }),
    ],
    [
      "oracle-hcm",
      fixture("oracle-hcm/listado.json"),
      (fetchImpl) =>
        fetchOracleHcmConOmitidas("acme.fa.em2.oraclecloud.com/CX_1", { fetchImpl, pausaMs }),
    ],
    [
      "successfactors",
      "",
      (fetchImpl) => fetchSuccessFactorsConOmitidas("jobs.acme.example", { fetchImpl, pausaMs }),
    ],
    ["factorial", "", (fetchImpl) => fetchFactorialConOmitidas("acme", { fetchImpl, pausaMs })],
    [
      "teamtailor",
      "",
      (fetchImpl) => fetchTeamtailor("careers.acme.example", { fetchImpl, pausaMs }),
    ],
  ];

  it.each(casos)("%s: corta la pausa y no vuelve a pedir", async (_nombre, cuerpo, ejecutar) => {
    const fetchImpl = fetchQueAborta(preparar(), cuerpo);

    await expect(ejecutar(fetchImpl)).rejects.toBeInstanceOf(ApagadoError);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("himalayas no busca el termino siguiente", async () => {
    const fetchImpl = fetchQueAborta(preparar(), JSON.stringify({ jobs: [] }));

    await expect(
      buscarEmpresasHimalayas(["uno", "dos"], { fetchImpl, esperaEntrePeticionesMs: 60_000 }),
    ).rejects.toBeInstanceOf(ApagadoError);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("sondearAts no prueba el ATS siguiente", async () => {
    const fetchImpl = fetchQueAborta(preparar(), "no", 404);

    await expect(
      sondearAts(["acme", "acme-dos"], { fetchImpl, esperaEntrePeticionesMs: 60_000 }),
    ).rejects.toBeInstanceOf(ApagadoError);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
