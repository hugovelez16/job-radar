import { describe, it, expect, vi } from "vitest";
import { fetchAshby } from "../src/connectors/ashby.js";
import { fetchLever } from "../src/connectors/lever.js";
import { ubicacionConModalidad } from "../src/connectors/modalidad.js";

const sleepInmediato = async (): Promise<void> => {};

function fetchQueDevuelve(cuerpo: unknown) {
  return vi.fn<typeof fetch>(
    async () =>
      new Response(JSON.stringify(cuerpo), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
  );
}

function postingLever(location: string | undefined, workplaceType?: string): Record<string, unknown> {
  return {
    id: "p1",
    text: "Ingeniero",
    hostedUrl: "https://jobs.lever.co/x/p1",
    categories: location === undefined ? {} : { location },
    ...(workplaceType === undefined ? {} : { workplaceType }),
  };
}

function jobAshby(location: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { id: "j1", title: "Ingeniero", jobUrl: "https://jobs.ashbyhq.com/x/j1", location, ...extra };
}

async function ubicacionLever(posting: Record<string, unknown>): Promise<string> {
  const fetchImpl = fetchQueDevuelve([posting]);
  const [oferta] = await fetchLever("x", { fetchImpl, sleep: sleepInmediato });
  return oferta?.ubicacion ?? "";
}

async function ubicacionAshby(job: Record<string, unknown>): Promise<string> {
  const fetchImpl = fetchQueDevuelve({ apiVersion: "1", jobs: [job] });
  const [oferta] = await fetchAshby("x", { fetchImpl, sleep: sleepInmediato });
  return oferta?.ubicacion ?? "";
}

describe("ubicacionConModalidad", () => {
  it("anade la modalidad del ATS cuando la ubicacion no la expresa", () => {
    expect(ubicacionConModalidad("Granada", "remote")).toBe("Granada (remoto)");
    expect(ubicacionConModalidad("Granada", "hybrid")).toBe("Granada (hibrido)");
    expect(ubicacionConModalidad("Granada", "on-site")).toBe("Granada (presencial)");
  });

  it("no duplica si la ubicacion ya dice la modalidad", () => {
    expect(ubicacionConModalidad("Granada (hibrido)", "hybrid")).toBe("Granada (hibrido)");
  });

  it("devuelve solo la modalidad con ubicacion vacia", () => {
    expect(ubicacionConModalidad("", "remote")).toBe("Remoto");
    expect(ubicacionConModalidad("", "hybrid")).toBe("Hibrido");
    expect(ubicacionConModalidad("", "onsite")).toBe("Presencial");
  });

  it("deja la ubicacion tal cual sin modalidad valida del ATS", () => {
    expect(ubicacionConModalidad("Granada", undefined)).toBe("Granada");
    expect(ubicacionConModalidad("Granada", "unspecified")).toBe("Granada");
    expect(ubicacionConModalidad("", undefined)).toBe("");
  });
});

describe("fetchLever con workplaceType", () => {
  it.each([
    ["remote", "Madrid (remoto)"],
    ["hybrid", "Madrid (hibrido)"],
    ["on-site", "Madrid (presencial)"],
    ["unspecified", "Madrid"],
  ])("workplaceType %s da '%s'", async (tipo, esperada) => {
    expect(await ubicacionLever(postingLever("Madrid", tipo))).toBe(esperada);
  });

  it("no duplica si la ubicacion ya expresa la modalidad", async () => {
    expect(await ubicacionLever(postingLever("Granada (hibrido)", "hybrid"))).toBe("Granada (hibrido)");
  });

  it("con ubicacion vacia devuelve solo la modalidad", async () => {
    expect(await ubicacionLever(postingLever(undefined, "remote"))).toBe("Remoto");
  });

  it("sin workplaceType no cambia la ubicacion", async () => {
    expect(await ubicacionLever(postingLever("Madrid"))).toBe("Madrid");
  });
});

describe("fetchAshby con workplaceType e isRemote", () => {
  it.each([
    ["Remote", "Madrid (remoto)"],
    ["Hybrid", "Madrid (hibrido)"],
    ["OnSite", "Madrid (presencial)"],
  ])("workplaceType %s da '%s'", async (tipo, esperada) => {
    expect(await ubicacionAshby(jobAshby("Madrid", { workplaceType: tipo }))).toBe(esperada);
  });

  it("isRemote true sin workplaceType valido es remoto", async () => {
    expect(await ubicacionAshby(jobAshby("Madrid", { isRemote: true }))).toBe("Madrid (remoto)");
    expect(await ubicacionAshby(jobAshby("Madrid", { isRemote: true, workplaceType: "Otro" }))).toBe(
      "Madrid (remoto)",
    );
  });

  it("workplaceType valido tiene prioridad sobre isRemote", async () => {
    expect(await ubicacionAshby(jobAshby("Madrid", { isRemote: true, workplaceType: "Hybrid" }))).toBe(
      "Madrid (hibrido)",
    );
  });

  it("no duplica si la ubicacion ya expresa la modalidad", async () => {
    expect(await ubicacionAshby(jobAshby("Granada (hibrido)", { workplaceType: "Hybrid" }))).toBe(
      "Granada (hibrido)",
    );
  });

  it("con ubicacion vacia devuelve solo la modalidad", async () => {
    expect(await ubicacionAshby(jobAshby("", { workplaceType: "Remote" }))).toBe("Remoto");
  });

  it("isRemote false sin workplaceType no cambia la ubicacion", async () => {
    expect(await ubicacionAshby(jobAshby("Madrid", { isRemote: false }))).toBe("Madrid");
  });
});
