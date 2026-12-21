import { randomBytes } from "node:crypto";
import {
  AJUSTE_INCIDENCIAS_ACTIVO,
  listarIncidenciasPorEstado,
  obtenerAjuste,
} from "@job-radar/db";
import { NextRequest } from "next/server";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { obtenerDb } from "../../../../lib/db";
import { reiniciarLimitesParaTests } from "../../../../lib/incidencias/acceso";
import { GET } from "./route";

vi.mock("../../../../lib/db", () => ({
  obtenerDb: vi.fn(),
}));

vi.mock("@job-radar/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@job-radar/db")>()),
  obtenerAjuste: vi.fn(),
  listarIncidenciasPorEstado: vi.fn(),
}));

const NOMBRE_VARIABLE = "INCIDENCIAS_API_TOKEN";
const valorAnterior = process.env[NOMBRE_VARIABLE];
const DB_DE_PRUEBA = { marca: "db-de-prueba" } as never;
const ESTADOS_PENDIENTES: readonly string[] = [
  "nuevo",
  "diagnosticando",
  "explicado",
  "issue_creada",
  "en_pr",
  "observando",
];
const CAMPOS_ESPERADOS = [
  "apariciones",
  "causaProbable",
  "clasificacion",
  "codigo",
  "componente",
  "estado",
  "huella",
  "id",
  "intentos",
  "issueNumero",
  "paquete",
  "prNumero",
  "primeraVez",
  "shaArreglo",
  "tipo",
  "ultimaVez",
];
const MAX_VALIDOS_POR_MINUTO = 60;

// Token de prueba generado en cada ejecucion; nunca literal.
let token: string;

function filaIncidencia(sobrescribir: Record<string, unknown> = {}) {
  return {
    id: 1,
    huella: "h".repeat(64),
    componente: "conector-greenhouse",
    tipo: "excepcion",
    codigo: "E_PARSEO",
    clasificacion: "codigo",
    causaProbable: "Parseo incompleto",
    paquete: { origen: "worker" },
    estado: "nuevo",
    apariciones: 3,
    primeraVez: new Date("2026-12-20T08:00:00.000Z"),
    ultimaVez: new Date("2026-12-21T09:30:00.000Z"),
    intentos: 0,
    issueNumero: null,
    prNumero: null,
    shaArreglo: null,
    // Campos internos que no deben salir por la API.
    resultado: '{"explicacion":"texto interno de diagnostico"}',
    avisoPendiente: true,
    creadaEn: new Date("2026-12-20T08:00:00.000Z"),
    actualizadaEn: new Date("2026-12-21T09:30:00.000Z"),
    ...sobrescribir,
  };
}

function peticion(cabeceraAuth?: string): NextRequest {
  const headers: Record<string, string> = { "x-forwarded-for": "10.2.2.2" };
  if (cabeceraAuth !== undefined) {
    headers.authorization = cabeceraAuth;
  }
  return new NextRequest("http://localhost/api/incidencias/pendientes", { headers });
}

function peticionValida(): NextRequest {
  return peticion(`Bearer ${token}`);
}

beforeEach(() => {
  token = randomBytes(32).toString("hex");
  process.env[NOMBRE_VARIABLE] = token;
  reiniciarLimitesParaTests();
  vi.mocked(obtenerDb).mockReturnValue(DB_DE_PRUEBA);
  vi.mocked(obtenerAjuste).mockReset().mockResolvedValue("1");
  vi.mocked(listarIncidenciasPorEstado).mockReset().mockResolvedValue([] as never);
});

afterAll(() => {
  if (valorAnterior === undefined) {
    delete process.env[NOMBRE_VARIABLE];
  } else {
    process.env[NOMBRE_VARIABLE] = valorAnterior;
  }
  reiniciarLimitesParaTests();
});

describe("GET /api/incidencias/pendientes: autenticacion", () => {
  it("sin token responde 401 sin cuerpo y no consulta la base", async () => {
    const respuesta = await GET(peticion());

    expect(respuesta.status).toBe(401);
    expect(await respuesta.text()).toBe("");
    expect(listarIncidenciasPorEstado).not.toHaveBeenCalled();
  });

  it("con un token incorrecto responde 401", async () => {
    const respuesta = await GET(peticion(`Bearer ${randomBytes(32).toString("hex")}`));

    expect(respuesta.status).toBe(401);
  });

  it("supera el limite de 60 peticiones validas por minuto con 429 sin cuerpo", async () => {
    for (let i = 0; i < MAX_VALIDOS_POR_MINUTO; i++) {
      expect((await GET(peticionValida())).status).toBe(200);
    }

    const respuesta = await GET(peticionValida());

    expect(respuesta.status).toBe(429);
    expect(await respuesta.text()).toBe("");
  });
});

describe("GET /api/incidencias/pendientes: respuesta", () => {
  it("con token valido devuelve 200 con activo y la lista de incidencias", async () => {
    const respuesta = await GET(peticionValida());

    expect(respuesta.status).toBe(200);
    expect(await respuesta.json()).toEqual({ activo: true, incidencias: [] });
  });

  it("consulta el ajuste de activacion con la clave del servicio", async () => {
    await GET(peticionValida());

    expect(obtenerAjuste).toHaveBeenCalledWith(DB_DE_PRUEBA, AJUSTE_INCIDENCIAS_ACTIVO);
  });

  it.each([
    ["el ajuste es \"1\"", "1", true],
    ["el ajuste es \"0\"", "0", false],
    ["el ajuste no existe", null, false],
    ["el ajuste tiene otro valor", "true", false],
  ])("activo es %s cuando %s", async (_nombre, valor, esperado) => {
    vi.mocked(obtenerAjuste).mockResolvedValue(valor);

    const cuerpo = await (await GET(peticionValida())).json();

    expect(cuerpo.activo).toBe(esperado);
  });

  it("consulta exactamente los seis estados pendientes y ninguno cerrado", async () => {
    await GET(peticionValida());

    const estadosConsultados = vi.mocked(listarIncidenciasPorEstado).mock.calls.map(
      (llamada) => llamada[1],
    );
    expect([...estadosConsultados].sort()).toEqual([...ESTADOS_PENDIENTES].sort());
  });

  it("incluye las incidencias de todos los estados pendientes", async () => {
    vi.mocked(listarIncidenciasPorEstado).mockImplementation(async (_db, estado) =>
      [filaIncidencia({ id: ESTADOS_PENDIENTES.indexOf(estado) + 1, estado })] as never,
    );

    const cuerpo = await (await GET(peticionValida())).json();

    expect(cuerpo.incidencias).toHaveLength(ESTADOS_PENDIENTES.length);
    expect(cuerpo.incidencias.map((i: { estado: string }) => i.estado).sort()).toEqual(
      [...ESTADOS_PENDIENTES].sort(),
    );
  });

  it("cada incidencia expone solo los campos de la lista, sin resultado ni fechas internas", async () => {
    vi.mocked(listarIncidenciasPorEstado).mockImplementation(async (_db, estado) =>
      estado === "nuevo" ? ([filaIncidencia()] as never) : ([] as never),
    );

    const cuerpo = await (await GET(peticionValida())).json();

    expect(Object.keys(cuerpo.incidencias[0]).sort()).toEqual(CAMPOS_ESPERADOS);
    expect(JSON.stringify(cuerpo)).not.toContain("texto interno de diagnostico");
    expect(cuerpo.incidencias[0]).not.toHaveProperty("creadaEn");
    expect(cuerpo.incidencias[0]).not.toHaveProperty("actualizadaEn");
    expect(cuerpo.incidencias[0]).not.toHaveProperty("avisoPendiente");
  });

  it("las fechas se serializan en ISO 8601", async () => {
    vi.mocked(listarIncidenciasPorEstado).mockImplementation(async (_db, estado) =>
      estado === "explicado" ? ([filaIncidencia({ estado })] as never) : ([] as never),
    );

    const [incidencia] = (await (await GET(peticionValida())).json()).incidencias;

    expect(incidencia.primeraVez).toBe("2026-12-20T08:00:00.000Z");
    expect(incidencia.ultimaVez).toBe("2026-12-21T09:30:00.000Z");
  });

  it("los campos ausentes o nulos llegan como null sin romper la respuesta", async () => {
    vi.mocked(listarIncidenciasPorEstado).mockImplementation(async (_db, estado) =>
      estado === "nuevo"
        ? ([
            filaIncidencia({
              codigo: null,
              clasificacion: null,
              causaProbable: null,
              issueNumero: null,
              prNumero: null,
              shaArreglo: null,
            }),
          ] as never)
        : ([] as never),
    );

    const [incidencia] = (await (await GET(peticionValida())).json()).incidencias;

    expect(incidencia).toMatchObject({
      codigo: null,
      clasificacion: null,
      causaProbable: null,
      issueNumero: null,
      prNumero: null,
      shaArreglo: null,
    });
  });

  it("sin incidencias pendientes devuelve una lista vacia con 200", async () => {
    const respuesta = await GET(peticionValida());

    expect(respuesta.status).toBe(200);
    expect((await respuesta.json()).incidencias).toEqual([]);
  });
});
