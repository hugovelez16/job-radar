import { randomBytes, randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NOMBRE_COOKIE, obtenerAcceso, reiniciarAccesoParaTests } from "../auth/acceso";
import { firmarSesion } from "../auth/sesion";
import { codigoTotp } from "../auth/totp";
import { resolverAccionAsistente } from "./accion-ruta";
import { llamarWorker } from "./cliente";

vi.mock("./cliente", () => ({
  llamarWorker: vi.fn(),
}));

const ALFABETO = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const CLAVES_ENTORNO = [
  "TOTP_SECRET",
  "COOKIE_SECRET",
  "ASISTENTE_ACTIVO",
  "ASISTENTE_SECRETO_INTERNO",
] as const;
const entornoAnterior = Object.fromEntries(
  CLAVES_ENTORNO.map((clave) => [clave, process.env[clave]]),
);
const ORIGEN_PROPIO = "http://localhost";

let totpSecret: string;

function base32Aleatorio(): string {
  return Array.from(randomBytes(32), (byte) => ALFABETO[byte % 32]).join("");
}

beforeEach(() => {
  totpSecret = base32Aleatorio();
  process.env.TOTP_SECRET = totpSecret;
  process.env.COOKIE_SECRET = randomBytes(32).toString("hex");
  process.env.ASISTENTE_ACTIVO = "1";
  process.env.ASISTENTE_SECRETO_INTERNO = randomBytes(32).toString("hex");
  reiniciarAccesoParaTests();
  vi.mocked(llamarWorker).mockReset();
});

afterAll(() => {
  for (const clave of CLAVES_ENTORNO) {
    const valor = entornoAnterior[clave];
    if (valor === undefined) {
      delete process.env[clave];
    } else {
      process.env[clave] = valor;
    }
  }
  reiniciarAccesoParaTests();
});

function cookieValida(): string {
  const resultado = obtenerAcceso().iniciarSesion(codigoTotp(totpSecret, Date.now()), "9.9.9.9");
  if (!resultado.ok) {
    throw new Error("[ERROR] no se pudo iniciar sesion en el test");
  }
  return `${NOMBRE_COOKIE}=${resultado.cookie}`;
}

function cookieOtroSecreto(): string {
  return `${NOMBRE_COOKIE}=${firmarSesion(randomBytes(32).toString("hex"), Date.now(), 60_000)}`;
}

function peticion(
  cuerpo: string,
  opciones: { cookie?: string; origen?: string | null } = {},
): NextRequest {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    host: "localhost",
    "x-forwarded-for": "9.9.9.9",
  };
  const origen = opciones.origen === undefined ? ORIGEN_PROPIO : opciones.origen;
  if (origen !== null) {
    headers.origin = origen;
  }
  if (opciones.cookie !== undefined) {
    headers.cookie = opciones.cookie;
  }
  return new NextRequest("http://localhost/api/asistente/acciones/7/confirmar", {
    method: "POST",
    headers,
    body: cuerpo,
  });
}

const SESION = randomUUID();

function conCookie(cuerpo: unknown): NextRequest {
  return peticion(JSON.stringify(cuerpo), { cookie: cookieValida() });
}

const ACCIONES = [
  { accion: "confirmar", estadoOk: "ejecutada" },
  { accion: "cancelar", estadoOk: "cancelada" },
] as const;

describe("resolverAccionAsistente(confirmar) de un recalculo", () => {
  it("con 200 del recalculo devuelve el resultado del worker", async () => {
    vi.mocked(llamarWorker).mockResolvedValue({
      estado: 200,
      cuerpo: { id: "7", estado: "ejecutada", resultado: "puntuacion de 40 a 72" },
    });

    const respuesta = await resolverAccionAsistente("confirmar", conCookie({ sesionId: SESION }), "7");

    expect(respuesta.status).toBe(200);
    expect(await respuesta.json()).toEqual({
      id: "7",
      estado: "ejecutada",
      resultado: "puntuacion de 40 a 72",
    });
  });

  it("con 429 tope_global responde 429 tope_global", async () => {
    vi.mocked(llamarWorker).mockResolvedValue({ estado: 429, cuerpo: { error: "tope_global" } });

    const respuesta = await resolverAccionAsistente("confirmar", conCookie({ sesionId: SESION }), "7");

    expect(respuesta.status).toBe(429);
    expect(await respuesta.json()).toEqual({ error: "tope_global" });
  });

  it("con 502 fallida responde 502 fallida", async () => {
    vi.mocked(llamarWorker).mockResolvedValue({ estado: 502, cuerpo: { error: "fallida" } });

    const respuesta = await resolverAccionAsistente("confirmar", conCookie({ sesionId: SESION }), "7");

    expect(respuesta.status).toBe(502);
    expect(await respuesta.json()).toEqual({ error: "fallida" });
  });
});

describe.each(ACCIONES)("resolverAccionAsistente($accion)", ({ accion, estadoOk }) => {
  it("sin cookie responde 401 y no llama al worker", async () => {
    const respuesta = await resolverAccionAsistente(
      accion,
      peticion(JSON.stringify({ sesionId: SESION })),
      "7",
    );

    expect(respuesta.status).toBe(401);
    expect(llamarWorker).not.toHaveBeenCalled();
  });

  it("con cookie de otro secreto responde 401", async () => {
    const respuesta = await resolverAccionAsistente(
      accion,
      peticion(JSON.stringify({ sesionId: SESION }), { cookie: cookieOtroSecreto() }),
      "7",
    );

    expect(respuesta.status).toBe(401);
    expect(llamarWorker).not.toHaveBeenCalled();
  });

  it("comprueba la sesion antes que el origen", async () => {
    const respuesta = await resolverAccionAsistente(
      accion,
      peticion(JSON.stringify({ sesionId: SESION }), { origen: "https://evil.invalid" }),
      "7",
    );

    expect(respuesta.status).toBe(401);
  });

  it.each([["origen ajeno", "https://evil.invalid"], ["sin origen", null]])(
    "con %s responde 403 y no llama al worker",
    async (_, origen) => {
      const respuesta = await resolverAccionAsistente(
        accion,
        peticion(JSON.stringify({ sesionId: SESION }), { cookie: cookieValida(), origen }),
        "7",
      );

      expect(respuesta.status).toBe(403);
      expect(llamarWorker).not.toHaveBeenCalled();
    },
  );

  it("con el asistente desactivado responde 503 antes de validar id y cuerpo", async () => {
    process.env.ASISTENTE_ACTIVO = "0";

    const respuesta = await resolverAccionAsistente(
      accion,
      peticion("no es json", { cookie: cookieValida() }),
      "abc",
    );

    expect(respuesta.status).toBe(503);
    expect(await respuesta.json()).toEqual({ error: "asistente_desactivado" });
    expect(llamarWorker).not.toHaveBeenCalled();
  });

  it.each(["0", "-1", "abc", "1.5", "01", "12345678901", "", "1 ", "../1"])(
    "con id de ruta %j responde 400 peticion_invalida y no llama al worker",
    async (id) => {
      const respuesta = await resolverAccionAsistente(accion, conCookie({ sesionId: SESION }), id);

      expect(respuesta.status).toBe(400);
      expect(await respuesta.json()).toEqual({ error: "peticion_invalida" });
      expect(llamarWorker).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["cuerpo que no es JSON", "no es json"],
    ["sin sesionId", JSON.stringify({})],
    ["sesionId null", JSON.stringify({ sesionId: null })],
    ["sesionId que no es uuid", JSON.stringify({ sesionId: "abc" })],
    ["sesionId numerico", JSON.stringify({ sesionId: 7 })],
    ["cuerpo que es un array", JSON.stringify([SESION])],
  ])("con %s responde 400 peticion_invalida y no llama al worker", async (_, cuerpo) => {
    const respuesta = await resolverAccionAsistente(
      accion,
      peticion(cuerpo, { cookie: cookieValida() }),
      "7",
    );

    expect(respuesta.status).toBe(400);
    expect(await respuesta.json()).toEqual({ error: "peticion_invalida" });
    expect(llamarWorker).not.toHaveBeenCalled();
  });

  it("reenvia al worker solo el sesionId, ignorando otros campos del cliente", async () => {
    vi.mocked(llamarWorker).mockResolvedValue({
      estado: 200,
      cuerpo: { id: "7", estado: estadoOk },
    });

    await resolverAccionAsistente(
      accion,
      conCookie({ sesionId: SESION, estado: "descartada", ofertaId: 3, parametros: {} }),
      "7",
    );

    expect(llamarWorker).toHaveBeenCalledTimes(1);
    expect(vi.mocked(llamarWorker).mock.calls[0]?.[0]).toEqual({
      metodo: "POST",
      ruta: `acciones/7/${accion}`,
      cuerpo: { sesionId: SESION },
    });
  });

  it("con 200 devuelve id y estado, y recorta resultado a 300 caracteres si es string", async () => {
    vi.mocked(llamarWorker).mockResolvedValue({
      estado: 200,
      cuerpo: { id: 7, estado: estadoOk, resultado: "r".repeat(400), interno: "no debe salir" },
    });

    const respuesta = await resolverAccionAsistente(accion, conCookie({ sesionId: SESION }), "7");
    const cuerpo = (await respuesta.json()) as Record<string, unknown>;

    expect(respuesta.status).toBe(200);
    expect(cuerpo).toEqual({ id: "7", estado: estadoOk, resultado: "r".repeat(300) });
  });

  it("con 200 omite resultado si no es string", async () => {
    vi.mocked(llamarWorker).mockResolvedValue({
      estado: 200,
      cuerpo: { id: "7", estado: estadoOk, resultado: { x: 1 } },
    });

    const respuesta = await resolverAccionAsistente(accion, conCookie({ sesionId: SESION }), "7");

    expect(await respuesta.json()).toEqual({ id: "7", estado: estadoOk });
  });

  it("con 200 y estado inesperado responde 502 error_asistente", async () => {
    vi.mocked(llamarWorker).mockResolvedValue({
      estado: 200,
      cuerpo: { id: "7", estado: "otra_cosa" },
    });

    const respuesta = await resolverAccionAsistente(accion, conCookie({ sesionId: SESION }), "7");

    expect(respuesta.status).toBe(502);
    expect(await respuesta.json()).toEqual({ error: "error_asistente" });
  });

  it.each(["no_pendiente", "obsoleta"])("con 409 %s lo traduce sin el resto del cuerpo", async (codigo) => {
    vi.mocked(llamarWorker).mockResolvedValue({
      estado: 409,
      cuerpo: { error: codigo, estado: "ejecutada", detalle: "interno" },
    });

    const respuesta = await resolverAccionAsistente(accion, conCookie({ sesionId: SESION }), "7");

    expect(respuesta.status).toBe(409);
    expect(await respuesta.json()).toEqual({ error: codigo });
  });

  it("con 409 de codigo desconocido responde 502 error_asistente", async () => {
    vi.mocked(llamarWorker).mockResolvedValue({ estado: 409, cuerpo: { error: "rara" } });

    const respuesta = await resolverAccionAsistente(accion, conCookie({ sesionId: SESION }), "7");

    expect(respuesta.status).toBe(502);
    expect(await respuesta.json()).toEqual({ error: "error_asistente" });
  });

  it("con 410 responde 410 caducada", async () => {
    vi.mocked(llamarWorker).mockResolvedValue({ estado: 410, cuerpo: { error: "caducada" } });

    const respuesta = await resolverAccionAsistente(accion, conCookie({ sesionId: SESION }), "7");

    expect(respuesta.status).toBe(410);
    expect(await respuesta.json()).toEqual({ error: "caducada" });
  });

  it("con 404 responde 404 accion_no_encontrada", async () => {
    vi.mocked(llamarWorker).mockResolvedValue({
      estado: 404,
      cuerpo: { error: "accion_no_encontrada" },
    });

    const respuesta = await resolverAccionAsistente(accion, conCookie({ sesionId: SESION }), "7");

    expect(respuesta.status).toBe(404);
    expect(await respuesta.json()).toEqual({ error: "accion_no_encontrada" });
  });

  it("con 400 responde 400 peticion_invalida", async () => {
    vi.mocked(llamarWorker).mockResolvedValue({ estado: 400, cuerpo: { error: "peticion_invalida" } });

    const respuesta = await resolverAccionAsistente(accion, conCookie({ sesionId: SESION }), "7");

    expect(respuesta.status).toBe(400);
    expect(await respuesta.json()).toEqual({ error: "peticion_invalida" });
  });

  it("con 502 fallida responde 502 fallida", async () => {
    vi.mocked(llamarWorker).mockResolvedValue({ estado: 502, cuerpo: { error: "fallida" } });

    const respuesta = await resolverAccionAsistente(accion, conCookie({ sesionId: SESION }), "7");

    expect(respuesta.status).toBe(502);
    expect(await respuesta.json()).toEqual({ error: "fallida" });
  });

  it.each([500, 401, 503, 504])("con %i del worker responde 502 error_asistente", async (estado) => {
    vi.mocked(llamarWorker).mockResolvedValue({ estado, cuerpo: { error: "detalle-interno" } });

    const respuesta = await resolverAccionAsistente(accion, conCookie({ sesionId: SESION }), "7");
    const texto = await respuesta.text();

    expect(respuesta.status).toBe(502);
    expect(JSON.parse(texto)).toEqual({ error: "error_asistente" });
    expect(texto).not.toContain("detalle-interno");
  });

  it("con error de red responde 502 error_asistente", async () => {
    vi.mocked(llamarWorker).mockResolvedValue({ error: "red" });

    const respuesta = await resolverAccionAsistente(accion, conCookie({ sesionId: SESION }), "7");

    expect(respuesta.status).toBe(502);
    expect(await respuesta.json()).toEqual({ error: "error_asistente" });
  });
});
