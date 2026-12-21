import { randomBytes } from "node:crypto";
import {
  guardarInformeIncidencia,
  obtenerIncidencia,
  registrarArregloLanzado,
  registrarEventoIncidencia,
  transicionarIncidencia,
} from "@job-radar/db";
import { NextRequest } from "next/server";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { obtenerDb } from "../db";
import { POST as postEstado } from "../../app/api/incidencias/[id]/estado/route";
import { POST as postInforme } from "../../app/api/incidencias/[id]/informe/route";
import { reiniciarLimitesParaTests } from "./acceso";

vi.mock("../db", () => ({
  obtenerDb: vi.fn(),
}));

vi.mock("@job-radar/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@job-radar/db")>()),
  guardarInformeIncidencia: vi.fn(),
  registrarArregloLanzado: vi.fn(),
  obtenerIncidencia: vi.fn(),
  transicionarIncidencia: vi.fn(),
  registrarEventoIncidencia: vi.fn(),
}));

const NOMBRE_VARIABLE = "INCIDENCIAS_API_TOKEN";
const valorAnterior = process.env[NOMBRE_VARIABLE];
const DB_DE_PRUEBA = { marca: "db-de-prueba" } as never;
const TAMANO_MAXIMO_CUERPO = 8192;
const LIMITE_CAUSA = 400;
const LIMITE_EXPLICACION = 800;
const ID_MAXIMO = 2_147_483_647;
const SHA_VALIDO = "a".repeat(40);

// Token de prueba generado en cada ejecucion; nunca literal.
let token: string;

function filaIncidencia(sobrescribir: Record<string, unknown> = {}) {
  return {
    id: 7,
    estado: "nuevo",
    clasificacion: null,
    prNumero: null,
    issueNumero: null,
    shaArreglo: null,
    ...sobrescribir,
  };
}

function peticion(ruta: string, cuerpo: unknown): NextRequest {
  const cuerpoTexto = typeof cuerpo === "string" ? cuerpo : JSON.stringify(cuerpo);
  return new NextRequest(`http://localhost${ruta}`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      "x-forwarded-for": "10.1.1.1",
    },
    body: cuerpoTexto,
  });
}

async function enviarInforme(cuerpo: unknown, id = "7"): Promise<Response> {
  return postInforme(peticion(`/api/incidencias/${id}/informe`, cuerpo), {
    params: Promise.resolve({ id }),
  });
}

async function enviarEstado(cuerpo: unknown, id = "7"): Promise<Response> {
  return postEstado(peticion(`/api/incidencias/${id}/estado`, cuerpo), {
    params: Promise.resolve({ id }),
  });
}

function informeDiagnostico(sobrescribir: Record<string, unknown> = {}) {
  return {
    tipo: "diagnostico",
    clasificacion: "codigo",
    causaProbable: "Parseo de respuesta incompleto",
    explicacion: "La respuesta llega cortada antes del cierre del objeto.",
    ...sobrescribir,
  };
}

beforeEach(() => {
  token = randomBytes(32).toString("hex");
  process.env[NOMBRE_VARIABLE] = token;
  reiniciarLimitesParaTests();
  vi.mocked(obtenerDb).mockReturnValue(DB_DE_PRUEBA);
  vi.mocked(guardarInformeIncidencia).mockReset().mockResolvedValue(undefined as never);
  vi.mocked(registrarArregloLanzado).mockReset().mockResolvedValue(undefined as never);
  vi.mocked(obtenerIncidencia).mockReset().mockResolvedValue(filaIncidencia() as never);
  vi.mocked(transicionarIncidencia).mockReset().mockImplementation(async (_db, t) =>
    filaIncidencia({ estado: t.a }) as never,
  );
  vi.mocked(registrarEventoIncidencia).mockReset().mockResolvedValue(undefined as never);
});

afterAll(() => {
  if (valorAnterior === undefined) {
    delete process.env[NOMBRE_VARIABLE];
  } else {
    process.env[NOMBRE_VARIABLE] = valorAnterior;
  }
  reiniciarLimitesParaTests();
});

describe("esquema del informe: casos aceptados", () => {
  it("diagnostico minimo y arreglo_lanzado son aceptados con 200", async () => {
    expect((await enviarInforme(informeDiagnostico())).status).toBe(200);
    expect((await enviarInforme({ tipo: "arreglo_lanzado" })).status).toBe(200);
  });

  it.each(["codigo", "configuracion", "datos", "externo", "desconocido"])(
    "la clasificacion %s es aceptada",
    async (clasificacion) => {
      expect((await enviarInforme(informeDiagnostico({ clasificacion }))).status).toBe(200);
    },
  );

  it("accionPropietario es opcional y aceptada si viene", async () => {
    const respuesta = await enviarInforme(
      informeDiagnostico({ accionPropietario: "Revisar la clave del proveedor" }),
    );

    expect(respuesta.status).toBe(200);
  });

  it("acepta texto con acentos y enie", async () => {
    const respuesta = await enviarInforme(
      informeDiagnostico({ causaProbable: "Respuesta ñandú con tildes: canción" }),
    );

    expect(respuesta.status).toBe(200);
  });

  it("acepta la palabra http o www sin formar una URL", async () => {
    const respuesta = await enviarInforme(
      informeDiagnostico({ explicacion: "El servicio http devolvio un error 503 sin detalle." }),
    );

    expect(respuesta.status).toBe(200);
  });

  it("causaProbable de 400 caracteres y explicacion de 800 son aceptadas en el limite", async () => {
    const respuesta = await enviarInforme(
      informeDiagnostico({
        causaProbable: "c".repeat(LIMITE_CAUSA),
        explicacion: "e".repeat(LIMITE_EXPLICACION),
      }),
    );

    expect(respuesta.status).toBe(200);
  });
});

describe("esquema del informe: casos rechazados", () => {
  it.each([
    ["causaProbable de 401 caracteres", { causaProbable: "c".repeat(LIMITE_CAUSA + 1) }],
    ["explicacion de 801 caracteres", { explicacion: "e".repeat(LIMITE_EXPLICACION + 1) }],
    ["accionPropietario de 401 caracteres", { accionPropietario: "a".repeat(LIMITE_CAUSA + 1) }],
    ["clasificacion fuera del conjunto", { clasificacion: "otra" }],
    ["campo de mas en diagnostico", { extra: "no previsto" }],
    ["causaProbable vacia", { causaProbable: "" }],
    ["explicacion vacia", { explicacion: "" }],
    ["causaProbable ausente", { causaProbable: undefined }],
  ])("diagnostico con %s responde 400 y no escribe", async (_nombre, cambio) => {
    const cuerpo = { ...informeDiagnostico(), ...cambio };

    expect((await enviarInforme(cuerpo)).status).toBe(400);
    expect(guardarInformeIncidencia).not.toHaveBeenCalled();
  });

  it.each([
    ["tipo desconocido", { tipo: "otro" }],
    ["tipo ausente", {}],
  ])("el informe con %s responde 400", async (_nombre, cuerpo) => {
    expect((await enviarInforme(cuerpo)).status).toBe(400);
    expect(registrarArregloLanzado).not.toHaveBeenCalled();
  });

  it("arreglo_lanzado con un campo de mas responde 400", async () => {
    const respuesta = await enviarInforme({ tipo: "arreglo_lanzado", clasificacion: "codigo" });

    expect(respuesta.status).toBe(400);
    expect(registrarArregloLanzado).not.toHaveBeenCalled();
  });

  it.each([
    ["salto de linea", "Parseo\nincompleto"],
    ["tabulador", "Parseo\tincompleto"],
    ["caracter nulo", "Parseo\u0000incompleto"],
    ["caracter bidi de control", "Parseo \u202Eincompleto"],
    ["espacio de ancho cero", "Parseo\u200Bincompleto"],
    ["marca de orden de bytes", "\uFEFFParseo incompleto"],
    ["separador de linea U+2028", "Parseo\u2028incompleto"],
    ["separador de parrafo U+2029", "Parseo\u2029incompleto"],
  ])("texto con %s responde 400", async (_nombre, texto) => {
    expect((await enviarInforme(informeDiagnostico({ causaProbable: texto }))).status).toBe(400);
    expect(guardarInformeIncidencia).not.toHaveBeenCalled();
  });

  it.each([
    ["URL https", "Ver https://ejemplo.invalid/x para mas detalle"],
    ["URL http en mayusculas", "Ver HTTP://ejemplo.invalid"],
    ["prefijo www", "Consultar www.ejemplo.invalid"],
    ["prefijo WWW en mayusculas", "Consultar WWW.ejemplo.invalid"],
  ])("texto con %s responde 400", async (_nombre, texto) => {
    expect((await enviarInforme(informeDiagnostico({ explicacion: texto }))).status).toBe(400);
    expect(guardarInformeIncidencia).not.toHaveBeenCalled();
  });

  it("una URL en accionPropietario tambien responde 400", async () => {
    const respuesta = await enviarInforme(
      informeDiagnostico({ accionPropietario: "Ver https://ejemplo.invalid" }),
    );

    expect(respuesta.status).toBe(400);
  });

  it("cuerpo que no es JSON responde 400", async () => {
    expect((await enviarInforme("{no es json")).status).toBe(400);
  });

  it("cuerpo que no es un objeto responde 400", async () => {
    expect((await enviarInforme([])).status).toBe(400);
  });

  it("cuerpo de mas de 8192 bytes responde 413", async () => {
    const relleno = " ".repeat(TAMANO_MAXIMO_CUERPO);
    const respuesta = await enviarInforme(`${JSON.stringify({ tipo: "arreglo_lanzado" })}${relleno}`);

    expect(respuesta.status).toBe(413);
    expect(registrarArregloLanzado).not.toHaveBeenCalled();
  });
});

describe("esquema del estado: casos aceptados", () => {
  it.each(["nuevo", "diagnosticando", "explicado", "escalada"])(
    "el estado %s sin campos extra es aceptado",
    async (estado) => {
      expect((await enviarEstado({ estado })).status).toBe(200);
    },
  );

  it("issue_creada con issueNumero en el maximo entero es aceptada", async () => {
    const respuesta = await enviarEstado({ estado: "issue_creada", issueNumero: ID_MAXIMO });

    expect(respuesta.status).toBe(200);
  });

  it("issue_creada sin issueNumero pasa el esquema (la exigencia la aplica la base)", async () => {
    expect((await enviarEstado({ estado: "issue_creada" })).status).toBe(200);
  });

  it("en_pr con prNumero valido es aceptado", async () => {
    expect((await enviarEstado({ estado: "en_pr", prNumero: 11 })).status).toBe(200);
  });

  it("observando con shaArreglo de 40 hexadecimales en minusculas es aceptado", async () => {
    expect((await enviarEstado({ estado: "observando", shaArreglo: SHA_VALIDO })).status).toBe(200);
  });
});

describe("esquema del estado: casos rechazados", () => {
  it("ignorada no existe en esta API y responde 400", async () => {
    expect((await enviarEstado({ estado: "ignorada" })).status).toBe(400);
    expect(transicionarIncidencia).not.toHaveBeenCalled();
  });

  it.each([
    ["estado inexistente", { estado: "cerrada" }],
    ["estado ausente", {}],
    ["campo de mas en un estado simple", { estado: "nuevo", motivo: "no previsto" }],
    ["prNumero en issue_creada", { estado: "issue_creada", prNumero: 1 }],
    ["issueNumero en en_pr", { estado: "en_pr", issueNumero: 1 }],
    ["shaArreglo en un estado sin sha", { estado: "resuelta", shaArreglo: SHA_VALIDO }],
    ["observando sin shaArreglo", { estado: "observando" }],
    ["observando con sha de 39 caracteres", { estado: "observando", shaArreglo: "a".repeat(39) }],
    ["observando con sha de 41 caracteres", { estado: "observando", shaArreglo: "a".repeat(41) }],
    ["observando con sha en mayusculas", { estado: "observando", shaArreglo: "A".repeat(40) }],
    ["observando con sha no hexadecimal", { estado: "observando", shaArreglo: "g".repeat(40) }],
    ["issueNumero cero", { estado: "issue_creada", issueNumero: 0 }],
    ["issueNumero negativo", { estado: "issue_creada", issueNumero: -1 }],
    ["issueNumero decimal", { estado: "issue_creada", issueNumero: 1.5 }],
    ["issueNumero en texto", { estado: "issue_creada", issueNumero: "10" }],
    ["issueNumero por encima del maximo entero", { estado: "issue_creada", issueNumero: ID_MAXIMO + 1 }],
    ["prNumero cero", { estado: "en_pr", prNumero: 0 }],
    ["prNumero por encima del maximo entero", { estado: "en_pr", prNumero: ID_MAXIMO + 1 }],
  ])("estado con %s responde 400 sin tocar la base", async (_nombre, cuerpo) => {
    expect((await enviarEstado(cuerpo)).status).toBe(400);
    expect(transicionarIncidencia).not.toHaveBeenCalled();
  });

  it("cuerpo que no es JSON responde 400", async () => {
    expect((await enviarEstado("{")).status).toBe(400);
  });

  it("cuerpo de mas de 8192 bytes responde 413", async () => {
    const relleno = " ".repeat(TAMANO_MAXIMO_CUERPO);
    const respuesta = await enviarEstado(`${JSON.stringify({ estado: "nuevo" })}${relleno}`);

    expect(respuesta.status).toBe(413);
    expect(transicionarIncidencia).not.toHaveBeenCalled();
  });
});

describe("validacion del id de la ruta", () => {
  it.each(["0", "-1", "abc", "1.5", "1e3", String(ID_MAXIMO + 1)])(
    "id %s responde 404 en el informe",
    async (id) => {
      expect((await enviarInforme(informeDiagnostico(), id)).status).toBe(404);
      expect(guardarInformeIncidencia).not.toHaveBeenCalled();
    },
  );

  it.each(["0", "-1", "abc", "1.5", "1e3", String(ID_MAXIMO + 1)])(
    "id %s responde 404 en el estado",
    async (id) => {
      expect((await enviarEstado({ estado: "nuevo" }, id)).status).toBe(404);
      expect(transicionarIncidencia).not.toHaveBeenCalled();
    },
  );

  it("el id maximo de integer pasa la validacion de la ruta", async () => {
    const respuesta = await enviarEstado({ estado: "nuevo" }, String(ID_MAXIMO));

    expect(respuesta.status).toBe(200);
  });
});
