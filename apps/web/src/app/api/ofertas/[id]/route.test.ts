import { randomBytes } from "node:crypto";
import { guardarEstadoYNotas, type Db } from "@job-radar/db";
import { NextRequest } from "next/server";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { obtenerDb } from "../../../../lib/db";
import { NOMBRE_COOKIE, obtenerAcceso, reiniciarAccesoParaTests } from "../../../../lib/auth/acceso";
import { codigoTotp } from "../../../../lib/auth/totp";
import { firmarSesion } from "../../../../lib/auth/sesion";
import { POST } from "./route";

vi.mock("../../../../lib/db", () => ({
  obtenerDb: vi.fn(),
}));

vi.mock("@job-radar/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@job-radar/db")>()),
  guardarEstadoYNotas: vi.fn(),
}));

const ALFABETO = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const entornoAnterior = {
  totp: process.env.TOTP_SECRET,
  cookie: process.env.COOKIE_SECRET,
};
const DURACION_MS = 60_000;
const DB_DE_PRUEBA = { marca: "db-de-prueba" } as unknown as Db;

let totpSecret: string;

function base32Aleatorio(): string {
  return Array.from(randomBytes(32), (byte) => ALFABETO[byte % 32]).join("");
}

beforeEach(() => {
  totpSecret = base32Aleatorio();
  process.env.TOTP_SECRET = totpSecret;
  process.env.COOKIE_SECRET = randomBytes(32).toString("hex");
  reiniciarAccesoParaTests();
  vi.mocked(obtenerDb).mockReturnValue(DB_DE_PRUEBA);
  vi.mocked(guardarEstadoYNotas).mockReset();
});

afterAll(() => {
  for (const [nombre, valor] of [
    ["TOTP_SECRET", entornoAnterior.totp],
    ["COOKIE_SECRET", entornoAnterior.cookie],
  ] as const) {
    if (valor === undefined) {
      delete process.env[nombre];
    } else {
      process.env[nombre] = valor;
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

function peticion(
  id: string,
  campos: Record<string, string>,
  cookie?: string,
  cabecerasExtra: Record<string, string> = {},
  url = `http://localhost/api/ofertas/${id}`,
): NextRequest {
  const headers: Record<string, string> = {
    "content-type": "application/x-www-form-urlencoded",
    "x-forwarded-for": "9.9.9.9",
    ...cabecerasExtra,
  };
  if (cookie !== undefined) {
    headers.cookie = cookie;
  }
  return new NextRequest(url, {
    method: "POST",
    headers,
    body: new URLSearchParams(campos).toString(),
  });
}

function contexto(id: string): { params: Promise<{ id: string }> } {
  return { params: Promise.resolve({ id }) };
}

describe("POST /api/ofertas/[id] sin sesion valida", () => {
  it("sin cookie responde 401 y no guarda nada", async () => {
    const respuesta = await POST(
      peticion("42", { estado: "aplicada" }),
      contexto("42"),
    );

    expect(respuesta.status).toBe(401);
    expect(guardarEstadoYNotas).not.toHaveBeenCalled();
  });

  it("con cookie de sesion invalida responde 401 y no guarda nada", async () => {
    const respuesta = await POST(
      peticion("42", { estado: "aplicada" }, cookieFirmadaConOtroSecreto()),
      contexto("42"),
    );

    expect(respuesta.status).toBe(401);
    expect(guardarEstadoYNotas).not.toHaveBeenCalled();
  });
});

describe("POST /api/ofertas/[id] con sesion valida", () => {
  it.each(["abc", "0", "-3", "1.5"])(
    "con id '%s' responde 404 y no guarda nada",
    async (id) => {
      const respuesta = await POST(
        peticion(id, { estado: "aplicada" }, cookieValida()),
        contexto(id),
      );

      expect(respuesta.status).toBe(404);
      expect(guardarEstadoYNotas).not.toHaveBeenCalled();
    },
  );

  it("con un estado desconocido redirige con 303 a /ofertas/<id>?error=estado_invalido sin guardar", async () => {
    const respuesta = await POST(
      peticion("42", { estado: "rechazada" }, cookieValida()),
      contexto("42"),
    );

    expect(respuesta.status).toBe(303);
    expect(respuesta.headers.get("location")).toBe("http://localhost/ofertas/42?error=estado_invalido");
    expect(guardarEstadoYNotas).not.toHaveBeenCalled();
  });

  it("con 'rechazada_por_agente' redirige con 303 a /ofertas/<id>?error=estado_invalido sin guardar", async () => {
    const respuesta = await POST(
      peticion("42", { estado: "rechazada_por_agente" }, cookieValida()),
      contexto("42"),
    );

    expect(respuesta.status).toBe(303);
    expect(respuesta.headers.get("location")).toBe("http://localhost/ofertas/42?error=estado_invalido");
    expect(guardarEstadoYNotas).not.toHaveBeenCalled();
  });

  it("con una fecha de CV inexistente redirige con 303 a /ofertas/<id>?error=fecha_cv_invalida sin guardar", async () => {
    const respuesta = await POST(
      peticion("42", { estado: "aplicada", cvEnviado: "2026-02-30" }, cookieValida()),
      contexto("42"),
    );

    expect(respuesta.status).toBe(303);
    expect(respuesta.headers.get("location")).toBe(
      "http://localhost/ofertas/42?error=fecha_cv_invalida",
    );
    expect(guardarEstadoYNotas).not.toHaveBeenCalled();
  });

  it("con una nota superior a 2000 caracteres redirige con 303 a /ofertas/<id>?error=nota_demasiado_larga", async () => {
    const respuesta = await POST(
      peticion("42", { estado: "interesa", nota: "a".repeat(2001) }, cookieValida()),
      contexto("42"),
    );

    expect(respuesta.status).toBe(303);
    expect(respuesta.headers.get("location")).toBe(
      "http://localhost/ofertas/42?error=nota_demasiado_larga",
    );
    expect(guardarEstadoYNotas).not.toHaveBeenCalled();
  });

  it("con cuerpo de formulario invalido redirige con 303 a /ofertas/<id>?error=formulario_invalido", async () => {
    const solicitud = new NextRequest("http://localhost/api/ofertas/42", {
      method: "POST",
      headers: {
        cookie: cookieValida(),
        "content-type": "text/plain",
      },
      body: "no-es-form-data",
    });

    const respuesta = await POST(solicitud, contexto("42"));

    expect(respuesta.status).toBe(303);
    expect(respuesta.headers.get("location")).toBe(
      "http://localhost/ofertas/42?error=formulario_invalido",
    );
    expect(guardarEstadoYNotas).not.toHaveBeenCalled();
  });

  it("detras del proxy redirige los errores de validacion al origen publico", async () => {
    const respuesta = await POST(
      peticion(
        "42",
        { estado: "aplicada", cvEnviado: "2026-02-30" },
        cookieValida(),
        {
          "x-forwarded-host": "job-radar.home.internal",
          "x-forwarded-proto": "https",
        },
        "http://localhost:3000/api/ofertas/42",
      ),
      contexto("42"),
    );

    expect(respuesta.status).toBe(303);
    expect(respuesta.headers.get("location")).toBe(
      "https://job-radar.home.internal/ofertas/42?error=fecha_cv_invalida",
    );
  });

  it("si la oferta no existe responde 404", async () => {
    vi.mocked(guardarEstadoYNotas).mockResolvedValue(false);

    const respuesta = await POST(
      peticion("42", { estado: "interesa" }, cookieValida()),
      contexto("42"),
    );

    expect(respuesta.status).toBe(404);
    expect(guardarEstadoYNotas).toHaveBeenCalledTimes(1);
  });

  it("guarda el estado y redirige con 303 a /ofertas/<id>", async () => {
    vi.mocked(guardarEstadoYNotas).mockResolvedValue(true);

    const respuesta = await POST(
      peticion("42", { estado: "interesa" }, cookieValida()),
      contexto("42"),
    );

    expect(respuesta.status).toBe(303);
    const destino = new URL(respuesta.headers.get("location") ?? "", "http://localhost");
    expect(destino.pathname).toBe("/ofertas/42");
    expect(guardarEstadoYNotas).toHaveBeenCalledWith(DB_DE_PRUEBA, 42, {
      estado: "interesa",
      notas: null,
    });
  });

  it("con estado 'aplicada', nota y fecha de CV compone las notas con la fecha primero", async () => {
    vi.mocked(guardarEstadoYNotas).mockResolvedValue(true);

    const respuesta = await POST(
      peticion(
        "42",
        { estado: "aplicada", nota: "Hablado con RRHH", cvEnviado: "2026-03-05" },
        cookieValida(),
      ),
      contexto("42"),
    );

    expect(respuesta.status).toBe(303);
    expect(guardarEstadoYNotas).toHaveBeenCalledWith(
      DB_DE_PRUEBA,
      42,
      expect.objectContaining({
        estado: "aplicada",
        notas: expect.stringMatching(/^CV enviado: 2026-03-05/),
      }),
    );
    const [, , datos] = vi.mocked(guardarEstadoYNotas).mock.calls[0] ?? [];
    expect(datos?.notas).toContain("Hablado con RRHH");
  });

  it("detras del proxy redirige al origen de x-forwarded-host y x-forwarded-proto", async () => {
    vi.mocked(guardarEstadoYNotas).mockResolvedValue(true);

    const respuesta = await POST(
      peticion(
        "42",
        { estado: "interesa" },
        cookieValida(),
        {
          "x-forwarded-host": "job-radar.home.internal",
          "x-forwarded-proto": "https",
        },
        "http://localhost:3000/api/ofertas/42",
      ),
      contexto("42"),
    );

    expect(respuesta.status).toBe(303);
    expect(respuesta.headers.get("location")).toBe("https://job-radar.home.internal/ofertas/42");
  });

  it("sin cabeceras de proxy mantiene el origen de request.url", async () => {
    vi.mocked(guardarEstadoYNotas).mockResolvedValue(true);

    const respuesta = await POST(
      peticion(
        "42",
        { estado: "interesa" },
        cookieValida(),
        {},
        "http://localhost:3000/api/ofertas/42",
      ),
      contexto("42"),
    );

    expect(respuesta.status).toBe(303);
    expect(respuesta.headers.get("location")).toBe("http://localhost:3000/ofertas/42");
  });

  it("usa la cabecera host si falta x-forwarded-host", async () => {
    vi.mocked(guardarEstadoYNotas).mockResolvedValue(true);

    const respuesta = await POST(
      peticion(
        "42",
        { estado: "interesa" },
        cookieValida(),
        {
          host: "job-radar.home.internal",
          "x-forwarded-proto": "https",
        },
        "http://localhost:3000/api/ofertas/42",
      ),
      contexto("42"),
    );

    expect(respuesta.status).toBe(303);
    expect(respuesta.headers.get("location")).toBe("https://job-radar.home.internal/ofertas/42");
  });

  it("cae al origen de request.url si x-forwarded-host tiene formato invalido", async () => {
    vi.mocked(guardarEstadoYNotas).mockResolvedValue(true);

    const respuesta = await POST(
      peticion(
        "42",
        { estado: "interesa" },
        cookieValida(),
        {
          "x-forwarded-host": "evil.com/ruta",
          "x-forwarded-proto": "https",
        },
        "http://localhost:3000/api/ofertas/42",
      ),
      contexto("42"),
    );

    expect(respuesta.status).toBe(303);
    expect(respuesta.headers.get("location")).toBe("http://localhost:3000/ofertas/42");
  });
});
