import { randomBytes } from "node:crypto";
import { obtenerDetalleEjecucion, type Db, type DetalleEjecucion } from "@job-radar/db";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NOMBRE_COOKIE, obtenerAcceso, reiniciarAccesoParaTests } from "../../../lib/auth/acceso";
import { codigoTotp } from "../../../lib/auth/totp";
import { obtenerDb } from "../../../lib/db";
import DetalleEjecucionPage from "./page";

vi.mock("next/headers", () => ({
  cookies: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  redirect: vi.fn((ruta: string) => {
    throw new Error(`REDIRECT:${ruta}`);
  }),
  notFound: vi.fn(() => {
    throw new Error("NOT_FOUND");
  }),
}));

vi.mock("../../../lib/db", () => ({
  obtenerDb: vi.fn(),
}));

vi.mock("@job-radar/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@job-radar/db")>()),
  obtenerDetalleEjecucion: vi.fn(),
}));

const ALFABETO = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const entornoAnterior = {
  totp: process.env.TOTP_SECRET,
  cookie: process.env.COOKIE_SECRET,
};
const DB_DE_PRUEBA = { marca: "db-de-prueba" } as unknown as Db;

let totpSecret: string;

function base32Aleatorio(): string {
  return Array.from(randomBytes(32), (byte) => ALFABETO[byte % 32]).join("");
}

function fijarCookie(valor: string | undefined): void {
  vi.mocked(cookies).mockResolvedValue({
    get: (nombre: string) =>
      nombre === NOMBRE_COOKIE && valor !== undefined ? { name: nombre, value: valor } : undefined,
  } as unknown as Awaited<ReturnType<typeof cookies>>);
}

function sesionValida(): string {
  const res = obtenerAcceso().iniciarSesion(codigoTotp(totpSecret, Date.now()), "9.9.9.9");
  if (!res.ok) {
    throw new Error("[ERROR] no se pudo iniciar sesion en el test");
  }
  return res.cookie;
}

const DETALLE_DE_PRUEBA: DetalleEjecucion = {
  id: 7,
  inicio: new Date("2026-12-10T08:00:00Z"),
  fin: new Date("2026-12-10T08:01:00Z"),
  duracionMs: 60_000,
  resultado: "ok",
  errores: [],
  ofertasNuevasTotal: 0,
  ofertasNuevas: [],
  puntuacion: { puntuadas: 0, rechazadasPorAgente: 0, nuevasSinPuntuar: 0 },
};

describe("DetalleEjecucionPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    totpSecret = base32Aleatorio();
    process.env.TOTP_SECRET = totpSecret;
    process.env.COOKIE_SECRET = randomBytes(32).toString("hex");
    reiniciarAccesoParaTests();
    vi.mocked(obtenerDb).mockReturnValue(DB_DE_PRUEBA);
  });

  afterAll(() => {
    process.env.TOTP_SECRET = entornoAnterior.totp;
    process.env.COOKIE_SECRET = entornoAnterior.cookie;
    reiniciarAccesoParaTests();
  });

  it("redirige a /login si no hay sesion valida", async () => {
    fijarCookie(undefined);

    await expect(
      DetalleEjecucionPage({ params: Promise.resolve({ id: "7" }) }),
    ).rejects.toThrow("REDIRECT:/login");
    expect(redirect).toHaveBeenCalledWith("/login");
    expect(obtenerDetalleEjecucion).not.toHaveBeenCalled();
  });

  it("devuelve 404 para ids invalidos sin consultar la base de datos", async () => {
    fijarCookie(sesionValida());

    for (const idInvalido of ["abc", "0", "-1", "999999999999"]) {
      await expect(
        DetalleEjecucionPage({ params: Promise.resolve({ id: idInvalido }) }),
      ).rejects.toThrow("NOT_FOUND");
    }
    expect(notFound).toHaveBeenCalledTimes(4);
    expect(obtenerDetalleEjecucion).not.toHaveBeenCalled();
  });

  it("devuelve 404 cuando la ejecucion no existe", async () => {
    fijarCookie(sesionValida());
    vi.mocked(obtenerDetalleEjecucion).mockResolvedValue(null);

    await expect(
      DetalleEjecucionPage({ params: Promise.resolve({ id: "7" }) }),
    ).rejects.toThrow("NOT_FOUND");
    expect(obtenerDetalleEjecucion).toHaveBeenCalledWith(DB_DE_PRUEBA, 7);
    expect(notFound).toHaveBeenCalledTimes(1);
  });

  it("renderiza el enlace de vuelta y el detalle cuando la ejecucion existe", async () => {
    fijarCookie(sesionValida());
    vi.mocked(obtenerDetalleEjecucion).mockResolvedValue(DETALLE_DE_PRUEBA);

    const elemento = await DetalleEjecucionPage({ params: Promise.resolve({ id: "7" }) });
    const html = renderToStaticMarkup(elemento);

    expect(obtenerDetalleEjecucion).toHaveBeenCalledWith(DB_DE_PRUEBA, 7);
    expect(html).toContain('href="/ejecuciones"');
    expect(html).toContain("Volver a ejecuciones");
    expect(html).toContain("Ejecucion #7");
  });
});
