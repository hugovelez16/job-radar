// @vitest-environment jsdom
import {
  obtenerDetalleOferta,
  type DetalleOferta,
  type FichaExtraccion,
} from "@job-radar/db";
import { cookies } from "next/headers";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NOMBRE_COOKIE, obtenerAcceso } from "../../../lib/auth/acceso";
import { obtenerDb } from "../../../lib/db";
import DetalleOfertaPage from "./page";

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
  obtenerDetalleOferta: vi.fn(),
}));

function ofertaEjemplo(): DetalleOferta {
  return {
    id: 42,
    titulo: "Ingeniero backend",
    empresa: "Acme",
    ubicacion: "Madrid",
    sueldo: "45.000 EUR",
    url: "https://example.com/ofertas/42",
    texto: "Descripcion de prueba",
    primeraVez: new Date("2026-01-10T09:00:00Z"),
    ultimaVez: new Date("2026-02-10T09:00:00Z"),
    desaparecida: false,
    estado: "nueva",
    notas: null,
    puntuacion: 72,
    motivo: "Encaja con el perfil",
    modelo: null,
    desglose: null,
    modalidad: "desconocida",
    resumen: null,
    estadoExtraccion: null,
    motivoDescarte: null,
    ficha: null,
  };
}

function fichaEjemplo(): FichaExtraccion {
  return {
    extraidaEn: new Date("2026-02-11T10:00:00Z"),
    modelo: "modelo-prueba",
    zonaUbicacion: "granada",
    ubicacionNormalizada: "Granada, Andalucia, Espana",
    modalidad: "hibrido",
    sueldoMin: 40000,
    sueldoMax: 50000,
    sueldoMoneda: "EUR",
    sueldoPeriodo: "ano",
    experienciaAnosMin: 2,
    experienciaAnosMax: 4,
    contrato: "indefinido",
    idiomas: [],
    requisitosObligatorios: ["Node.js"],
    requisitosDeseables: [],
    evidencias: {},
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
  vi.mocked(obtenerDetalleOferta).mockResolvedValue(ofertaEjemplo());
});

describe("DetalleOfertaPage - errores de validacion", () => {
  it("pinta el mensaje en p[role=alert] cuando searchParams.error tiene un codigo conocido", async () => {
    const htmlFecha = renderToStaticMarkup(
      await DetalleOfertaPage({
        params: Promise.resolve({ id: "42" }),
        searchParams: Promise.resolve({ error: "fecha_cv_invalida" }),
      }),
    );
    expect(htmlFecha).toMatch(
      /<p\b[^>]*role="alert"[^>]*>La fecha de envio del CV no es valida<\/p>/,
    );

    const htmlNota = renderToStaticMarkup(
      await DetalleOfertaPage({
        params: Promise.resolve({ id: "42" }),
        searchParams: Promise.resolve({ error: "nota_demasiado_larga" }),
      }),
    );
    expect(htmlNota).toMatch(
      /<p\b[^>]*role="alert"[^>]*>La nota no puede superar 2000 caracteres<\/p>/,
    );
  });

  it("ignora codigos desconocidos o intentos de inyeccion en searchParams.error", async () => {
    const html = renderToStaticMarkup(
      await DetalleOfertaPage({
        params: Promise.resolve({ id: "42" }),
        searchParams: Promise.resolve({ error: "<script>alert(1)</script>" }),
      }),
    );

    expect(html).not.toContain('role="alert"');
    expect(html).not.toContain("alert(1)");
  });
});

describe("DetalleOfertaPage - ficha estructurada", () => {
  it("con ficha extraida pinta la seccion Ficha estructurada", async () => {
    vi.mocked(obtenerDetalleOferta).mockResolvedValue({
      ...ofertaEjemplo(),
      estadoExtraccion: "extraida",
      ficha: fichaEjemplo(),
    });

    const html = renderToStaticMarkup(
      await DetalleOfertaPage({
        params: Promise.resolve({ id: "42" }),
        searchParams: Promise.resolve({}),
      }),
    );

    expect(html).toContain("Ficha estructurada");
    expect(html).toContain("Granada");
    expect(html).not.toContain("Extraccion estructurada pendiente");
  });

  it("con extraccion pendiente muestra el aviso de datos originales y no la seccion", async () => {
    vi.mocked(obtenerDetalleOferta).mockResolvedValue({
      ...ofertaEjemplo(),
      estadoExtraccion: "pendiente",
      ficha: null,
    });

    const html = renderToStaticMarkup(
      await DetalleOfertaPage({
        params: Promise.resolve({ id: "42" }),
        searchParams: Promise.resolve({}),
      }),
    );

    expect(html).toMatch(
      /<p\b[^>]*role="status"[^>]*>Extraccion estructurada pendiente: se muestran los datos originales de la oferta\.<\/p>/,
    );
    expect(html).not.toContain("Ficha estructurada");
  });
});
