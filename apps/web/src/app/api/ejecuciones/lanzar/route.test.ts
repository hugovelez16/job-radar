import { randomBytes } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { llamarWorker } from "../../../../lib/asistente/cliente";
import { NOMBRE_COOKIE, obtenerAcceso, reiniciarAccesoParaTests } from "../../../../lib/auth/acceso";
import { firmarSesion } from "../../../../lib/auth/sesion";
import { codigoTotp } from "../../../../lib/auth/totp";
import { POST } from "./route";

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
let secretoInterno: string;

function base32Aleatorio(): string {
  return Array.from(randomBytes(32), (byte) => ALFABETO[byte % 32]).join("");
}

beforeEach(() => {
  totpSecret = base32Aleatorio();
  secretoInterno = randomBytes(32).toString("hex");
  process.env.TOTP_SECRET = totpSecret;
  process.env.COOKIE_SECRET = randomBytes(32).toString("hex");
  process.env.ASISTENTE_ACTIVO = "1";
  process.env.ASISTENTE_SECRETO_INTERNO = secretoInterno;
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

interface OpcionesPeticion {
  cookie?: string;
}

function peticion(cuerpo: string, opciones: OpcionesPeticion = {}): NextRequest {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    host: "localhost",
    origin: "http://localhost",
    "x-forwarded-for": "9.9.9.9",
  };
  if (opciones.cookie !== undefined) {
    headers.cookie = opciones.cookie;
  }
  return new NextRequest("http://localhost/api/ejecuciones/lanzar", {
    method: "POST",
    headers,
    body: cuerpo,
  });
}

function pedirConCookie(cuerpo: unknown): NextRequest {
  return peticion(JSON.stringify(cuerpo), { cookie: cookieValida() });
}

const CUERPO_PASADA = { tipo: "pasada_completa" };
const CUERPO_PUNTUAR = { tipo: "puntuar_pendientes" };

describe("POST /api/ejecuciones/lanzar sin sesion valida", () => {
  it("sin cookie responde 401 con cuerpo vacio y no llama al worker", async () => {
    const respuesta = await POST(peticion(JSON.stringify(CUERPO_PASADA)));

    expect(respuesta.status).toBe(401);
    expect(await respuesta.text()).toBe("");
    expect(llamarWorker).not.toHaveBeenCalled();
  });

  it("con cookie firmada con otro secreto responde 401 y no llama al worker", async () => {
    const respuesta = await POST(
      peticion(JSON.stringify(CUERPO_PASADA), { cookie: cookieFirmadaConOtroSecreto() }),
    );

    expect(respuesta.status).toBe(401);
    expect(llamarWorker).not.toHaveBeenCalled();
  });
});

describe("POST /api/ejecuciones/lanzar con sesion valida", () => {
  it("con el asistente desactivado responde 503 asistente_desactivado y no llama al worker", async () => {
    process.env.ASISTENTE_ACTIVO = "0";

    const respuesta = await POST(pedirConCookie(CUERPO_PASADA));

    expect(respuesta.status).toBe(503);
    expect(await respuesta.json()).toEqual({ error: "asistente_desactivado" });
    expect(llamarWorker).not.toHaveBeenCalled();
  });

  it("con el asistente desactivado responde 503 antes de validar el cuerpo", async () => {
    process.env.ASISTENTE_ACTIVO = "0";

    const respuesta = await POST(peticion("no es json", { cookie: cookieValida() }));

    expect(respuesta.status).toBe(503);
    expect(llamarWorker).not.toHaveBeenCalled();
  });

  it.each([
    ["cuerpo que no es JSON", "no es json"],
    ["tipo desconocido", JSON.stringify({ tipo: "borrar_todo" })],
    ["tipo vacio", JSON.stringify({ tipo: "" })],
    ["tipo en mayusculas", JSON.stringify({ tipo: "PASADA_COMPLETA" })],
    ["tipo que no es string", JSON.stringify({ tipo: 1 })],
    ["sin campo tipo", JSON.stringify({})],
    ["cuerpo que es un array", JSON.stringify([CUERPO_PASADA])],
    ["cuerpo null", "null"],
  ])("con %s responde 400 peticion_invalida y no llama al worker", async (_, cuerpo) => {
    const respuesta = await POST(peticion(cuerpo, { cookie: cookieValida() }));

    expect(respuesta.status).toBe(400);
    expect(await respuesta.json()).toEqual({ error: "peticion_invalida" });
    expect(llamarWorker).not.toHaveBeenCalled();
  });

  it("con tipo pasada_completa llama al worker por POST a ejecuciones/pasada-completa con cuerpo vacio", async () => {
    vi.mocked(llamarWorker).mockResolvedValue({ estado: 202, cuerpo: {} });

    await POST(pedirConCookie(CUERPO_PASADA));

    expect(llamarWorker).toHaveBeenCalledTimes(1);
    expect(vi.mocked(llamarWorker).mock.calls[0]?.[0]).toEqual({
      metodo: "POST",
      ruta: "ejecuciones/pasada-completa",
      cuerpo: {},
    });
  });

  it("con tipo puntuar_pendientes llama al worker por POST a ejecuciones/puntuar-pendientes con cuerpo vacio", async () => {
    vi.mocked(llamarWorker).mockResolvedValue({ estado: 202, cuerpo: {} });

    await POST(pedirConCookie(CUERPO_PUNTUAR));

    expect(llamarWorker).toHaveBeenCalledTimes(1);
    expect(vi.mocked(llamarWorker).mock.calls[0]?.[0]).toEqual({
      metodo: "POST",
      ruta: "ejecuciones/puntuar-pendientes",
      cuerpo: {},
    });
  });

  it("con 202 del worker responde 200 con resultado lanzada", async () => {
    vi.mocked(llamarWorker).mockResolvedValue({ estado: 202, cuerpo: {} });

    const respuesta = await POST(pedirConCookie(CUERPO_PASADA));

    expect(respuesta.status).toBe(200);
    expect(await respuesta.json()).toEqual({ resultado: "lanzada" });
  });

  it("con 202 del worker y campos extra responde solo con resultado lanzada", async () => {
    vi.mocked(llamarWorker).mockResolvedValue({
      estado: 202,
      cuerpo: { id: 7, pid: 1234, detalleInterno: "no debe salir" },
    });

    const respuesta = await POST(pedirConCookie(CUERPO_PASADA));

    expect(await respuesta.json()).toEqual({ resultado: "lanzada" });
  });

  it("con 409 del worker responde 200 con resultado en_curso", async () => {
    vi.mocked(llamarWorker).mockResolvedValue({ estado: 409, cuerpo: { error: "ocupado" } });

    const respuesta = await POST(pedirConCookie(CUERPO_PASADA));

    expect(respuesta.status).toBe(200);
    expect(await respuesta.json()).toEqual({ resultado: "en_curso" });
  });

  it("con 429 y cuerpo de limite responde 200 con resultado, hechas y maximo", async () => {
    vi.mocked(llamarWorker).mockResolvedValue({
      estado: 429,
      cuerpo: { resultado: "limite", hechas: 2, maximo: 2 },
    });

    const respuesta = await POST(pedirConCookie(CUERPO_PASADA));

    expect(respuesta.status).toBe(200);
    expect(await respuesta.json()).toEqual({ resultado: "limite", hechas: 2, maximo: 2 });
  });

  it("con 429 de limite no reenvia campos extra del worker", async () => {
    vi.mocked(llamarWorker).mockResolvedValue({
      estado: 429,
      cuerpo: { resultado: "limite", hechas: 1, maximo: 2, rutaSecreta: "/interno" },
    });

    const respuesta = await POST(pedirConCookie(CUERPO_PASADA));

    expect(await respuesta.json()).toEqual({ resultado: "limite", hechas: 1, maximo: 2 });
  });

  it.each([
    ["hechas es cadena", { resultado: "limite", hechas: "2", maximo: 2 }],
    ["falta maximo", { resultado: "limite", hechas: 2 }],
    ["resultado distinto de limite", { resultado: "otro", hechas: 2, maximo: 2 }],
    ["cuerpo vacio", null],
  ])("con 429 y %s responde 502 error_worker", async (_, cuerpo) => {
    vi.mocked(llamarWorker).mockResolvedValue({ estado: 429, cuerpo });

    const respuesta = await POST(pedirConCookie(CUERPO_PASADA));

    expect(respuesta.status).toBe(502);
    expect(await respuesta.json()).toEqual({ error: "error_worker" });
  });

  it("con 503 y resultado no_disponible responde 200 con resultado no_disponible", async () => {
    vi.mocked(llamarWorker).mockResolvedValue({
      estado: 503,
      cuerpo: { resultado: "no_disponible" },
    });

    const respuesta = await POST(pedirConCookie(CUERPO_PUNTUAR));

    expect(respuesta.status).toBe(200);
    expect(await respuesta.json()).toEqual({ resultado: "no_disponible" });
  });

  it.each([500, 401, 404, 400, 504])(
    "con %i del worker responde 502 error_worker",
    async (estado) => {
      vi.mocked(llamarWorker).mockResolvedValue({ estado, cuerpo: null });

      const respuesta = await POST(pedirConCookie(CUERPO_PASADA));

      expect(respuesta.status).toBe(502);
      expect(await respuesta.json()).toEqual({ error: "error_worker" });
    },
  );

  it("con 503 sin resultado no_disponible responde 502 error_worker", async () => {
    vi.mocked(llamarWorker).mockResolvedValue({ estado: 503, cuerpo: { error: "otra" } });

    const respuesta = await POST(pedirConCookie(CUERPO_PASADA));

    expect(respuesta.status).toBe(502);
    expect(await respuesta.json()).toEqual({ error: "error_worker" });
  });

  it("con 202 y cuerpo que no es JSON responde 200 lanzada (el estado manda)", async () => {
    vi.mocked(llamarWorker).mockResolvedValue({ estado: 202, cuerpo: null });

    const respuesta = await POST(pedirConCookie(CUERPO_PASADA));

    expect(respuesta.status).toBe(200);
    expect(await respuesta.json()).toEqual({ resultado: "lanzada" });
  });

  it("con error de red hacia el worker responde 502 error_worker", async () => {
    vi.mocked(llamarWorker).mockResolvedValue({ error: "red" });

    const respuesta = await POST(pedirConCookie(CUERPO_PASADA));

    expect(respuesta.status).toBe(502);
    expect(await respuesta.json()).toEqual({ error: "error_worker" });
  });

  it("nunca reenvia el detalle de error del worker ni el secreto interno", async () => {
    const detalleInterno = "detalle-interno-del-worker-no-reenviar";
    vi.mocked(llamarWorker).mockResolvedValue({
      estado: 500,
      cuerpo: { error: detalleInterno, secreto: secretoInterno },
    });

    const respuesta = await POST(pedirConCookie(CUERPO_PASADA));
    const texto = await respuesta.text();

    expect(respuesta.status).toBe(502);
    expect(texto).not.toContain(detalleInterno);
    expect(texto).not.toContain(secretoInterno);
  });

  it("las respuestas no exponen cabeceras de firma ni el secreto interno", async () => {
    vi.mocked(llamarWorker).mockResolvedValue({ estado: 202, cuerpo: {} });

    const respuesta = await POST(pedirConCookie(CUERPO_PASADA));

    expect(respuesta.headers.get("x-asistente-firma")).toBeNull();
    expect(respuesta.headers.get("x-asistente-nonce")).toBeNull();
    expect(await respuesta.text()).not.toContain(secretoInterno);
  });
});
