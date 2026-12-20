import { randomBytes, randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { llamarWorker } from "../../../../lib/asistente/cliente";
import { NOMBRE_COOKIE, obtenerAcceso, reiniciarAccesoParaTests } from "../../../../lib/auth/acceso";
import { firmarSesion } from "../../../../lib/auth/sesion";
import { codigoTotp } from "../../../../lib/auth/totp";
import { GET } from "./route";

vi.mock("../../../../lib/asistente/cliente", () => ({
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
const DURACION_MS = 60_000;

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

// Cookie de sesion valida obtenida por el mismo camino que el login.
function cookieValida(): string {
  const resultado = obtenerAcceso().iniciarSesion(codigoTotp(totpSecret, Date.now()), "9.9.9.9");
  if (!resultado.ok) {
    throw new Error("[ERROR] no se pudo iniciar sesion en el test");
  }
  return `${NOMBRE_COOKIE}=${resultado.cookie}`;
}

// Cookie con formato correcto pero firmada con otro secreto.
function cookieFirmadaConOtroSecreto(): string {
  const otro = randomBytes(32).toString("hex");
  return `${NOMBRE_COOKIE}=${firmarSesion(otro, Date.now(), DURACION_MS)}`;
}

// La consulta se pasa tal cual (por ejemplo "?sesion=<uuid>" o ""). No se exige cabecera Origin en GET.
function peticion(consulta: string, cookie?: string): NextRequest {
  const headers: Record<string, string> = {
    host: "localhost",
    "x-forwarded-for": "9.9.9.9",
  };
  if (cookie !== undefined) {
    headers.cookie = cookie;
  }
  return new NextRequest(`http://localhost/api/asistente/estado${consulta}`, {
    method: "GET",
    headers,
  });
}

describe("GET /api/asistente/estado sin sesion valida", () => {
  it("sin cookie responde 401 y no llama al worker", async () => {
    const respuesta = await GET(peticion(""));

    expect(respuesta.status).toBe(401);
    expect(llamarWorker).not.toHaveBeenCalled();
  });

  it("con cookie firmada con otro secreto responde 401", async () => {
    const respuesta = await GET(peticion("", cookieFirmadaConOtroSecreto()));

    expect(respuesta.status).toBe(401);
    expect(llamarWorker).not.toHaveBeenCalled();
  });
});

describe("GET /api/asistente/estado con sesion valida", () => {
  it("con el asistente desactivado responde 503 y no llama al worker", async () => {
    process.env.ASISTENTE_ACTIVO = "0";

    const respuesta = await GET(peticion("", cookieValida()));

    expect(respuesta.status).toBe(503);
    expect(llamarWorker).not.toHaveBeenCalled();
  });

  it("sin parametro sesion pide estado sin consulta al worker", async () => {
    vi.mocked(llamarWorker).mockResolvedValue({
      estado: 200,
      cuerpo: { mensajesRestantesSesion: 17, mensajesRestantesDia: 93 },
    });

    await GET(peticion("", cookieValida()));

    expect(llamarWorker).toHaveBeenCalledTimes(1);
    expect(vi.mocked(llamarWorker).mock.calls[0]?.[0]).toEqual({
      metodo: "GET",
      ruta: "estado",
    });
  });

  it("con sesion uuid pide estado de esa sesion al worker", async () => {
    vi.mocked(llamarWorker).mockResolvedValue({
      estado: 200,
      cuerpo: { mensajesRestantesSesion: 17, mensajesRestantesDia: 93 },
    });
    const sesionId = randomUUID();

    await GET(peticion(`?sesion=${sesionId}`, cookieValida()));

    expect(vi.mocked(llamarWorker).mock.calls[0]?.[0]).toEqual({
      metodo: "GET",
      ruta: `estado?sesion=${sesionId}`,
    });
  });

  it.each(["abc", "", "1234", "no-es-un-uuid-aunque-lo-parezca-0000000000"])(
    "con sesion '%s' responde 400 y no llama al worker",
    async (sesion) => {
      const respuesta = await GET(peticion(`?sesion=${sesion}`, cookieValida()));

      expect(respuesta.status).toBe(400);
      expect(llamarWorker).not.toHaveBeenCalled();
    },
  );

  it("con 200 del worker devuelve solo los dos contadores", async () => {
    vi.mocked(llamarWorker).mockResolvedValue({
      estado: 200,
      cuerpo: {
        mensajesRestantesSesion: 17,
        mensajesRestantesDia: 93,
        uso: { tokens: 10 },
        campoInterno: "no debe salir",
      },
    });

    const respuesta = await GET(peticion("", cookieValida()));

    expect(respuesta.status).toBe(200);
    expect(await respuesta.json()).toEqual({
      mensajesRestantesSesion: 17,
      mensajesRestantesDia: 93,
    });
  });

  it.each([500, 503, 504])("con %i del worker responde 502 error_asistente", async (estado) => {
    vi.mocked(llamarWorker).mockResolvedValue({ estado, cuerpo: null });

    const respuesta = await GET(peticion("", cookieValida()));

    expect(respuesta.status).toBe(502);
    expect(await respuesta.json()).toEqual({ error: "error_asistente" });
  });

  it("con error de red hacia el worker responde 502 error_asistente", async () => {
    vi.mocked(llamarWorker).mockResolvedValue({ error: "red" });

    const respuesta = await GET(peticion("", cookieValida()));

    expect(respuesta.status).toBe(502);
    expect(await respuesta.json()).toEqual({ error: "error_asistente" });
  });
});
