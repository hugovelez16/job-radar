import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { describe, it, expect } from "vitest";
import { leerSemillas } from "../src/semillas.js";
import { conectores } from "../src/conectores.js";

const PERFIL = parse(
  readFileSync(new URL("../../../config/perfil.yaml", import.meta.url), "utf8"),
) as Record<string, unknown>;

const ESPERADAS = [
  {
    nombre: "Real-Time Innovations (RTI)",
    ats: "greenhouse",
    atsSlug: "rti",
    urlEmpleo: "https://job-boards.greenhouse.io/rti",
  },
  {
    nombre: "Ebury",
    ats: "greenhouse",
    atsSlug: "ebury",
    urlEmpleo: "https://job-boards.eu.greenhouse.io/ebury",
  },
  {
    nombre: "Elastic",
    ats: "greenhouse",
    atsSlug: "elastic",
    urlEmpleo: "https://jobs.elastic.co/jobs/engineering",
  },
  {
    nombre: "LeoVegas Group",
    ats: "ashby",
    atsSlug: "leovegasgroup",
    urlEmpleo: "https://jobs.ashbyhq.com/leovegasgroup",
  },
  {
    nombre: "Telefonica",
    ats: "successfactors",
    atsSlug: "jobs.telefonica.com",
    urlEmpleo: "https://jobs.telefonica.com",
  },
];

describe("semillas de empresas de producto halladas en LinkedIn (#238)", () => {
  const semillas = leerSemillas(PERFIL);

  for (const esperada of ESPERADAS) {
    it(`${esperada.nombre} esta sembrada con ATS y conector`, () => {
      const encontrada = semillas.find((s) => s.nombre === esperada.nombre);
      expect(encontrada).toEqual(esperada);
      expect(conectores[encontrada?.ats ?? ""]).toBeDefined();
    });
  }

  it("no hay nombres de semilla repetidos", () => {
    const nombres = semillas.map((s) => s.nombre.toLowerCase());
    expect(new Set(nombres).size).toBe(nombres.length);
  });
});
