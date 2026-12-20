import { listarAccionesAsistente } from "@job-radar/db";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { asistenteActivo } from "../../../lib/asistente/config";
import { NOMBRE_COOKIE, obtenerAcceso } from "../../../lib/auth/acceso";
import { obtenerDb } from "../../../lib/db";
import AccionesAsistentePage from "./page";

vi.mock("next/headers", () => ({
  cookies: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
}));

vi.mock("../../../lib/auth/acceso", () => ({
  NOMBRE_COOKIE: "jr_sesion",
  obtenerAcceso: vi.fn(),
}));

vi.mock("../../../lib/asistente/config", () => ({
  asistenteActivo: vi.fn(),
}));

vi.mock("../../../lib/db", () => ({
  obtenerDb: vi.fn(),
}));

vi.mock("@job-radar/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@job-radar/db")>()),
  listarAccionesAsistente: vi.fn(),
}));

const DB_DE_PRUEBA = { marca: "db-de-prueba" } as unknown as ReturnType<typeof obtenerDb>;

function fila(id: number) {
  return {
    id,
    sesionId: "00000000-0000-4000-8000-000000000000",
    mensajeId: null,
    tipo: "cambiar_estado" as const,
    ofertaId: id,
    ofertaTitulo: `Oferta ${id}`,
    parametros: { estado: "descartada" },
    estadoActual: { estado: "nueva" },
    motivoModelo: "motivo",
    estado: "ejecutada" as const,
    valoresAnteriores: null,
    resultado: null,
    creadaEn: new Date("2026-12-20T10:30:00.000Z"),
    caducaEn: new Date("2026-12-20T10:45:00.000Z"),
    resueltaEn: null,
  };
}

function autenticar(valor: boolean): void {
  vi.mocked(obtenerAcceso).mockReturnValue({
    estaAutenticado: () => valor,
  } as unknown as ReturnType<typeof obtenerAcceso>);
}

beforeEach(() => {
  vi.mocked(cookies).mockResolvedValue({
    get: () => ({ name: NOMBRE_COOKIE, value: "cookie-valida" }),
  } as unknown as Awaited<ReturnType<typeof cookies>>);
  autenticar(true);
  vi.mocked(asistenteActivo).mockReturnValue(true);
  vi.mocked(obtenerDb).mockReturnValue(DB_DE_PRUEBA);
  vi.mocked(notFound).mockClear();
  vi.mocked(listarAccionesAsistente).mockReset();
  vi.mocked(listarAccionesAsistente).mockResolvedValue([]);
});

async function pintar(pagina?: string | string[]): Promise<string> {
  return renderToStaticMarkup(
    await AccionesAsistentePage({
      searchParams: Promise.resolve(pagina === undefined ? {} : { pagina }),
    }),
  );
}

describe("AccionesAsistentePage", () => {
  it("sin sesion redirige a /login sin consultar la BD", async () => {
    autenticar(false);

    await expect(pintar()).rejects.toThrow("NEXT_REDIRECT:/login");
    expect(listarAccionesAsistente).not.toHaveBeenCalled();
  });

  it("con el asistente desactivado responde notFound sin consultar la BD", async () => {
    vi.mocked(asistenteActivo).mockReturnValue(false);

    await expect(pintar()).rejects.toThrow("NEXT_NOT_FOUND");
    expect(listarAccionesAsistente).not.toHaveBeenCalled();
  });

  it("sin pagina pide 50 acciones con desplazamiento 0", async () => {
    const html = await pintar();

    expect(listarAccionesAsistente).toHaveBeenCalledWith(DB_DE_PRUEBA, {
      limite: 50,
      desplazamiento: 0,
    });
    expect(html).toContain("Todavia no hay acciones del asistente.");
  });

  it("con ?pagina=3 usa desplazamiento 100", async () => {
    await pintar("3");

    expect(listarAccionesAsistente).toHaveBeenCalledWith(DB_DE_PRUEBA, {
      limite: 50,
      desplazamiento: 100,
    });
  });

  it.each(["0", "-2", "abc", "1.5", "99999999999", ""])(
    "con ?pagina=%j cae a la pagina 1",
    async (valor) => {
      await pintar(valor);

      expect(listarAccionesAsistente).toHaveBeenCalledWith(DB_DE_PRUEBA, {
        limite: 50,
        desplazamiento: 0,
      });
    },
  );

  it("con una pagina completa ofrece Siguiente", async () => {
    vi.mocked(listarAccionesAsistente).mockResolvedValue(
      Array.from({ length: 50 }, (_, i) => fila(i + 1)),
    );

    const html = await pintar();

    expect(html).toContain('href="/asistente/acciones?pagina=2"');
  });

  it("con una pagina incompleta no ofrece Siguiente", async () => {
    vi.mocked(listarAccionesAsistente).mockResolvedValue([fila(1)]);

    const html = await pintar();

    expect(html).not.toContain("pagina=2");
    expect(html).toContain("Oferta 1");
  });
});
