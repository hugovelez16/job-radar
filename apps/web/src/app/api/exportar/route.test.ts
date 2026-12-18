import { randomBytes } from "node:crypto";
import { listarCandidaturas, type Candidatura, type Db } from "@job-radar/db";
import { NextRequest } from "next/server";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NOMBRE_COOKIE, obtenerAcceso, reiniciarAccesoParaTests } from "../../../lib/auth/acceso";
import { firmarSesion } from "../../../lib/auth/sesion";
import { codigoTotp } from "../../../lib/auth/totp";
import { obtenerDb } from "../../../lib/db";
import { GET } from "./route";

vi.mock("../../../lib/db", () => ({
  obtenerDb: vi.fn(),
}));

vi.mock("@job-radar/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@job-radar/db")>()),
  listarCandidaturas: vi.fn(),
}));

const ALFABETO = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const entornoAnterior = {
  totp: process.env.TOTP_SECRET,
  cookie: process.env.COOKIE_SECRET,
};
const DURACION_MS = 60_000;
const DB_DE_PRUEBA = { marca: "db-de-prueba" } as unknown as Db;

const CABECERA = "empresa,puesto,fecha,estado,nota,enlace";

// Candidaturas ficticias. La primera tiene coma y comillas en la empresa y el
// puesto; la segunda, un titulo que empieza por "="; la tercera, una nota con
// salto de linea.
const CANDIDATURAS: Candidatura[] = [
  {
    id: 1,
    empresa: "Acme, S.L.",
    titulo: 'Backend "Senior"',
    url: "https://example.com/ofertas/1",
    estado: "aplicada",
    notas: "CV enviado: 2026-03-05\nHablado con RRHH",
    actualizadoEn: new Date("2026-03-06T10:00:00.000Z"),
  },
  {
    id: 2,
    empresa: "Beta",
    titulo: "=SUMA(A1)",
    url: "https://example.com/ofertas/2",
    estado: "entrevista",
    notas: null,
    actualizadoEn: new Date("2026-02-01T09:00:00.000Z"),
  },
  {
    id: 3,
    empresa: "Gamma",
    titulo: "Data engineer",
    url: "https://example.com/ofertas/3",
    estado: "entrevista",
    notas: "CV enviado: 2026-02-02\nLinea 1\nLinea 2",
    actualizadoEn: new Date("2026-02-10T09:00:00.000Z"),
  },
];

const CSV_ESPERADO =
  `${CABECERA}\r\n` +
  '"Acme, S.L.","Backend ""Senior""",2026-03-05,aplicada,Hablado con RRHH,https://example.com/ofertas/1\r\n' +
  "Beta,'=SUMA(A1),2026-02-01,entrevista,,https://example.com/ofertas/2\r\n" +
  'Gamma,Data engineer,2026-02-02,entrevista,"Linea 1\nLinea 2",https://example.com/ofertas/3\r\n';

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
  vi.mocked(listarCandidaturas).mockReset();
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

function peticion(cookie?: string): NextRequest {
  const headers: Record<string, string> = {
    "x-forwarded-for": "9.9.9.9",
  };
  if (cookie !== undefined) {
    headers.cookie = cookie;
  }
  return new NextRequest("http://localhost/api/exportar", { method: "GET", headers });
}

describe("GET /api/exportar sin sesion valida", () => {
  it("sin cookie responde 401 y no consulta las candidaturas", async () => {
    const respuesta = await GET(peticion());

    expect(respuesta.status).toBe(401);
    expect(listarCandidaturas).not.toHaveBeenCalled();
  });

  it("con cookie de sesion invalida responde 401 y no consulta las candidaturas", async () => {
    const respuesta = await GET(peticion(cookieFirmadaConOtroSecreto()));

    expect(respuesta.status).toBe(401);
    expect(listarCandidaturas).not.toHaveBeenCalled();
  });
});

describe("GET /api/exportar con sesion valida", () => {
  it("responde 200 con el CSV de las candidaturas y las cabeceras de descarga", async () => {
    vi.mocked(listarCandidaturas).mockResolvedValue(CANDIDATURAS);

    const respuesta = await GET(peticion(cookieValida()));

    expect(respuesta.status).toBe(200);
    expect(respuesta.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(respuesta.headers.get("content-disposition")).toBe(
      'attachment; filename="candidaturas.csv"',
    );
    expect(respuesta.headers.get("cache-control")).toBe("no-store");
    expect(respuesta.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await respuesta.text()).toBe(CSV_ESPERADO);
    expect(listarCandidaturas).toHaveBeenCalledWith(DB_DE_PRUEBA);
  });

  it("sin candidaturas responde 200 con solo la cabecera", async () => {
    vi.mocked(listarCandidaturas).mockResolvedValue([]);

    const respuesta = await GET(peticion(cookieValida()));

    expect(respuesta.status).toBe(200);
    expect(await respuesta.text()).toBe(`${CABECERA}\r\n`);
  });
});
