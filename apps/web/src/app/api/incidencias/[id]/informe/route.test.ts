import { randomBytes } from "node:crypto";
import {
  guardarInformeIncidencia,
  registrarArregloLanzado,
  TransicionIncidenciaInvalidaError,
} from "@job-radar/db";
import { NextRequest } from "next/server";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { obtenerDb } from "../../../../../lib/db";
import { reiniciarLimitesParaTests } from "../../../../../lib/incidencias/acceso";
import { POST } from "./route";

vi.mock("../../../../../lib/db", () => ({
  obtenerDb: vi.fn(),
}));

vi.mock("@job-radar/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@job-radar/db")>()),
  guardarInformeIncidencia: vi.fn(),
  registrarArregloLanzado: vi.fn(),
}));

const NOMBRE_VARIABLE = "INCIDENCIAS_API_TOKEN";
const valorAnterior = process.env[NOMBRE_VARIABLE];
const DB_DE_PRUEBA = { marca: "db-de-prueba" } as never;
const ID = 7;
const ID_MAXIMO = 2_147_483_647;

// Token de prueba generado en cada ejecucion; nunca literal.
let token: string;

function peticion(id: string, cuerpo: unknown, cabeceraAuth = `Bearer ${token}`): NextRequest {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "x-forwarded-for": "10.3.3.3",
  };
  if (cabeceraAuth !== "") {
    headers.authorization = cabeceraAuth;
  }
  return new NextRequest(`http://localhost/api/incidencias/${id}/informe`, {
    method: "POST",
    headers,
    body: typeof cuerpo === "string" ? cuerpo : JSON.stringify(cuerpo),
  });
}

async function enviar(cuerpo: unknown, id = String(ID), cabeceraAuth?: string): Promise<Response> {
  return POST(peticion(id, cuerpo, cabeceraAuth), { params: Promise.resolve({ id }) });
}

const DIAGNOSTICO = {
  tipo: "diagnostico",
  clasificacion: "codigo",
  causaProbable: "Parseo de respuesta incompleto",
  explicacion: "La respuesta del portal llega cortada antes del cierre del objeto.",
};

beforeEach(() => {
  token = randomBytes(32).toString("hex");
  process.env[NOMBRE_VARIABLE] = token;
  reiniciarLimitesParaTests();
  vi.mocked(obtenerDb).mockReturnValue(DB_DE_PRUEBA);
  vi.mocked(guardarInformeIncidencia).mockReset().mockResolvedValue(undefined as never);
  vi.mocked(registrarArregloLanzado).mockReset().mockResolvedValue(undefined as never);
});

afterAll(() => {
  if (valorAnterior === undefined) {
    delete process.env[NOMBRE_VARIABLE];
  } else {
    process.env[NOMBRE_VARIABLE] = valorAnterior;
  }
  reiniciarLimitesParaTests();
});

describe("POST /api/incidencias/[id]/informe: autenticacion", () => {
  it("sin cabecera Authorization responde 401 sin cuerpo y no escribe", async () => {
    const respuesta = await enviar(DIAGNOSTICO, String(ID), "");

    expect(respuesta.status).toBe(401);
    expect(await respuesta.text()).toBe("");
    expect(guardarInformeIncidencia).not.toHaveBeenCalled();
  });

  it("con un token incorrecto responde 401 y no escribe", async () => {
    const respuesta = await enviar(
      DIAGNOSTICO,
      String(ID),
      `Bearer ${randomBytes(32).toString("hex")}`,
    );

    expect(respuesta.status).toBe(401);
    expect(guardarInformeIncidencia).not.toHaveBeenCalled();
  });
});

describe("POST /api/incidencias/[id]/informe: diagnostico", () => {
  it("guarda el diagnostico y responde 200 con resultado ok", async () => {
    const respuesta = await enviar(DIAGNOSTICO);

    expect(respuesta.status).toBe(200);
    expect(await respuesta.json()).toEqual({ resultado: "ok" });
    expect(guardarInformeIncidencia).toHaveBeenCalledWith(
      DB_DE_PRUEBA,
      expect.objectContaining({
        id: ID,
        clasificacion: "codigo",
        causaProbable: DIAGNOSTICO.causaProbable,
        explicacion: DIAGNOSTICO.explicacion,
      }),
    );
  });

  it("pasa accionPropietario a la consulta cuando viene en el cuerpo", async () => {
    await enviar({ ...DIAGNOSTICO, accionPropietario: "Revisar el proveedor" });

    expect(guardarInformeIncidencia).toHaveBeenCalledWith(
      DB_DE_PRUEBA,
      expect.objectContaining({ accionPropietario: "Revisar el proveedor" }),
    );
  });

  it("no registra arreglo cuando el informe es un diagnostico", async () => {
    await enviar(DIAGNOSTICO);

    expect(registrarArregloLanzado).not.toHaveBeenCalled();
  });

  it("acepta el id maximo de integer y lo pasa como numero", async () => {
    const respuesta = await enviar(DIAGNOSTICO, String(ID_MAXIMO));

    expect(respuesta.status).toBe(200);
    expect(guardarInformeIncidencia).toHaveBeenCalledWith(
      DB_DE_PRUEBA,
      expect.objectContaining({ id: ID_MAXIMO }),
    );
  });
});

describe("POST /api/incidencias/[id]/informe: arreglo_lanzado", () => {
  it("registra el arreglo lanzado y responde 200 con resultado ok", async () => {
    const respuesta = await enviar({ tipo: "arreglo_lanzado" });

    expect(respuesta.status).toBe(200);
    expect(await respuesta.json()).toEqual({ resultado: "ok" });
    expect(registrarArregloLanzado).toHaveBeenCalledWith(
      DB_DE_PRUEBA,
      expect.objectContaining({ id: ID }),
    );
    expect(guardarInformeIncidencia).not.toHaveBeenCalled();
  });
});

describe("POST /api/incidencias/[id]/informe: errores de la base", () => {
  it("un id inexistente responde 404 no_encontrada", async () => {
    vi.mocked(guardarInformeIncidencia).mockRejectedValue(
      new TransicionIncidenciaInvalidaError("[ERROR] la incidencia 7 no existe", "inexistente"),
    );

    const respuesta = await enviar(DIAGNOSTICO);

    expect(respuesta.status).toBe(404);
    expect(await respuesta.json()).toEqual({ error: "no_encontrada" });
  });

  it("un estado que no admite informe responde 409 transicion_no_permitida", async () => {
    vi.mocked(guardarInformeIncidencia).mockRejectedValue(
      new TransicionIncidenciaInvalidaError("[ERROR] transicion no permitida", "transicion"),
    );

    const respuesta = await enviar(DIAGNOSTICO);

    expect(respuesta.status).toBe(409);
    expect(await respuesta.json()).toEqual({ error: "transicion_no_permitida" });
  });

  it("un conflicto de concurrencia responde 409 transicion_no_permitida", async () => {
    vi.mocked(guardarInformeIncidencia).mockRejectedValue(
      new TransicionIncidenciaInvalidaError("[ERROR] cambio durante la escritura", "concurrencia"),
    );

    const respuesta = await enviar(DIAGNOSTICO);

    expect(respuesta.status).toBe(409);
    expect(await respuesta.json()).toEqual({ error: "transicion_no_permitida" });
  });

  it("arreglo_lanzado sobre un id inexistente responde 404 no_encontrada", async () => {
    vi.mocked(registrarArregloLanzado).mockRejectedValue(
      new TransicionIncidenciaInvalidaError("[ERROR] la incidencia 7 no existe", "inexistente"),
    );

    const respuesta = await enviar({ tipo: "arreglo_lanzado" });

    expect(respuesta.status).toBe(404);
    expect(await respuesta.json()).toEqual({ error: "no_encontrada" });
  });

  it("arreglo_lanzado fuera de issue_creada responde 409 transicion_no_permitida", async () => {
    vi.mocked(registrarArregloLanzado).mockRejectedValue(
      new TransicionIncidenciaInvalidaError("[ERROR] transicion no permitida", "transicion"),
    );

    const respuesta = await enviar({ tipo: "arreglo_lanzado" });

    expect(respuesta.status).toBe(409);
    expect(await respuesta.json()).toEqual({ error: "transicion_no_permitida" });
  });
});

describe("POST /api/incidencias/[id]/informe: id de la ruta", () => {
  it.each(["0", "-3", "abc", "2147483648"])(
    "el id %s responde 404 sin consultar la base",
    async (id) => {
      const respuesta = await enviar(DIAGNOSTICO, id);

      expect(respuesta.status).toBe(404);
      expect(guardarInformeIncidencia).not.toHaveBeenCalled();
      expect(registrarArregloLanzado).not.toHaveBeenCalled();
    },
  );
});
