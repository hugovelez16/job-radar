import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import {
  detectarModalidad,
  MODALIDADES_FILTRABLES,
  type EntradaModalidad,
} from "./modalidad.js";

const REMOTO = "remoto";
const HIBRIDO = "hibrido";
const PRESENCIAL = "presencial";
const DESCONOCIDA = "desconocida";

describe("detectarModalidad: fuentes y prioridad", () => {
  it("modalidadAts gana a la ubicacion", () => {
    expect(
      detectarModalidad({ modalidadAts: "remote", ubicacion: "Madrid, presencial" }),
    ).toBe(REMOTO);
  });

  it("modalidadAts gana a la ubicacion aunque la ubicacion diga remoto", () => {
    expect(
      detectarModalidad({ modalidadAts: "on-site", ubicacion: "Remoto" }),
    ).toBe(PRESENCIAL);
  });

  it("ubicacion gana al texto: texto dice remoto y ubicacion presencial", () => {
    expect(
      detectarModalidad({ ubicacion: "Madrid, presencial", texto: "Puesto remoto" }),
    ).toBe(PRESENCIAL);
  });

  it("ubicacion 'Madrid (presencial)' con modalidadAts remote da remoto", () => {
    expect(
      detectarModalidad({ ubicacion: "Madrid (presencial)", modalidadAts: "remote" }),
    ).toBe(REMOTO);
  });

  it("titulo gana al texto", () => {
    expect(
      detectarModalidad({ titulo: "Ingeniero backend (hibrido)", texto: "fully remote" }),
    ).toBe(HIBRIDO);
  });

  it("ubicacion sin modalidad pasa el turno al titulo", () => {
    expect(
      detectarModalidad({ ubicacion: "Madrid", titulo: "Ingeniero backend (hibrido)" }),
    ).toBe(HIBRIDO);
  });

  it("modalidadAts 'unspecified' se ignora y decide la ubicacion", () => {
    expect(
      detectarModalidad({ modalidadAts: "unspecified", ubicacion: "Remoto" }),
    ).toBe(REMOTO);
  });

  it("modalidadAts vacio se ignora y decide el texto", () => {
    expect(
      detectarModalidad({ modalidadAts: "", texto: "modalidad hibrida" }),
    ).toBe(HIBRIDO);
  });

  it("modalidadAts desconocido se ignora y decide la ubicacion", () => {
    expect(
      detectarModalidad({ modalidadAts: "flexible-ish", ubicacion: "Granada (hibrido)" }),
    ).toBe(HIBRIDO);
  });

  it("modalidadAts null o undefined no bloquea las demas fuentes", () => {
    expect(detectarModalidad({ modalidadAts: null, ubicacion: "Remoto" })).toBe(REMOTO);
    expect(detectarModalidad({ modalidadAts: undefined, titulo: "Presencial" })).toBe(
      PRESENCIAL,
    );
  });
});

describe("detectarModalidad: modalidadAts normalizado", () => {
  it.each([
    ["remote", REMOTO],
    ["REMOTE", REMOTO],
    ["remoto", REMOTO],
    ["Remoto", REMOTO],
    ["hybrid", HIBRIDO],
    ["HYBRID", HIBRIDO],
    ["hibrido", HIBRIDO],
    ["on-site", PRESENCIAL],
    ["onsite", PRESENCIAL],
    ["on_site", PRESENCIAL],
    ["on site", PRESENCIAL],
    ["OnSite", PRESENCIAL],
    ["in-office", PRESENCIAL],
    ["presencial", PRESENCIAL],
  ])("modalidadAts '%s' produce '%s'", (modalidadAts, esperado) => {
    expect(detectarModalidad({ modalidadAts, ubicacion: "Madrid" })).toBe(esperado);
  });

  it("modalidadAts con espacios sobrantes se normaliza", () => {
    expect(detectarModalidad({ modalidadAts: "  Remote  " })).toBe(REMOTO);
  });
});

describe("detectarModalidad: palabras en ubicacion y titulo", () => {
  it.each([
    "Remoto",
    "REMOTO",
    "Remote",
    "Teletrabajo",
    "Trabajo a distancia",
    "Work from home",
    "WFH",
    "Anywhere",
    "Worldwide",
    "Distributed",
    "Remoto (UE)",
    "Remote - US or Europe",
  ])("ubicacion '%s' es remoto", (ubicacion) => {
    expect(detectarModalidad({ ubicacion })).toBe(REMOTO);
  });

  it.each(["Hibrido", "Híbrido", "Hybrid", "Granada (hibrido)", "Madrid - hybrid"])(
    "ubicacion '%s' es hibrido",
    (ubicacion) => {
      expect(detectarModalidad({ ubicacion })).toBe(HIBRIDO);
    },
  );

  it.each(["Presencial", "On-site", "Onsite", "On site", "In office", "In-office", "Madrid (presencial)"])(
    "ubicacion '%s' es presencial",
    (ubicacion) => {
      expect(detectarModalidad({ ubicacion })).toBe(PRESENCIAL);
    },
  );

  it.each([
    ["Remote Engineer", REMOTO],
    ["Ingeniero/a backend (teletrabajo)", REMOTO],
    ["Ingeniero/a backend hibrido", HIBRIDO],
    ["Hybrid Data Analyst", HIBRIDO],
    ["Analista (presencial)", PRESENCIAL],
    ["Site Reliability Engineer, on-site", PRESENCIAL],
  ])("titulo '%s' da %s", (titulo, esperado) => {
    expect(detectarModalidad({ titulo })).toBe(esperado);
  });

  it("precedencia: 'Remote or hybrid' da remoto", () => {
    expect(detectarModalidad({ ubicacion: "Remote or hybrid" })).toBe(REMOTO);
  });

  it("precedencia: 'Remoto o presencial' da remoto", () => {
    expect(detectarModalidad({ titulo: "Remoto o presencial" })).toBe(REMOTO);
  });

  it("precedencia: 'Hybrid or on-site' da hibrido", () => {
    expect(detectarModalidad({ ubicacion: "Hybrid or on-site" })).toBe(HIBRIDO);
  });

  it.each(["Madrid", "Barcelona", "Puesto no publicado"])(
    "'%s' sin palabra de modalidad es desconocida",
    (valor) => {
      expect(detectarModalidad({ ubicacion: valor, titulo: valor })).toBe(DESCONOCIDA);
    },
  );
});

describe("detectarModalidad: frases en texto", () => {
  it.each([
    "100% remote",
    "This is a fully remote position",
    "We are hiring for a remote role",
    "Remote job in the EU",
    "Remote work is supported",
    "Puesto remoto en Europa",
    "Ofrecemos trabajo remoto",
    "Modalidad remota desde casa",
    "Teletrabajo al 100%",
    "You can work from home",
    "Ofrecemos trabajo a distancia",
  ])("texto '%s' es remoto", (texto) => {
    expect(detectarModalidad({ texto })).toBe(REMOTO);
  });

  it.each([
    "hybrid work policy",
    "This is a hybrid model",
    "This is a hybrid role",
    "Hybrid schedule: 2 days in office",
    "Modelo hibrido de trabajo",
    "Trabajo hibrido con dos dias en oficina",
    "Modalidad hibrida",
  ])("texto '%s' es hibrido", (texto) => {
    expect(detectarModalidad({ texto })).toBe(HIBRIDO);
  });

  it.each([
    "Puesto presencial en Madrid",
    "This is an on-site role",
    "This is an in-office role",
    "Trabajo en oficina, modalidad presencial",
    "We are an in office team",
  ])("texto '%s' es presencial", (texto) => {
    expect(detectarModalidad({ texto })).toBe(PRESENCIAL);
  });

  it.each(["We have customers worldwide", "Search anywhere in the codebase"])(
    "texto '%s' con worldwide o anywhere suelto es desconocida",
    (texto) => {
      expect(detectarModalidad({ texto })).toBe(DESCONOCIDA);
    },
  );
});

describe("detectarModalidad: falsos positivos", () => {
  const remotoFalsos = [
    "remote control",
    "remotely sensed",
    "remote sensing",
    "remote procedure call",
    "remote access to servers",
  ];

  const hibridoFalsos = [
    "hybrid cloud",
    "hybrid app",
    "hybrid architecture",
    "arquitectura hibrida",
    "nube hibrida",
    "cloud hibrido",
  ];

  it.each(remotoFalsos)("titulo con '%s' no es remoto", (frase) => {
    expect(detectarModalidad({ titulo: `Ingeniero con ${frase}` })).not.toBe(REMOTO);
  });

  it.each(remotoFalsos)("texto con '%s' no es remoto", (frase) => {
    expect(detectarModalidad({ texto: `Experiencia en ${frase}.` })).not.toBe(REMOTO);
  });

  it.each(remotoFalsos)("ubicacion con '%s' no es remoto", (frase) => {
    expect(detectarModalidad({ ubicacion: frase })).not.toBe(REMOTO);
  });

  it.each(hibridoFalsos)("titulo con '%s' no es hibrido", (frase) => {
    expect(detectarModalidad({ titulo: `Ingeniero con ${frase}` })).not.toBe(HIBRIDO);
  });

  it.each(hibridoFalsos)("texto con '%s' no es hibrido", (frase) => {
    expect(detectarModalidad({ texto: `Experiencia en ${frase}.` })).not.toBe(HIBRIDO);
  });

  it.each(hibridoFalsos)("ubicacion con '%s' no es hibrido", (frase) => {
    expect(detectarModalidad({ ubicacion: frase })).not.toBe(HIBRIDO);
  });

  it("las frases falsas en texto dan desconocida", () => {
    expect(detectarModalidad({ texto: "remote control y hybrid cloud" })).toBe(DESCONOCIDA);
  });
});

describe("detectarModalidad: negaciones", () => {
  it.each(["no remoto", "No remoto", "no es remoto", "not remote", "non-remote", "Non-remote"])(
    "ubicacion '%s' es presencial",
    (ubicacion) => {
      expect(detectarModalidad({ ubicacion })).toBe(PRESENCIAL);
    },
  );

  it.each(["not a remote position", "no es un puesto remoto", "This is not remote"])(
    "texto '%s' es presencial",
    (texto) => {
      expect(detectarModalidad({ texto })).toBe(PRESENCIAL);
    },
  );

  it("titulo 'Non-remote' es presencial", () => {
    expect(detectarModalidad({ titulo: "Non-remote Backend Engineer" })).toBe(PRESENCIAL);
  });

  it("negacion mas hybrid en el mismo texto da hibrido", () => {
    expect(detectarModalidad({ texto: "not remote, hybrid work model" })).toBe(HIBRIDO);
  });

  it("negacion mas hibrido en la misma ubicacion da hibrido", () => {
    expect(detectarModalidad({ ubicacion: "no remoto, hibrido" })).toBe(HIBRIDO);
  });
});

describe("detectarModalidad: entradas vacias y limites", () => {
  it("entrada vacia da desconocida", () => {
    expect(detectarModalidad({})).toBe(DESCONOCIDA);
  });

  it("todos los campos null o undefined dan desconocida", () => {
    const entrada: EntradaModalidad = {
      ubicacion: null,
      titulo: undefined,
      texto: null,
      modalidadAts: undefined,
    };
    expect(detectarModalidad(entrada)).toBe(DESCONOCIDA);
  });

  it("cadenas vacias o solo espacios dan desconocida", () => {
    expect(
      detectarModalidad({ ubicacion: "", titulo: "   ", texto: "\n\t", modalidadAts: "" }),
    ).toBe(DESCONOCIDA);
  });

  it("texto enorme sin modalidad termina rapido y da desconocida", () => {
    const inicio = performance.now();
    const resultado = detectarModalidad({ texto: "a".repeat(200000) });
    const duracion = performance.now() - inicio;
    expect(resultado).toBe(DESCONOCIDA);
    expect(duracion).toBeLessThan(500);
  });

  it("texto enorme con espacios y cola no coincidente termina rapido (ReDoS)", () => {
    const inicio = performance.now();
    const resultado = detectarModalidad({
      texto: "remote ".repeat(20000) + "x".repeat(200000) + "!",
      titulo: "a ".repeat(100000) + "hybrid-",
      ubicacion: " ".repeat(200000) + "presencial?",
    });
    const duracion = performance.now() - inicio;
    expect(resultado).toBe(PRESENCIAL);
    expect(duracion).toBeLessThan(500);
  });

  it("ubicacion enorme sin modalidad termina rapido (ReDoS)", () => {
    const inicio = performance.now();
    const resultado = detectarModalidad({ ubicacion: "remote-".repeat(50000) + "x" });
    const duracion = performance.now() - inicio;
    expect(resultado).toBeDefined();
    expect(duracion).toBeLessThan(500);
  });
});

describe("MODALIDADES_FILTRABLES", () => {
  it("contiene remoto, hibrido y presencial, y no desconocida", () => {
    expect([...MODALIDADES_FILTRABLES]).toEqual([REMOTO, HIBRIDO, PRESENCIAL]);
    expect(MODALIDADES_FILTRABLES).not.toContain(DESCONOCIDA);
  });
});

describe("detectarModalidad: fixtures del worker", () => {
  const base = new URL("../../../apps/worker/tests/fixtures/", import.meta.url);

  function listaDe(ruta: string): Array<Record<string, unknown>> {
    const json: unknown = JSON.parse(readFileSync(new URL(ruta, base), "utf8"));
    if (Array.isArray(json)) return json as Array<Record<string, unknown>>;
    const candidata = Object.values(json as Record<string, unknown>).find(Array.isArray);
    return (candidata ?? []) as Array<Record<string, unknown>>;
  }

  it("lever/postings.json: 'Remoto' es remoto y 'Madrid' desconocida", () => {
    const ofertas = listaDe("lever/postings.json");
    expect(ofertas.length).toBeGreaterThanOrEqual(3);
    const resultados = ofertas.map((o) => {
      const categorias = o.categories as { location?: string };
      return detectarModalidad({
        ubicacion: categorias.location,
        titulo: o.text as string,
      });
    });
    expect(resultados).toContain(REMOTO);
    expect(resultados).toContain(DESCONOCIDA);
  });

  it("ashby/job-board.json: 'Remoto' es remoto y 'Madrid' desconocida", () => {
    const ofertas = listaDe("ashby/job-board.json");
    expect(ofertas.length).toBeGreaterThanOrEqual(3);
    const resultados = ofertas.map((o) =>
      detectarModalidad({
        ubicacion: o.location as string,
        titulo: o.title as string,
      }),
    );
    expect(resultados).toContain(REMOTO);
    expect(resultados).toContain(DESCONOCIDA);
  });

  it("greenhouse/jobs.json: 'Remoto' es remoto y 'Madrid' desconocida", () => {
    const ofertas = listaDe("greenhouse/jobs.json");
    expect(ofertas.length).toBeGreaterThanOrEqual(3);
    const resultados = ofertas.map((o) => {
      const ubicacion = o.location as { name?: string };
      return detectarModalidad({
        ubicacion: ubicacion.name,
        titulo: o.title as string,
      });
    });
    expect(resultados).toContain(REMOTO);
    expect(resultados).toContain(DESCONOCIDA);
  });
});
