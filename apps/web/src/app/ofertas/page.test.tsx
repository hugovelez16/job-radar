import {
  contarOfertas,
  contarOfertasOcultas,
  listarOfertas,
} from "@job-radar/db";
import { cookies } from "next/headers";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NOMBRE_COOKIE, obtenerAcceso } from "../../lib/auth/acceso";
import { obtenerDb } from "../../lib/db";
import OfertasPage from "./page";

vi.mock("next/headers", () => ({
  cookies: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
}));

vi.mock("../../lib/auth/acceso", () => ({
  NOMBRE_COOKIE: "jr_sesion",
  obtenerAcceso: vi.fn(),
}));

vi.mock("../../lib/db", () => ({
  obtenerDb: vi.fn(),
}));

vi.mock("@job-radar/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@job-radar/db")>()),
  contarOfertas: vi.fn(),
  contarOfertasOcultas: vi.fn(),
  listarOfertas: vi.fn(),
}));

const DB_DE_PRUEBA = { marca: "db-de-prueba" } as unknown as ReturnType<typeof obtenerDb>;

beforeEach(() => {
  vi.mocked(cookies).mockResolvedValue({
    get: () => ({ name: NOMBRE_COOKIE, value: "cookie-valida" }),
  } as unknown as Awaited<ReturnType<typeof cookies>>);
  vi.mocked(obtenerAcceso).mockReturnValue({
    estaAutenticado: () => true,
  } as unknown as ReturnType<typeof obtenerAcceso>);
  vi.mocked(obtenerDb).mockReturnValue(DB_DE_PRUEBA);
  vi.mocked(contarOfertas).mockReset();
  vi.mocked(contarOfertasOcultas).mockReset();
  vi.mocked(listarOfertas).mockReset();
});

describe("OfertasPage", () => {
  it("cuando total es 0 sin estado consulta contarOfertasOcultas para incluir rechazadas por el agente", async () => {
    vi.mocked(contarOfertas).mockResolvedValue(0);
    vi.mocked(contarOfertasOcultas).mockResolvedValue(4);

    const html = renderToStaticMarkup(
      await OfertasPage({ searchParams: Promise.resolve({}) }),
    );

    expect(contarOfertasOcultas).toHaveBeenCalledWith(DB_DE_PRUEBA, {
      busqueda: undefined,
      modalidad: undefined,
    });
    expect(html).toContain("Solo hay ofertas descartadas o rechazadas");
    expect(html).toContain("4 ofertas descartadas o rechazadas");
    expect(html).not.toContain("Todavia no hay ofertas");
    expect(listarOfertas).not.toHaveBeenCalled();
  });

  it("al filtrar solo por modalidad con 0 activas y ocultas presentes evita comillas vacias y enlaza a todas", async () => {
    vi.mocked(contarOfertas).mockResolvedValue(0);
    vi.mocked(contarOfertasOcultas).mockResolvedValue(2);

    const html = renderToStaticMarkup(
      await OfertasPage({ searchParams: Promise.resolve({ modalidad: "remoto" }) }),
    );

    expect(contarOfertasOcultas).toHaveBeenCalledWith(DB_DE_PRUEBA, {
      busqueda: undefined,
      modalidad: "remoto",
    });
    expect(html).toContain("(modalidad: Remoto)");
    expect(html).not.toContain('con la busqueda ""');
    expect(html).toContain('href="/ofertas?estado=todas&amp;modalidad=remoto"');
  });

  it("no consulta contarOfertasOcultas cuando hay ofertas visibles o filtro de estado activo", async () => {
    vi.mocked(contarOfertas).mockResolvedValue(1);
    vi.mocked(listarOfertas).mockResolvedValue([]);

    await OfertasPage({ searchParams: Promise.resolve({}) });
    expect(contarOfertasOcultas).not.toHaveBeenCalled();

    vi.mocked(contarOfertas).mockResolvedValue(0);
    await OfertasPage({ searchParams: Promise.resolve({ estado: "interesa" }) });
    expect(contarOfertasOcultas).not.toHaveBeenCalled();
  });
});
