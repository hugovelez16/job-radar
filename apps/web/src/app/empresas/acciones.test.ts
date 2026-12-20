import { randomBytes } from "node:crypto";
import { actualizarEstadoEmpresa, type Db } from "@job-radar/db";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NOMBRE_COOKIE, obtenerAcceso, reiniciarAccesoParaTests } from "../../lib/auth/acceso";
import { firmarSesion } from "../../lib/auth/sesion";
import { codigoTotp } from "../../lib/auth/totp";
import { obtenerDb } from "../../lib/db";
import { decidirEmpresa } from "./acciones";

vi.mock("next/headers", () => ({
  cookies: vi.fn(),
}));

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

vi.mock("../../lib/db", () => ({
  obtenerDb: vi.fn(),
}));

vi.mock("@job-radar/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@job-radar/db")>()),
  actualizarEstadoEmpresa: vi.fn(),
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

function formulario(campos: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [clave, valor] of Object.entries(campos)) {
    fd.set(clave, valor);
  }
  return fd;
}

beforeEach(() => {
  totpSecret = base32Aleatorio();
  process.env.TOTP_SECRET = totpSecret;
  process.env.COOKIE_SECRET = randomBytes(32).toString("hex");
  reiniciarAccesoParaTests();
  vi.mocked(obtenerDb).mockReturnValue(DB_DE_PRUEBA);
  vi.mocked(actualizarEstadoEmpresa).mockReset();
  vi.mocked(revalidatePath).mockReset();
  vi.mocked(cookies).mockReset();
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

describe("decidirEmpresa sin sesion valida", () => {
  it("rechaza sin cookie y no toca la base de datos ni revalida", async () => {
    fijarCookie(undefined);

    const resultado = await decidirEmpresa(
      null,
      formulario({ empresaId: "7", decision: "aprobada" }),
    );

    expect(resultado).toEqual({
      ok: false,
      error: "Sesion no valida. Vuelve a iniciar sesion.",
    });
    expect(actualizarEstadoEmpresa).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("rechaza una cookie firmada con otro secreto", async () => {
    const otroSecreto = randomBytes(32).toString("hex");
    fijarCookie(firmarSesion(otroSecreto, Date.now(), 60_000));

    const resultado = await decidirEmpresa(
      null,
      formulario({ empresaId: "7", decision: "descartada" }),
    );

    expect(resultado).toEqual({
      ok: false,
      error: "Sesion no valida. Vuelve a iniciar sesion.",
    });
    expect(actualizarEstadoEmpresa).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("rechaza si falta configuracion de sesion", async () => {
    delete process.env.COOKIE_SECRET;
    reiniciarAccesoParaTests();
    fijarCookie("cualquiera");

    const resultado = await decidirEmpresa(
      null,
      formulario({ empresaId: "7", decision: "aprobada" }),
    );

    expect(resultado.ok).toBe(false);
    expect(actualizarEstadoEmpresa).not.toHaveBeenCalled();
  });
});

describe("decidirEmpresa con sesion valida", () => {
  it("aprueba una empresa candidata, registra el cambio y revalida /empresas", async () => {
    fijarCookie(sesionValida());
    vi.mocked(actualizarEstadoEmpresa).mockResolvedValue(true);
    const espiaInfo = vi.spyOn(console, "info").mockImplementation(() => {});

    const resultado = await decidirEmpresa(
      null,
      formulario({ empresaId: "12", decision: "aprobada" }),
    );

    expect(resultado).toEqual({ ok: true, empresaId: 12, estado: "aprobada" });
    expect(actualizarEstadoEmpresa).toHaveBeenCalledWith(DB_DE_PRUEBA, 12, "aprobada");
    expect(revalidatePath).toHaveBeenCalledWith("/empresas");
    expect(revalidatePath).toHaveBeenCalledWith("/empresas/12");
    expect(espiaInfo).toHaveBeenCalledWith(
      expect.stringContaining("[INFO] Empresa 12 marcada como aprobada"),
    );
    espiaInfo.mockRestore();
  });

  it("descarta una empresa candidata y revalida /empresas", async () => {
    fijarCookie(sesionValida());
    vi.mocked(actualizarEstadoEmpresa).mockResolvedValue(true);
    const espiaInfo = vi.spyOn(console, "info").mockImplementation(() => {});

    const resultado = await decidirEmpresa(
      null,
      formulario({ empresaId: "15", decision: "descartada" }),
    );

    expect(resultado).toEqual({ ok: true, empresaId: 15, estado: "descartada" });
    expect(actualizarEstadoEmpresa).toHaveBeenCalledWith(DB_DE_PRUEBA, 15, "descartada");
    expect(revalidatePath).toHaveBeenCalledWith("/empresas");
    espiaInfo.mockRestore();
  });

  it("rechaza ids o decisiones no validas sin tocar la base de datos", async () => {
    fijarCookie(sesionValida());

    for (const campos of [
      { empresaId: "0", decision: "aprobada" },
      { empresaId: "-4", decision: "aprobada" },
      { empresaId: "abc", decision: "aprobada" },
      { empresaId: "12", decision: "candidata" },
      { empresaId: "12", decision: "borrada" },
    ]) {
      const resultado = await decidirEmpresa(null, formulario(campos));
      expect(resultado.ok).toBe(false);
    }

    expect(actualizarEstadoEmpresa).not.toHaveBeenCalled();
  });

  it("informa si la empresa no existe o ya no es candidata", async () => {
    fijarCookie(sesionValida());
    vi.mocked(actualizarEstadoEmpresa).mockResolvedValue(false);

    const resultado = await decidirEmpresa(
      null,
      formulario({ empresaId: "20", decision: "aprobada" }),
    );

    expect(resultado).toEqual({
      ok: false,
      error: "La empresa ya no esta disponible para cambiar de estado.",
    });
    expect(revalidatePath).toHaveBeenCalledWith("/empresas");
  });
});
