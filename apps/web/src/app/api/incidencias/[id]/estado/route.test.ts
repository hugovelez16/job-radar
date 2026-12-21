import { randomBytes } from "node:crypto";
import {
  obtenerIncidencia,
  registrarEventoIncidencia,
  transicionarIncidencia,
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
  obtenerIncidencia: vi.fn(),
  transicionarIncidencia: vi.fn(),
  registrarEventoIncidencia: vi.fn(),
}));

const NOMBRE_VARIABLE = "INCIDENCIAS_API_TOKEN";
const valorAnterior = process.env[NOMBRE_VARIABLE];
const DB_DE_PRUEBA = { marca: "db-de-prueba" } as never;
const ID = 7;
const SHA = "b".repeat(40);

// Token de prueba generado en cada ejecucion; nunca literal.
let token: string;

function filaIncidencia(sobrescribir: Record<string, unknown> = {}) {
  return {
    id: ID,
    estado: "nuevo",
    clasificacion: null,
    issueNumero: null,
    prNumero: null,
    shaArreglo: null,
    ...sobrescribir,
  };
}

function peticion(cuerpo: unknown, cabeceraAuth = `Bearer ${token}`, id = String(ID)): NextRequest {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "x-forwarded-for": "10.4.4.4",
  };
  if (cabeceraAuth !== "") {
    headers.authorization = cabeceraAuth;
  }
  return new NextRequest(`http://localhost/api/incidencias/${id}/estado`, {
    method: "POST",
    headers,
    body: JSON.stringify(cuerpo),
  });
}

async function enviar(cuerpo: unknown, id = String(ID), cabeceraAuth?: string): Promise<Response> {
  return POST(peticion(cuerpo, cabeceraAuth, id), { params: Promise.resolve({ id }) });
}

// Incidencia en un estado concreto; la transicion simulada devuelve la fila con el nuevo estado.
function prepararIncidencia(fila: Record<string, unknown>): void {
  vi.mocked(obtenerIncidencia).mockResolvedValue(filaIncidencia(fila) as never);
}

beforeEach(() => {
  token = randomBytes(32).toString("hex");
  process.env[NOMBRE_VARIABLE] = token;
  reiniciarLimitesParaTests();
  vi.mocked(obtenerDb).mockReturnValue(DB_DE_PRUEBA);
  vi.mocked(obtenerIncidencia).mockReset().mockResolvedValue(filaIncidencia() as never);
  vi.mocked(transicionarIncidencia)
    .mockReset()
    .mockImplementation(async (_db, t) => filaIncidencia({ estado: t.a }) as never);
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

describe("POST /api/incidencias/[id]/estado: autenticacion y ruta", () => {
  it("sin token responde 401 sin cuerpo y no cambia nada", async () => {
    const respuesta = await enviar({ estado: "diagnosticando" }, String(ID), "");

    expect(respuesta.status).toBe(401);
    expect(await respuesta.text()).toBe("");
    expect(transicionarIncidencia).not.toHaveBeenCalled();
  });

  it.each(["0", "-1", "abc", "2147483648"])("el id %s responde 404 sin consultar la base", async (id) => {
    const respuesta = await enviar({ estado: "diagnosticando" }, id);

    expect(respuesta.status).toBe(404);
    expect(obtenerIncidencia).not.toHaveBeenCalled();
    expect(transicionarIncidencia).not.toHaveBeenCalled();
  });

  it("una incidencia que no existe responde 404 no_encontrada", async () => {
    vi.mocked(obtenerIncidencia).mockResolvedValue(null);

    const respuesta = await enviar({ estado: "diagnosticando" });

    expect(respuesta.status).toBe(404);
    expect(await respuesta.json()).toEqual({ error: "no_encontrada" });
    expect(transicionarIncidencia).not.toHaveBeenCalled();
  });

  it("si la base reporta inexistente durante la transicion responde 404 no_encontrada", async () => {
    vi.mocked(transicionarIncidencia).mockRejectedValue(
      new TransicionIncidenciaInvalidaError("[ERROR] la incidencia 7 no existe", "inexistente"),
    );

    const respuesta = await enviar({ estado: "diagnosticando" });

    expect(respuesta.status).toBe(404);
    expect(await respuesta.json()).toEqual({ error: "no_encontrada" });
    expect(registrarEventoIncidencia).not.toHaveBeenCalled();
  });
});

describe("POST /api/incidencias/[id]/estado: transicion y evento", () => {
  it("cambia el estado y responde 200 con el nuevo estado", async () => {
    const respuesta = await enviar({ estado: "diagnosticando" });

    expect(respuesta.status).toBe(200);
    expect(await respuesta.json()).toEqual({ resultado: "ok", estado: "diagnosticando" });
    expect(transicionarIncidencia).toHaveBeenCalledWith(
      DB_DE_PRUEBA,
      expect.objectContaining({ id: ID, a: "diagnosticando" }),
    );
  });

  it("pasa a la transicion el estado leido y el evento, sin registrarlo aparte", async () => {
    await enviar({ estado: "diagnosticando" });

    expect(transicionarIncidencia).toHaveBeenCalledWith(
      DB_DE_PRUEBA,
      expect.objectContaining({
        id: ID,
        de: "nuevo",
        evento: { tipo: "diagnostico", texto: "estado nuevo -> diagnosticando (api)" },
      }),
    );
    expect(registrarEventoIncidencia).not.toHaveBeenCalled();
  });

  it.each([
    ["nuevo", "diagnosticando", "diagnostico", {}],
    ["diagnosticando", "explicado", "diagnostico", {}],
    ["explicado", "issue_creada", "issue", { issueNumero: 10 }],
    ["en_pr", "issue_creada", "fallo", { issueNumero: 10 }],
    ["observando", "issue_creada", "fallo", { issueNumero: 10 }],
    ["diagnosticando", "nuevo", "fallo", {}],
    ["issue_creada", "en_pr", "issue", { prNumero: 11 }],
    ["en_pr", "observando", "merge", { shaArreglo: SHA }],
    ["nuevo", "escalada", "escalada", {}],
    ["en_pr", "escalada", "escalada", {}],
  ])(
    "de %s a %s registra un evento de tipo %s",
    async (anterior, nuevo, tipo, extra) => {
      prepararIncidencia({ estado: anterior, issueNumero: 10, prNumero: 11, shaArreglo: SHA, clasificacion: "codigo" });

      const respuesta = await enviar({ estado: nuevo, ...extra });

      expect(respuesta.status).toBe(200);
      expect(transicionarIncidencia).toHaveBeenCalledWith(
        DB_DE_PRUEBA,
        expect.objectContaining({
          de: anterior,
          evento: { tipo, texto: `estado ${anterior} -> ${nuevo} (api)` },
        }),
      );
    },
  );

  it("issue_creada pasa el issueNumero a la transicion", async () => {
    prepararIncidencia({ estado: "explicado", clasificacion: "codigo" });

    await enviar({ estado: "issue_creada", issueNumero: 10 });

    expect(transicionarIncidencia).toHaveBeenCalledWith(
      DB_DE_PRUEBA,
      expect.objectContaining({ a: "issue_creada", issueNumero: 10 }),
    );
  });

  it("en_pr pasa el prNumero a la transicion", async () => {
    prepararIncidencia({ estado: "issue_creada", issueNumero: 10 });

    await enviar({ estado: "en_pr", prNumero: 11 });

    expect(transicionarIncidencia).toHaveBeenCalledWith(
      DB_DE_PRUEBA,
      expect.objectContaining({ a: "en_pr", prNumero: 11 }),
    );
  });

  it("observando pasa el shaArreglo a la transicion", async () => {
    prepararIncidencia({ estado: "en_pr", prNumero: 11 });

    await enviar({ estado: "observando", shaArreglo: SHA });

    expect(transicionarIncidencia).toHaveBeenCalledWith(
      DB_DE_PRUEBA,
      expect.objectContaining({ a: "observando", shaArreglo: SHA }),
    );
  });

  it("una transicion no permitida por la base responde 409 y no registra evento", async () => {
    vi.mocked(transicionarIncidencia).mockRejectedValue(
      new TransicionIncidenciaInvalidaError("[ERROR] transicion no permitida", "transicion"),
    );

    const respuesta = await enviar({ estado: "explicado" });

    expect(respuesta.status).toBe(409);
    expect(await respuesta.json()).toEqual({ error: "transicion_no_permitida" });
    expect(registrarEventoIncidencia).not.toHaveBeenCalled();
  });

  it("un requisito incumplido (issue_creada sin issue) responde 409 transicion_no_permitida", async () => {
    vi.mocked(transicionarIncidencia).mockRejectedValue(
      new TransicionIncidenciaInvalidaError("[ERROR] issue_creada exige issue_numero", "requisito"),
    );

    const respuesta = await enviar({ estado: "issue_creada" });

    expect(respuesta.status).toBe(409);
    expect(await respuesta.json()).toEqual({ error: "transicion_no_permitida" });
    expect(registrarEventoIncidencia).not.toHaveBeenCalled();
  });

  it("un conflicto de concurrencia responde 409 transicion_no_permitida", async () => {
    vi.mocked(transicionarIncidencia).mockRejectedValue(
      new TransicionIncidenciaInvalidaError("[ERROR] cambio durante la transicion", "concurrencia"),
    );

    const respuesta = await enviar({ estado: "diagnosticando" });

    expect(respuesta.status).toBe(409);
    expect(await respuesta.json()).toEqual({ error: "transicion_no_permitida" });
  });
});

describe("POST /api/incidencias/[id]/estado: regla de resuelta", () => {
  it("resuelta desde observando con PR y sha se permite y registra merge", async () => {
    prepararIncidencia({ estado: "observando", prNumero: 11, shaArreglo: SHA });

    const respuesta = await enviar({ estado: "resuelta" });

    expect(respuesta.status).toBe(200);
    expect(transicionarIncidencia).toHaveBeenCalledWith(
      DB_DE_PRUEBA,
      expect.objectContaining({
        a: "resuelta",
        de: "observando",
        evento: { tipo: "merge", texto: "estado observando -> resuelta (api)" },
      }),
    );
  });

  it("resuelta desde observando sin prNumero responde 409 y no transiciona", async () => {
    prepararIncidencia({ estado: "observando", prNumero: null, shaArreglo: SHA });

    const respuesta = await enviar({ estado: "resuelta" });

    expect(respuesta.status).toBe(409);
    expect(await respuesta.json()).toEqual({ error: "transicion_no_permitida" });
    expect(transicionarIncidencia).not.toHaveBeenCalled();
  });

  it("resuelta desde observando sin shaArreglo responde 409 y no transiciona", async () => {
    prepararIncidencia({ estado: "observando", prNumero: 11, shaArreglo: null });

    expect((await enviar({ estado: "resuelta" })).status).toBe(409);
    expect(transicionarIncidencia).not.toHaveBeenCalled();
  });

  it.each([
    ["explicado", "externo", null],
    ["explicado", "configuracion", null],
    ["escalada", "externo", null],
    ["escalada", "configuracion", null],
    ["explicado", "codigo", null],
    ["explicado", "datos", null],
    ["explicado", "desconocido", null],
    ["explicado", null, null],
    ["explicado", "externo", 11],
    ["escalada", "codigo", null],
    ["nuevo", "externo", null],
    ["diagnosticando", "externo", null],
  ])(
    "resuelta desde %s con clasificacion %s y prNumero %s responde 409",
    async (anterior, clasificacion, prNumero) => {
      prepararIncidencia({ estado: anterior, clasificacion, prNumero });

      const respuesta = await enviar({ estado: "resuelta" });

      expect(respuesta.status).toBe(409);
      expect(await respuesta.json()).toEqual({ error: "transicion_no_permitida" });
      expect(transicionarIncidencia).not.toHaveBeenCalled();
      expect(registrarEventoIncidencia).not.toHaveBeenCalled();
    },
  );
});

describe("POST /api/incidencias/[id]/estado: escalada e ignorada", () => {
  it("escalada registra un evento de tipo escalada", async () => {
    prepararIncidencia({ estado: "explicado" });

    const respuesta = await enviar({ estado: "escalada" });

    expect(respuesta.status).toBe(200);
    expect(transicionarIncidencia).toHaveBeenCalledWith(
      DB_DE_PRUEBA,
      expect.objectContaining({
        evento: { tipo: "escalada", texto: "estado explicado -> escalada (api)" },
      }),
    );
  });

  it("ignorada no se acepta desde esta API y responde 400 sin transicionar", async () => {
    const respuesta = await enviar({ estado: "ignorada" });

    expect(respuesta.status).toBe(400);
    expect(transicionarIncidencia).not.toHaveBeenCalled();
  });
});
