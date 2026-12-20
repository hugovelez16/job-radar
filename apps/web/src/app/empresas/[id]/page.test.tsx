import { obtenerDetalleEmpresa, type DetalleEmpresa } from "@job-radar/db";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NOMBRE_COOKIE, obtenerAcceso } from "../../../lib/auth/acceso";
import { obtenerDb } from "../../../lib/db";
import DetalleEmpresaPage from "./page";

vi.mock("next/headers", () => ({
  cookies: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
}));

vi.mock("../../../lib/auth/acceso", () => ({
  NOMBRE_COOKIE: "jr_sesion",
  obtenerAcceso: vi.fn(),
}));

vi.mock("../../../lib/db", () => ({
  obtenerDb: vi.fn(),
}));

vi.mock("@job-radar/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@job-radar/db")>()),
  obtenerDetalleEmpresa: vi.fn(),
}));

function empresaEjemplo(): DetalleEmpresa {
  return {
    id: 7,
    nombre: "NubeSur Sistemas",
    estado: "aprobada",
    ats: "greenhouse",
    atsSlug: "nubesur",
    urlEmpleo: "https://boards.greenhouse.io/nubesur",
    creadaEn: new Date("2026-12-01T09:00:00Z"),
    ofertasActivas: 0,
    ofertas: [],
    erroresRecientes: [],
  };
}

beforeEach(() => {
  vi.mocked(cookies).mockResolvedValue({
    get: () => ({ name: NOMBRE_COOKIE, value: "cookie-valida" }),
  } as unknown as Awaited<ReturnType<typeof cookies>>);
  vi.mocked(obtenerAcceso).mockReturnValue({
    estaAutenticado: () => true,
  } as unknown as ReturnType<typeof obtenerAcceso>);
  vi.mocked(obtenerDb).mockReturnValue({} as ReturnType<typeof obtenerDb>);
  vi.mocked(obtenerDetalleEmpresa).mockReset();
  vi.mocked(notFound).mockClear();
  vi.mocked(redirect).mockClear();
});

describe("DetalleEmpresaPage", () => {
  it("redirige a /login si la sesion no es valida", async () => {
    vi.mocked(obtenerAcceso).mockReturnValue({
      estaAutenticado: () => false,
    } as unknown as ReturnType<typeof obtenerAcceso>);

    await expect(
      DetalleEmpresaPage({ params: Promise.resolve({ id: "7" }) }),
    ).rejects.toThrow("NEXT_REDIRECT:/login");
    expect(obtenerDetalleEmpresa).not.toHaveBeenCalled();
  });

  it("devuelve 404 sin consultar la BD para ids no validos", async () => {
    for (const idInvalido of ["abc", "0", "-1", "1.5", "999999999999"]) {
      await expect(
        DetalleEmpresaPage({ params: Promise.resolve({ id: idInvalido }) }),
      ).rejects.toThrow("NEXT_NOT_FOUND");
    }
    expect(obtenerDetalleEmpresa).not.toHaveBeenCalled();
  });

  it("devuelve 404 cuando la empresa no existe", async () => {
    vi.mocked(obtenerDetalleEmpresa).mockResolvedValue(null);

    await expect(
      DetalleEmpresaPage({ params: Promise.resolve({ id: "404" }) }),
    ).rejects.toThrow("NEXT_NOT_FOUND");
    expect(obtenerDetalleEmpresa).toHaveBeenCalledTimes(1);
  });

  it("renderiza el enlace de vuelta y el detalle de la empresa", async () => {
    vi.mocked(obtenerDetalleEmpresa).mockResolvedValue(empresaEjemplo());

    const elemento = await DetalleEmpresaPage({ params: Promise.resolve({ id: "7" }) });
    const html = renderToStaticMarkup(elemento);

    expect(html).toContain('href="/empresas"');
    expect(html).toContain("Volver a empresas");
    expect(html).toContain("NubeSur Sistemas");
  });
});
