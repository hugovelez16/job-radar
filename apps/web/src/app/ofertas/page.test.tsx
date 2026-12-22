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
      zona: undefined,
      sueldoMinimo: undefined,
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
      zona: undefined,
      sueldoMinimo: undefined,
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

describe("OfertasPage - zona, sueldo minimo y orden", () => {
  it("pasa zona, sueldo minimo y orden a contarOfertas y a listarOfertas, y los pinta en el formulario", async () => {
    vi.mocked(contarOfertas).mockResolvedValue(1);
    vi.mocked(listarOfertas).mockResolvedValue([]);

    const html = renderToStaticMarkup(
      await OfertasPage({
        searchParams: Promise.resolve({ zona: "granada", sueldo: "40000", orden: "sueldo" }),
      }),
    );

    expect(contarOfertas).toHaveBeenCalledWith(
      DB_DE_PRUEBA,
      expect.objectContaining({ zona: "granada", sueldoMinimo: 40000, orden: "sueldo" }),
    );
    expect(listarOfertas).toHaveBeenCalledWith(
      DB_DE_PRUEBA,
      expect.objectContaining({
        zona: "granada",
        sueldoMinimo: 40000,
        orden: "sueldo",
        limite: 50,
        desplazamiento: 0,
      }),
    );
    expect(html).not.toMatch(/<select\b/);
    expect(html).toMatch(/<input\b(?=[^>]*type="radio")(?=[^>]*name="zona")(?=[^>]*value="granada")[^>]*\schecked=""/);
    expect(html).toMatch(/<input\b(?=[^>]*type="radio")(?=[^>]*name="orden")(?=[^>]*value="sueldo")[^>]*\schecked=""/);
    expect(html).toMatch(/<summary\b[^>]*id="zona"[^>]*>Granada<\/summary>/);
    expect(html).toMatch(/<summary\b[^>]*id="orden"[^>]*>Sueldo<\/summary>/);
    expect(html).toMatch(/<input\b[^>]*id="sueldo"[^>]*value="40000"/);
  });

  it("sin parametros usa el orden por defecto y no fija zona ni sueldo minimo", async () => {
    vi.mocked(contarOfertas).mockResolvedValue(1);
    vi.mocked(listarOfertas).mockResolvedValue([]);

    await OfertasPage({ searchParams: Promise.resolve({}) });

    const filtroContado = vi.mocked(contarOfertas).mock.calls[0]?.[1];
    expect(filtroContado).toMatchObject({ orden: "puntuacion" });
    expect(filtroContado?.zona).toBeUndefined();
    expect(filtroContado?.sueldoMinimo).toBeUndefined();
  });

  it("descarta zona, sueldo y orden no validos antes de consultar la BD", async () => {
    vi.mocked(contarOfertas).mockResolvedValue(1);
    vi.mocked(listarOfertas).mockResolvedValue([]);

    for (const sueldo of ["abc", "-5", "0", "1.5", "10000001"]) {
      vi.mocked(contarOfertas).mockClear();
      await OfertasPage({
        searchParams: Promise.resolve({ zona: "madrid", sueldo, orden: "inventado" }),
      });

      const filtro = vi.mocked(contarOfertas).mock.calls[0]?.[1];
      expect(filtro?.zona, `sueldo=${sueldo}`).toBeUndefined();
      expect(filtro?.sueldoMinimo, `sueldo=${sueldo}`).toBeUndefined();
      expect(filtro?.orden, `sueldo=${sueldo}`).toBe("puntuacion");
    }
  });

  it("con 0 ofertas visibles y ocultas presentes pasa la zona a contarOfertasOcultas y la muestra", async () => {
    vi.mocked(contarOfertas).mockResolvedValue(0);
    vi.mocked(contarOfertasOcultas).mockResolvedValue(2);

    const html = renderToStaticMarkup(
      await OfertasPage({ searchParams: Promise.resolve({ zona: "espana" }) }),
    );

    expect(contarOfertasOcultas).toHaveBeenCalledWith(
      DB_DE_PRUEBA,
      expect.objectContaining({ zona: "espana" }),
    );
    expect(html).toContain("(zona: Espana)");
    expect(listarOfertas).not.toHaveBeenCalled();
  });
});
