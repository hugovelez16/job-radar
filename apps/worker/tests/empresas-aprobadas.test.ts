import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { describe, it, expect, vi } from "vitest";
import { fetchWorkday } from "../src/connectors/workday.js";
import { leerSemillas } from "../src/semillas.js";
import { conectores } from "../src/conectores.js";

const PERFIL = parse(
  readFileSync(new URL("../../../config/perfil.yaml", import.meta.url), "utf8"),
) as Record<string, unknown>;

const SLUG_BBVA = "bbva.wd3/BBVA";
const BASE_BBVA = "https://bbva.wd3.myworkdayjobs.com/wday/cxs/bbva/BBVA";
const RUTA = "/job/28050-MADRID-Madrid/Ingeniero-de-datos_JR000001";

describe("configuracion de las empresas aprobadas sin ATS (#125)", () => {
  it("BBVA queda sembrada con Workday y su slug actual", () => {
    const bbva = leerSemillas(PERFIL).find((s) => s.nombre === "BBVA");
    expect(bbva).toEqual({
      nombre: "BBVA",
      ats: "workday",
      atsSlug: SLUG_BBVA,
      urlEmpleo: "https://bbva.wd3.myworkdayjobs.com/BBVA",
    });
    expect(conectores[bbva?.ats ?? ""]).toBeDefined();
  });

  it("las empresas sin API publica legible siguen sin ATS (sin conector, motivo en docs)", () => {
    const semillas = leerSemillas(PERFIL);
    for (const nombre of ["Kyndryl", "Trevenque"]) {
      const semilla = semillas.find((s) => s.nombre === nombre);
      expect(semilla, nombre).toBeDefined();
      expect(semilla?.ats, nombre).toBeNull();
    }
  });

  it("T-Systems queda sembrada con SmartRecruiters y su slug actual", () => {
    const tSystems = leerSemillas(PERFIL).find((s) => s.nombre === "T-Systems");
    expect(tSystems).toEqual({
      nombre: "T-Systems",
      ats: "smartrecruiters",
      atsSlug: "T-SystemsIberia",
      urlEmpleo: "https://careers.smartrecruiters.com/T-SystemsIberia",
    });
    expect(conectores[tSystems?.ats ?? ""]).toBeDefined();
  });

  it("fetchWorkday recoge ofertas de bbva.wd3/BBVA con respuestas grabadas", async () => {
    const peticiones: string[] = [];
    const fetchFalso = vi.fn<typeof fetch>(async (url, init) => {
      peticiones.push(`${init?.method ?? "GET"} ${String(url)}`);
      if (String(url) === `${BASE_BBVA}/jobs`) {
        return new Response(
          JSON.stringify({
            total: 1,
            jobPostings: [
              {
                title: "Ingeniero de datos",
                externalPath: RUTA,
                locationsText: "28050, MADRID, Madrid",
                remoteType: "Hybrid",
                bulletFields: ["JR000001"],
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (String(url) === `${BASE_BBVA}${RUTA}`) {
        return new Response(
          JSON.stringify({
            jobPostingInfo: {
              title: "Ingeniero de datos",
              jobDescription: "<p>Texto de prueba</p>",
              location: "MADRID, Madrid",
              startDate: "2026-12-17",
              externalUrl: `https://bbva.wd3.myworkdayjobs.com/en-US/BBVA${RUTA}`,
              jobReqId: "JR000001",
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("{}", { status: 418 });
    });

    const ofertas = await fetchWorkday(SLUG_BBVA, { fetchImpl: fetchFalso, sleep: async () => {} });

    expect(ofertas).toHaveLength(1);
    expect(ofertas[0]).toMatchObject({
      ats: "workday",
      slug: SLUG_BBVA,
      idExterno: "JR000001",
      titulo: "Ingeniero de datos",
    });
    expect(peticiones).toEqual([`POST ${BASE_BBVA}/jobs`, `GET ${BASE_BBVA}${RUTA}`]);
  });
});
