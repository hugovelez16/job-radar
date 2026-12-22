import { afterEach, beforeAll, describe, it, expect, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { DrizzleQueryError } from "drizzle-orm/errors";
import { ejecutarPasada } from "../src/run.js";
import { secretoGenerado } from "./helpers/secretos-generados.js";
import type {
  Conector,
  DependenciasPasada,
  DependenciasPuntuacion,
  EmpresaAprobada,
  OfertaAGuardar,
  PendientePuntuar,
  RepositorioPasada,
} from "../src/run.js";
import type { OfertaNormalizada } from "../src/connectors/types.js";
import { TopeDiario, type ResultadoPuntuacion } from "../src/scoring/claude.js";
import { cargarPerfil, type Perfil } from "../src/scoring/perfil.js";
import { VERSION_EXTRACCION } from "../src/scoring/extraccion.js";
import { datosDe, datosVacios } from "./helpers/extraccion.js";
import { ERROR_EJECUCION_INTERRUMPIDA, type DesglosePuntuacion } from "@job-radar/db";
import { fileURLToPath } from "node:url";

const INICIO = new Date("2026-06-01T10:00:00Z");
const DIA_MS = 24 * 60 * 60 * 1000;
const ID_EJECUCION = 42;

function empresa(id: number, overrides: Partial<EmpresaAprobada> = {}): EmpresaAprobada {
  return {
    id,
    nombre: `Empresa ${id}`,
    ats: "greenhouse",
    atsSlug: `empresa-${id}`,
    creadaEn: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

function oferta(idExterno: string, overrides: Partial<OfertaNormalizada> = {}): OfertaNormalizada {
  return {
    ats: "greenhouse",
    slug: "empresa-1",
    idExterno,
    titulo: "Ingeniero/a de backend",
    texto: "Descripcion de la oferta",
    ubicacion: "Madrid",
    url: `https://ejemplo.invalid/empresa-1/jobs/${idExterno}`,
    ...overrides,
  };
}

function repositorioFalso(
  empresas: EmpresaAprobada[],
  overrides: Partial<RepositorioPasada> = {},
): RepositorioPasada {
  let ultimoId = 0;
  return {
    listarEmpresasAprobadas: vi.fn(async () => empresas),
    guardarOferta: vi.fn(async () => {
      ultimoId += 1;
      return { id: ultimoId, creada: true };
    }),
    guardarPuntuacion: vi.fn(async () => ({ creada: true })),
    guardarExtraccionYPuntuar: vi.fn(async () => ({ creada: true })),
    guardarExtraccionYDescartar: vi.fn(async () => {}),
    marcarDesaparecidas: vi.fn(async () => 0),
    ultimaVistaOferta: vi.fn(async () => null as Date | null),
    iniciarEjecucion: vi.fn(async () => ID_EJECUCION),
    finalizarEjecucion: vi.fn(async () => {}),
    listarPendientesPuntuar: vi.fn(async () => []),
    guardarExtraccion: vi.fn(async () => {}),
    descartarPrevio: vi.fn(async () => {}),
    marcarCribadas: vi.fn(async () => {}),
    descartarPostExtraccion: vi.fn(async () => {}),
    registrarFalloExtraccion: vi.fn(async () => ({ intentos: 1, estado: "pendiente" as const })),
    ...overrides,
  };
}

function montar(
  opciones: {
    empresas?: EmpresaAprobada[];
    conectores?: Partial<Record<string, Conector>>;
    repo?: Partial<RepositorioPasada>;
    pausaMs?: number;
    diasCeroOfertas?: number;
    diasPendientes?: number;
    puntuacion?: DependenciasPuntuacion;
    secretos?: readonly string[];
    senal?: AbortSignal;
  } = {},
) {
  let actual = INICIO;
  const sleep = vi.fn(async (ms: number) => {
    actual = new Date(actual.getTime() + ms);
  });
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const repo = repositorioFalso(opciones.empresas ?? [], opciones.repo);
  const deps: DependenciasPasada = {
    repositorio: repo,
    conectores: opciones.conectores ?? {},
    sleep,
    ahora: () => new Date(actual),
    log,
  };
  if (opciones.pausaMs !== undefined) deps.pausaMs = opciones.pausaMs;
  if (opciones.diasCeroOfertas !== undefined) deps.diasCeroOfertas = opciones.diasCeroOfertas;
  if (opciones.diasPendientes !== undefined) deps.diasPendientes = opciones.diasPendientes;
  if (opciones.puntuacion !== undefined) deps.puntuacion = opciones.puntuacion;
  if (opciones.secretos !== undefined) deps.secretos = opciones.secretos;
  if (opciones.senal !== undefined) deps.senal = opciones.senal;
  return { deps, repo, sleep, log, ejecutar: () => ejecutarPasada(deps) };
}

// Oferta de una pasada anterior, sin puntuacion, tal como la devuelve el repositorio.
function pendiente(
  id: number,
  idExterno: string,
  overrides: Partial<PendientePuntuar> = {},
): PendientePuntuar {
  return {
    id,
    empresaId: 1,
    ats: "greenhouse",
    atsSlug: "empresa-1",
    idExterno,
    titulo: "Ingeniero/a de backend",
    texto: "Descripcion de la oferta",
    ubicacion: "Remoto",
    sueldo: null,
    url: `https://ejemplo.invalid/empresa-1/jobs/${idExterno}`,
    ...overrides,
  };
}

describe("ejecutarPasada", () => {
  describe("seleccion de conector y mapeo", () => {
    it("elige el conector segun ats y le pasa atsSlug", async () => {
      const greenhouse = vi.fn<Conector>(async () => []);
      const lever = vi.fn<Conector>(async () => []);
      const { ejecutar } = montar({
        empresas: [empresa(1, { ats: "lever", atsSlug: "acme-lever" })],
        conectores: { greenhouse, lever },
      });

      await ejecutar();

      expect(lever).toHaveBeenCalledWith("acme-lever");
      expect(greenhouse).not.toHaveBeenCalled();
    });

    it("guarda cada oferta mapeada con visto igual al inicio de la pasada", async () => {
      const conector = vi.fn<Conector>(async (slug) => [
        oferta("10", {
          slug,
          titulo: "Backend",
          texto: "Texto",
          ubicacion: "Madrid",
          url: "https://ejemplo.invalid/acme/10",
          sueldo: "50000-70000 EUR",
        }),
      ]);
      const { ejecutar, repo } = montar({
        empresas: [empresa(1, { atsSlug: "acme" })],
        conectores: { greenhouse: conector },
      });

      await ejecutar();

      expect(repo.guardarOferta).toHaveBeenCalledWith(
        1,
        {
          ats: "greenhouse",
          atsSlug: "acme",
          idExterno: "10",
          titulo: "Backend",
          texto: "Texto",
          ubicacion: "Madrid",
          url: "https://ejemplo.invalid/acme/10",
          sueldo: "50000-70000 EUR",
        },
        INICIO,
      );
    });

    it("deja sueldo indefinido cuando la oferta no lo trae", async () => {
      const conector = vi.fn<Conector>(async () => [oferta("11")]);
      const { ejecutar, repo } = montar({
        empresas: [empresa(1)],
        conectores: { greenhouse: conector },
      });

      await ejecutar();

      expect(vi.mocked(repo.guardarOferta).mock.calls[0]?.[1].sueldo).toBeUndefined();
    });

    it("cuenta como nuevas solo las ofertas que el repositorio marca como creadas", async () => {
      const conector = vi.fn<Conector>(async () => [oferta("1"), oferta("2")]);
      const repo = {
        guardarOferta: vi
          .fn<RepositorioPasada["guardarOferta"]>()
          .mockResolvedValueOnce({ id: 1, creada: true })
          .mockResolvedValueOnce({ id: 2, creada: false }),
      };
      const { ejecutar } = montar({
        empresas: [empresa(1)],
        conectores: { greenhouse: conector },
        repo,
      });

      const resumen = await ejecutar();

      expect(resumen.ofertasNuevas).toBe(1);
    });

    it("una oferta duplicada en la misma respuesta se entrega dos veces y solo una cuenta como nueva", async () => {
      const conector = vi.fn<Conector>(async () => [oferta("10"), oferta("10")]);
      const repo = {
        guardarOferta: vi
          .fn<RepositorioPasada["guardarOferta"]>()
          .mockResolvedValueOnce({ id: 1, creada: true })
          .mockResolvedValueOnce({ id: 1, creada: false }),
      };
      const { ejecutar } = montar({
        empresas: [empresa(1)],
        conectores: { greenhouse: conector },
        repo,
      });

      const resumen = await ejecutar();

      expect(repo.guardarOferta).toHaveBeenCalledTimes(2);
      expect(resumen.ofertasNuevas).toBe(1);
    });
  });

  describe("marcado de desaparecidas", () => {
    it("llama a marcarDesaparecidas despues de guardar, con el inicio de la pasada", async () => {
      const conector = vi.fn<Conector>(async () => [oferta("1")]);
      const { ejecutar, repo } = montar({
        empresas: [empresa(1)],
        conectores: { greenhouse: conector },
      });

      await ejecutar();

      const ordenGuardado = vi.mocked(repo.guardarOferta).mock.invocationCallOrder[0] ?? 0;
      const ordenMarcado = vi.mocked(repo.marcarDesaparecidas).mock.invocationCallOrder[0] ?? 0;
      expect(ordenMarcado).toBeGreaterThan(ordenGuardado);
      expect(repo.marcarDesaparecidas).toHaveBeenCalledWith(1, INICIO);
    });

    it("suma las ofertas desaparecidas de todas las empresas", async () => {
      const repo = {
        marcarDesaparecidas: vi
          .fn<RepositorioPasada["marcarDesaparecidas"]>()
          .mockResolvedValueOnce(2)
          .mockResolvedValueOnce(1),
      };
      const { ejecutar } = montar({
        empresas: [empresa(1), empresa(2)],
        conectores: { greenhouse: vi.fn<Conector>(async () => []) },
        repo,
      });

      const resumen = await ejecutar();

      expect(resumen.ofertasDesaparecidas).toBe(3);
    });
  });

  describe("ofertas omitidas por fallo de detalle", () => {
    it("guarda las ofertas leidas aunque el conector reporte omitidas", async () => {
      const conector = vi.fn<Conector>(async () => ({
        ofertas: [oferta("1"), oferta("2")],
        omitidas: 2,
      }));
      const { ejecutar, repo } = montar({
        empresas: [empresa(1)],
        conectores: { greenhouse: conector },
      });

      await ejecutar();

      expect(repo.guardarOferta).toHaveBeenCalledTimes(2);
    });

    it("no marca desaparecidas las ofertas de la empresa con omitidas", async () => {
      const conector = vi.fn<Conector>(async () => ({
        ofertas: [oferta("1")],
        omitidas: 2,
      }));
      const { ejecutar, repo } = montar({
        empresas: [empresa(1)],
        conectores: { greenhouse: conector },
      });

      await ejecutar();

      expect(repo.marcarDesaparecidas).not.toHaveBeenCalled();
    });

    it("las omitidas no cuentan como fallo: el resultado es ok y se registra un aviso en errores", async () => {
      const conector = vi.fn<Conector>(async () => ({
        ofertas: [oferta("1")],
        omitidas: 2,
      }));
      const { ejecutar, repo } = montar({
        empresas: [empresa(1)],
        conectores: { greenhouse: conector },
      });

      const resumen = await ejecutar();

      expect(resumen.resultado).toBe("ok");
      expect(resumen.errores).toHaveLength(1);
      expect(resumen.errores[0]?.empresaId).toBe(1);
      expect(resumen.errores[0]?.mensaje).toContain("2 ofertas omitidas por fallo");
      expect(repo.finalizarEjecucion).toHaveBeenCalledWith(ID_EJECUCION, INICIO, "ok", [
        expect.objectContaining({ empresaId: 1 }),
      ]);
    });

    it("con omitidas 0 en formato objeto se marcan desaparecidas como con un array", async () => {
      const conector = vi.fn<Conector>(async () => ({
        ofertas: [oferta("1")],
        omitidas: 0,
      }));
      const { ejecutar, repo } = montar({
        empresas: [empresa(1)],
        conectores: { greenhouse: conector },
      });

      const resumen = await ejecutar();

      expect(repo.marcarDesaparecidas).toHaveBeenCalledWith(1, INICIO);
      expect(resumen.errores).toHaveLength(0);
    });

    it("un conector que devuelve un array sigue marcando desaparecidas y no registra errores", async () => {
      const conector = vi.fn<Conector>(async () => [oferta("1")]);
      const { ejecutar, repo } = montar({
        empresas: [empresa(1)],
        conectores: { greenhouse: conector },
      });

      const resumen = await ejecutar();

      expect(repo.marcarDesaparecidas).toHaveBeenCalledWith(1, INICIO);
      expect(resumen.resultado).toBe("ok");
      expect(resumen.errores).toHaveLength(0);
    });

    it("solo se omite el marcado de la empresa con omitidas; la otra empresa sigue marcando", async () => {
      const conector = vi.fn<Conector>(async (slug) =>
        slug === "empresa-1"
          ? { ofertas: [oferta("1")], omitidas: 1 }
          : [oferta("2", { slug })],
      );
      const { ejecutar, repo } = montar({
        empresas: [empresa(1), empresa(2)],
        conectores: { greenhouse: conector },
      });

      await ejecutar();

      expect(repo.marcarDesaparecidas).toHaveBeenCalledTimes(1);
      expect(repo.marcarDesaparecidas).toHaveBeenCalledWith(2, INICIO);
    });
  });

  describe("fallos por empresa", () => {
    it("una empresa sin ats cuenta como fallo 'Sin conector' y no detiene a las demas", async () => {
      const conector = vi.fn<Conector>(async () => [oferta("1")]);
      const { ejecutar, repo } = montar({
        empresas: [empresa(1, { ats: null }), empresa(2)],
        conectores: { greenhouse: conector },
      });

      const resumen = await ejecutar();

      expect(resumen.errores).toHaveLength(1);
      expect(resumen.errores[0]?.empresaId).toBe(1);
      expect(resumen.errores[0]?.mensaje).toContain("Sin conector");
      expect(repo.guardarOferta).toHaveBeenCalledWith(2, expect.anything(), INICIO);
    });

    it("una empresa sin atsSlug cuenta como fallo 'Sin conector'", async () => {
      const { ejecutar } = montar({
        empresas: [empresa(1, { atsSlug: null })],
        conectores: { greenhouse: vi.fn<Conector>(async () => []) },
      });

      const resumen = await ejecutar();

      expect(resumen.resultado).toBe("error");
      expect(resumen.errores[0]?.mensaje).toContain("Sin conector");
    });

    it("una empresa con un ats que no tiene conector cuenta como fallo 'Sin conector'", async () => {
      const { ejecutar } = montar({
        empresas: [empresa(1, { ats: "workable" })],
        conectores: { greenhouse: vi.fn<Conector>(async () => []) },
      });

      const resumen = await ejecutar();

      expect(resumen.errores[0]?.mensaje).toContain("Sin conector");
    });

    it("si el conector lanza error, el mensaje es el de la excepcion y las demas empresas siguen", async () => {
      const conector = vi
        .fn<Conector>()
        .mockImplementationOnce(async () => {
          throw new Error("Board caido");
        })
        .mockImplementationOnce(async () => [oferta("1", { slug: "empresa-2" })]);
      const { ejecutar, repo } = montar({
        empresas: [empresa(1), empresa(2)],
        conectores: { greenhouse: conector },
      });

      const resumen = await ejecutar();

      expect(resumen.errores).toEqual([
        expect.objectContaining({ empresaId: 1, mensaje: "Error: Board caido" }),
      ]);
      expect(repo.guardarOferta).toHaveBeenCalledWith(2, expect.anything(), INICIO);
    });

    it("no marca desaparecidas en la empresa cuyo conector fallo", async () => {
      const conector = vi
        .fn<Conector>()
        .mockImplementationOnce(async () => {
          throw new Error("Board caido");
        })
        .mockImplementationOnce(async () => [oferta("1", { slug: "empresa-2" })]);
      const { ejecutar, repo } = montar({
        empresas: [empresa(1), empresa(2)],
        conectores: { greenhouse: conector },
      });

      await ejecutar();

      const empresasMarcadas = vi
        .mocked(repo.marcarDesaparecidas)
        .mock.calls.map((llamada) => llamada[0]);
      expect(empresasMarcadas).toEqual([2]);
    });

    it("si guardarOferta lanza un error con texto de la oferta, ni los errores ni los logs lo contienen y la empresa cuenta como fallo", async () => {
      const { ejecutar, repo, log } = montar({
        empresas: [empresa(1)],
        conectores: { greenhouse: vi.fn<Conector>(async () => [oferta("1")]) },
        repo: {
          guardarOferta: vi.fn<RepositorioPasada["guardarOferta"]>(async () => {
            throw new Error("Failed query: INSERT INTO ofertas params: SECRETO-OFERTA");
          }),
        },
      });

      const resumen = await ejecutar();

      expect(repo.guardarOferta).toHaveBeenCalled();
      expect(resumen.errores).toHaveLength(1);
      expect(resumen.errores[0]).toMatchObject({ empresaId: 1 });
      for (const error of resumen.errores) {
        expect(error.mensaje).not.toContain("SECRETO-OFERTA");
      }
      for (const llamada of [...log.info.mock.calls, ...log.warn.mock.calls, ...log.error.mock.calls]) {
        expect(String(llamada[0])).not.toContain("SECRETO-OFERTA");
      }
    });

    it("si guardarOferta lanza un error con codigo pg, el mensaje registrado conserva el codigo", async () => {
      const { ejecutar } = montar({
        empresas: [empresa(1)],
        conectores: { greenhouse: vi.fn<Conector>(async () => [oferta("1")]) },
        repo: {
          guardarOferta: vi.fn<RepositorioPasada["guardarOferta"]>(async () => {
            throw Object.assign(new Error("Failed query: params: SECRETO-OFERTA"), {
              code: "23505",
            });
          }),
        },
      });

      const resumen = await ejecutar();

      expect(resumen.errores[0]?.mensaje).toContain("23505");
      expect(resumen.errores[0]?.mensaje).not.toContain("SECRETO-OFERTA");
    });

    it("si el conector lanza, el mensaje registrado conserva el detalle del conector", async () => {
      const { ejecutar } = montar({
        empresas: [empresa(1)],
        conectores: {
          greenhouse: vi.fn<Conector>(async () => {
            throw new Error("fallo del conector");
          }),
        },
      });

      const resumen = await ejecutar();

      expect(resumen.errores[0]?.mensaje).toContain("fallo del conector");
    });

    it("tras un fallo de guardarOferta en la empresa 1, la empresa 2 se sigue procesando", async () => {
      const { ejecutar, repo } = montar({
        empresas: [empresa(1), empresa(2)],
        conectores: { greenhouse: vi.fn<Conector>(async () => [oferta("1")]) },
        repo: {
          guardarOferta: vi
            .fn<RepositorioPasada["guardarOferta"]>()
            .mockRejectedValueOnce(new Error("Failed query: INSERT INTO ofertas params: SECRETO-OFERTA"))
            .mockResolvedValue({ id: 2, creada: true }),
        },
      });

      const resumen = await ejecutar();

      expect(repo.guardarOferta).toHaveBeenCalledWith(2, expect.anything(), INICIO);
      expect(resumen.errores).toEqual([expect.objectContaining({ empresaId: 1 })]);
    });
  });

  describe("pausa entre empresas", () => {
    it("llama a sleep entre empresas consecutivas: 2 llamadas con 3 empresas", async () => {
      const { ejecutar, sleep } = montar({
        empresas: [empresa(1), empresa(2), empresa(3)],
        conectores: { greenhouse: vi.fn<Conector>(async () => []) },
        pausaMs: 1000,
      });

      await ejecutar();

      expect(sleep).toHaveBeenCalledTimes(2);
      expect(sleep).toHaveBeenCalledWith(1000);
    });

    it("no llama a sleep con una sola empresa", async () => {
      const { ejecutar, sleep } = montar({
        empresas: [empresa(1)],
        conectores: { greenhouse: vi.fn<Conector>(async () => []) },
        pausaMs: 1000,
      });

      await ejecutar();

      expect(sleep).not.toHaveBeenCalled();
    });

    it("usa 5000 ms de pausa por defecto", async () => {
      const { ejecutar, sleep } = montar({
        empresas: [empresa(1), empresa(2)],
        conectores: { greenhouse: vi.fn<Conector>(async () => []) },
      });

      await ejecutar();

      expect(sleep).toHaveBeenCalledWith(5000);
    });
  });

  describe("resultado de la ejecucion", () => {
    it("sin empresas el resultado es ok y se finaliza la ejecucion", async () => {
      const { ejecutar, repo } = montar({ empresas: [] });

      const resumen = await ejecutar();

      expect(resumen.resultado).toBe("ok");
      expect(resumen.empresas).toBe(0);
      expect(resumen.ejecucionId).toBe(ID_EJECUCION);
      expect(repo.finalizarEjecucion).toHaveBeenCalledTimes(1);
      expect(repo.finalizarEjecucion).toHaveBeenCalledWith(ID_EJECUCION, INICIO, "ok", []);
    });

    it("sin fallos el resultado es ok", async () => {
      const { ejecutar } = montar({
        empresas: [empresa(1), empresa(2)],
        conectores: { greenhouse: vi.fn<Conector>(async () => [oferta("1")]) },
      });

      const resumen = await ejecutar();

      expect(resumen.resultado).toBe("ok");
      expect(resumen.errores).toEqual([]);
    });

    it("con algun fallo pero no todas las empresas fallidas el resultado es parcial", async () => {
      const conector = vi
        .fn<Conector>()
        .mockImplementationOnce(async () => {
          throw new Error("Board caido");
        })
        .mockImplementationOnce(async () => [oferta("1", { slug: "empresa-2" })]);
      const { ejecutar } = montar({
        empresas: [empresa(1), empresa(2)],
        conectores: { greenhouse: conector },
      });

      const resumen = await ejecutar();

      expect(resumen.resultado).toBe("parcial");
    });

    it("con todas las empresas fallidas el resultado es error", async () => {
      const { ejecutar } = montar({
        empresas: [empresa(1), empresa(2)],
        conectores: {
          greenhouse: vi.fn<Conector>(async () => {
            throw new Error("Board caido");
          }),
        },
      });

      const resumen = await ejecutar();

      expect(resumen.resultado).toBe("error");
      expect(resumen.errores).toHaveLength(2);
    });

    it("con una unica empresa fallida el resultado es error", async () => {
      const { ejecutar } = montar({
        empresas: [empresa(1, { ats: null })],
      });

      const resumen = await ejecutar();

      expect(resumen.resultado).toBe("error");
    });

    it("registra el inicio antes de listar empresas", async () => {
      const { ejecutar, repo } = montar({ empresas: [] });

      await ejecutar();

      const ordenInicio = vi.mocked(repo.iniciarEjecucion).mock.invocationCallOrder[0] ?? 0;
      const ordenListado =
        vi.mocked(repo.listarEmpresasAprobadas).mock.invocationCallOrder[0] ?? 0;
      expect(ordenInicio).toBeLessThan(ordenListado);
      expect(repo.iniciarEjecucion).toHaveBeenCalledWith(INICIO);
    });

    it("finaliza con fin = ahora() al terminar, incluidas las pausas", async () => {
      const { ejecutar, repo } = montar({
        empresas: [empresa(1), empresa(2)],
        conectores: { greenhouse: vi.fn<Conector>(async () => [oferta("1")]) },
        pausaMs: 1000,
      });

      await ejecutar();

      expect(repo.finalizarEjecucion).toHaveBeenCalledWith(
        ID_EJECUCION,
        new Date(INICIO.getTime() + 1000),
        "ok",
        [],
      );
    });

    it("finaliza con los errores acumulados", async () => {
      const { ejecutar, repo } = montar({
        empresas: [empresa(1, { ats: null })],
      });

      await ejecutar();

      expect(repo.finalizarEjecucion).toHaveBeenCalledWith(
        ID_EJECUCION,
        INICIO,
        "error",
        [expect.objectContaining({ empresaId: 1 })],
      );
    });
  });

  describe("aviso por cero ofertas", () => {
    it("avisa con [WARNING] cuando lleva tres dias o mas sin ofertas (por creadaEn)", async () => {
      const { ejecutar, log } = montar({
        empresas: [empresa(1, { creadaEn: new Date(INICIO.getTime() - 3 * DIA_MS) })],
        conectores: { greenhouse: vi.fn<Conector>(async () => []) },
      });

      const resumen = await ejecutar();

      expect(resumen.errores).toEqual([
        expect.objectContaining({
          empresaId: 1,
          mensaje: expect.stringMatching(/^\[WARNING\]/),
        }),
      ]);
      expect(log.warn).toHaveBeenCalled();
    });

    it("el aviso no cuenta como fallo: una pasada solo con avisos es ok", async () => {
      const { ejecutar, repo } = montar({
        empresas: [empresa(1, { creadaEn: new Date(INICIO.getTime() - 5 * DIA_MS) })],
        conectores: { greenhouse: vi.fn<Conector>(async () => []) },
      });

      const resumen = await ejecutar();

      expect(resumen.resultado).toBe("ok");
      expect(repo.finalizarEjecucion).toHaveBeenCalledWith(
        ID_EJECUCION,
        INICIO,
        "ok",
        [expect.objectContaining({ empresaId: 1 })],
      );
    });

    it("no avisa con menos de tres dias sin ofertas", async () => {
      const { ejecutar, log } = montar({
        empresas: [empresa(1, { creadaEn: new Date(INICIO.getTime() - 2 * DIA_MS) })],
        conectores: { greenhouse: vi.fn<Conector>(async () => []) },
      });

      const resumen = await ejecutar();

      expect(resumen.errores).toEqual([]);
      expect(log.warn).not.toHaveBeenCalled();
    });

    it("usa la ultima vista de una oferta en lugar de creadaEn cuando existe", async () => {
      const { ejecutar, repo } = montar({
        empresas: [empresa(1, { creadaEn: new Date(INICIO.getTime() - 30 * DIA_MS) })],
        conectores: { greenhouse: vi.fn<Conector>(async () => []) },
        repo: { ultimaVistaOferta: vi.fn(async () => new Date(INICIO.getTime() - DIA_MS)) },
      });

      const resumen = await ejecutar();

      expect(repo.ultimaVistaOferta).toHaveBeenCalledWith(1);
      expect(resumen.errores).toEqual([]);
    });

    it("avisa si la ultima vista es de hace tres dias aunque creadaEn sea reciente", async () => {
      const { ejecutar } = montar({
        empresas: [empresa(1, { creadaEn: new Date(INICIO.getTime() - DIA_MS) })],
        conectores: { greenhouse: vi.fn<Conector>(async () => []) },
        repo: {
          ultimaVistaOferta: vi.fn(async () => new Date(INICIO.getTime() - 3 * DIA_MS)),
        },
      });

      const resumen = await ejecutar();

      expect(resumen.errores[0]?.mensaje).toMatch(/^\[WARNING\]/);
    });

    it("respeta diasCeroOfertas cuando se indica", async () => {
      const { ejecutar } = montar({
        empresas: [empresa(1, { creadaEn: new Date(INICIO.getTime() - 3 * DIA_MS) })],
        conectores: { greenhouse: vi.fn<Conector>(async () => []) },
        diasCeroOfertas: 5,
      });

      const resumen = await ejecutar();

      expect(resumen.errores).toEqual([]);
    });

    it("no avisa cuando la empresa tiene ofertas", async () => {
      const { ejecutar, log } = montar({
        empresas: [empresa(1, { creadaEn: new Date(INICIO.getTime() - 30 * DIA_MS) })],
        conectores: { greenhouse: vi.fn<Conector>(async () => [oferta("1")]) },
      });

      const resumen = await ejecutar();

      expect(resumen.errores).toEqual([]);
      expect(log.warn).not.toHaveBeenCalled();
    });

    it("marca desaparecidas aunque el conector devuelva lista vacia", async () => {
      const { ejecutar, repo } = montar({
        empresas: [empresa(1)],
        conectores: { greenhouse: vi.fn<Conector>(async () => []) },
      });

      await ejecutar();

      expect(repo.guardarOferta).not.toHaveBeenCalled();
      expect(repo.marcarDesaparecidas).toHaveBeenCalledWith(1, INICIO);
    });
  });

  describe("fallo al listar empresas", () => {
    it("cierra la ejecucion con resultado error y relanza el error original", async () => {
      const { ejecutar, repo } = montar({
        repo: {
          listarEmpresasAprobadas: vi.fn(async () => {
            throw new Error("BD no disponible");
          }),
        },
      });

      await expect(ejecutar()).rejects.toThrow("BD no disponible");

      expect(repo.iniciarEjecucion).toHaveBeenCalledTimes(1);
      expect(repo.finalizarEjecucion).toHaveBeenCalledTimes(1);
      expect(repo.finalizarEjecucion).toHaveBeenCalledWith(ID_EJECUCION, INICIO, "error", [
        { empresaId: 0, mensaje: "Error: BD no disponible" },
      ]);
    });
  });

  describe("puntuacion de ofertas nuevas", () => {
    // Perfil real, cargado antes de las pruebas del grupo y no al importar el fichero.
    let PERFIL: Perfil;
    beforeAll(() => {
      PERFIL = cargarPerfil(
        fileURLToPath(new URL("../../../config/perfil.yaml", import.meta.url)),
      );
    });

    // Opciones nuevas en cada llamada; el modelo no se ejecuta porque puntuarLote va simulado.
    function opcionesPrueba() {
      return {
        config: {
          ejecutable: "no-usar",
          modelo: "sonnet",
          maxLlamadasDia: 10,
          timeoutMs: 1000,
          maxTurnos: 3,
        },
        tope: new TopeDiario(10),
      };
    }

    // Oferta que pasa las reglas del perfil (remoto, backend, sin sueldo).
    function ofertaPuntuable(idExterno: string, overrides: Partial<OfertaNormalizada> = {}) {
      return oferta(idExterno, {
        titulo: "Ingeniero/a de backend",
        ubicacion: "Remoto",
        ...overrides,
      });
    }

    // Desglose minimo cuyo total coincide con la puntuacion simulada.
    function desgloseDe(total: number): DesglosePuntuacion {
      return {
        version: 1,
        prioridad: "aprender",
        variables: [{ variable: "puesto", peso: 25, factor: 1, puntos: 25, detalle: "prioritario" }],
        penalizaciones: [],
        total,
      };
    }

    type ResultadoPuntuada = Extract<ResultadoPuntuacion, { estado: "puntuada" }>;

    function puntuada(puntuacion: number, motivos: string[] = ["encaje con backend"]): ResultadoPuntuada {
      return {
        estado: "puntuada",
        puntuacion,
        motivos,
        modelo: "sonnet",
        desglose: desgloseDe(puntuacion),
        datosExtraidos: datosVacios(),
        avisosEvidencia: [],
        filtroDuro: { decision: "pasar", motivos: [] },
        veredicto: "aceptar",
        motivoVeredicto: null,
        resumen: null,
        rechazoExperiencia: null,
      };
    }

    // Puntuada con veredicto rechazar; motivo null simula un veredicto sin motivo.
    function rechazada(motivoVeredicto: string | null, motivos: string[] = ["encaje con backend"]): ResultadoPuntuacion {
      return { ...puntuada(70, motivos), veredicto: "rechazar", motivoVeredicto };
    }

    function sinPuntuar(
      razon: "error_api" | "tope_diario" | "timeout" | "fallo_ejecucion" | "salida_invalida",
      detalle: string,
    ): ResultadoPuntuacion {
      return { estado: "sin_puntuar", razon, detalle };
    }

    // Simula puntuarLote devolviendo un resultado por oferta del lote, en el mismo orden.
    function loteSimulado(resultado: (oferta: OfertaNormalizada) => ResultadoPuntuacion) {
      return vi.fn(async (ofertas: OfertaNormalizada[]) => ofertas.map(resultado));
    }

    function dependencias(puntuarLote: DependenciasPuntuacion["puntuarLote"]): DependenciasPuntuacion {
      return { perfil: PERFIL, opciones: opcionesPrueba(), puntuarLote };
    }

    it("sin dependencias de puntuacion no puntua: el resumen cuenta las nuevas como sin puntuar", async () => {
      const conector = vi.fn<Conector>(async () => [ofertaPuntuable("1"), ofertaPuntuable("2")]);
      const { ejecutar, repo } = montar({
        empresas: [empresa(1)],
        conectores: { greenhouse: conector },
      });

      const resumen = await ejecutar();

      expect(repo.guardarExtraccionYPuntuar).not.toHaveBeenCalled();
      expect(resumen).toMatchObject({
        ofertasNuevas: 2,
        ofertasPuntuadas: 0,
        ofertasDescartadas: 0,
        ofertasSinPuntuar: 2,
      });
      expect(resumen.errores).toEqual([]);
    });

    it("llama a puntuarLote una sola vez con las nuevas, el perfil y las opciones", async () => {
      const puntuarLote = loteSimulado(() => puntuada(80));
      const deps = dependencias(puntuarLote);
      const conector = vi.fn<Conector>(async () => [ofertaPuntuable("1"), ofertaPuntuable("2")]);
      const { ejecutar } = montar({
        empresas: [empresa(1)],
        conectores: { greenhouse: conector },
        puntuacion: deps,
      });

      await ejecutar();

      expect(puntuarLote).toHaveBeenCalledTimes(1);
      expect(puntuarLote).toHaveBeenCalledWith(
        [ofertaPuntuable("1"), ofertaPuntuable("2")],
        PERFIL,
        deps.opciones,
      );
    });

    it("solo puntua las ofertas que el repositorio marca como creadas", async () => {
      const puntuarLote = loteSimulado(() => puntuada(70));
      const conector = vi.fn<Conector>(async () => [ofertaPuntuable("1"), ofertaPuntuable("2")]);
      const repo: Partial<RepositorioPasada> = {
        guardarOferta: vi
          .fn<RepositorioPasada["guardarOferta"]>()
          .mockResolvedValueOnce({ id: 1, creada: true })
          .mockResolvedValueOnce({ id: 2, creada: false }),
      };
      const { ejecutar } = montar({
        empresas: [empresa(1)],
        conectores: { greenhouse: conector },
        repo,
        puntuacion: dependencias(puntuarLote),
      });

      const resumen = await ejecutar();

      expect(puntuarLote).toHaveBeenCalledWith([ofertaPuntuable("1")], PERFIL, expect.anything());
      expect(resumen.ofertasPuntuadas).toBe(1);
    });

    it("descarta con las reglas las ofertas que no encajan y no las pasa a puntuarLote", async () => {
      const puntuarLote = loteSimulado(() => puntuada(70));
      const conector = vi.fn<Conector>(async () => [
        ofertaPuntuable("1"),
        ofertaPuntuable("2", { titulo: "Desarrollador frontend" }),
        ofertaPuntuable("3", { ubicacion: "New York, NY" }),
      ]);
      const { ejecutar, repo } = montar({
        empresas: [empresa(1)],
        conectores: { greenhouse: conector },
        puntuacion: dependencias(puntuarLote),
      });

      const resumen = await ejecutar();

      expect(puntuarLote).toHaveBeenCalledWith([ofertaPuntuable("1")], PERFIL, expect.anything());
      expect(resumen).toMatchObject({
        ofertasPuntuadas: 1,
        ofertasDescartadas: 2,
        ofertasDescartadasPrevio: 2,
        ofertasSinPuntuar: 0,
      });
      expect(repo.guardarExtraccionYPuntuar).toHaveBeenCalledTimes(1);
    });

    it("no llama a puntuarLote si ninguna nueva pasa las reglas", async () => {
      const puntuarLote = loteSimulado(() => puntuada(70));
      const conector = vi.fn<Conector>(async () => [
        ofertaPuntuable("1", { titulo: "Desarrollador frontend" }),
      ]);
      const { ejecutar } = montar({
        empresas: [empresa(1)],
        conectores: { greenhouse: conector },
        puntuacion: dependencias(puntuarLote),
      });

      const resumen = await ejecutar();

      expect(puntuarLote).not.toHaveBeenCalled();
      expect(resumen.ofertasDescartadas).toBe(1);
    });

    // Supuesto: sin candidatas no se hace ninguna llamada al modelo. No esta en el contrato
    // explicito, pero una llamada con lista vacia gastaria tope diario sin motivo.
    it("no llama a puntuarLote cuando la pasada no trae ofertas nuevas", async () => {
      const puntuarLote = loteSimulado(() => puntuada(70));
      const { ejecutar } = montar({
        empresas: [empresa(1)],
        conectores: { greenhouse: vi.fn<Conector>(async () => []) },
        puntuacion: dependencias(puntuarLote),
      });

      const resumen = await ejecutar();

      expect(puntuarLote).not.toHaveBeenCalled();
      expect(resumen).toMatchObject({ ofertasPuntuadas: 0, ofertasSinPuntuar: 0 });
    });

    it("guarda la puntuacion con el id devuelto por guardarOferta y los motivos unidos", async () => {
      const puntuarLote = loteSimulado(() => puntuada(82, ["encaje con backend", "remoto"]));
      const conector = vi.fn<Conector>(async () => [ofertaPuntuable("9001")]);
      const repo: Partial<RepositorioPasada> = {
        guardarOferta: vi.fn(async () => ({ id: 101, creada: true })),
      };
      const { ejecutar, repo: repoMontado } = montar({
        empresas: [empresa(1)],
        conectores: { greenhouse: conector },
        repo,
        puntuacion: dependencias(puntuarLote),
      });

      const resumen = await ejecutar();

      expect(repoMontado.guardarExtraccionYPuntuar).toHaveBeenCalledWith(
        101,
        expect.anything(),
        expect.anything(),
        expect.objectContaining({
          puntuacion: 82,
          motivo: "encaje con backend; remoto",
          modelo: "sonnet",
          desglose: desgloseDe(82),
        }),
      );
      expect(vi.mocked(repoMontado.guardarExtraccionYPuntuar).mock.calls[0]?.[3].rechazada).not.toBe(true);
      expect(resumen.ofertasPuntuadas).toBe(1);
      expect(resumen.ofertasSinPuntuar).toBe(0);
    });

    it("un sin_puntuar de error_api suma a sinPuntuar, registra error con la empresa y no cambia el resultado", async () => {
      const puntuarLote = loteSimulado(() => sinPuntuar("error_api", "HTTP 500"));
      const conector = vi.fn<Conector>(async () => [ofertaPuntuable("9001")]);
      const repo: Partial<RepositorioPasada> = {
        guardarOferta: vi.fn(async () => ({ id: 101, creada: true })),
      };
      const { ejecutar, repo: repoMontado } = montar({
        empresas: [empresa(1)],
        conectores: { greenhouse: conector },
        repo,
        puntuacion: dependencias(puntuarLote),
      });

      const resumen = await ejecutar();

      expect(repoMontado.guardarExtraccionYPuntuar).not.toHaveBeenCalled();
      expect(resumen.ofertasSinPuntuar).toBe(1);
      expect(resumen.resultado).toBe("ok");
      expect(resumen.errores).toEqual([
        expect.objectContaining({
          empresaId: 1,
          mensaje: expect.stringMatching(/101|9001/),
        }),
      ]);
      const mensaje = resumen.errores[0]?.mensaje ?? "";
      expect(mensaje).toContain("error_api");
      expect(mensaje).toContain("HTTP 500");
    });

    it("agrupa los sin_puntuar por tope_diario en una sola entrada con empresaId 0", async () => {
      const puntuarLote = loteSimulado(() => sinPuntuar("tope_diario", "Tope diario alcanzado"));
      const conector = vi.fn<Conector>(async (slug) => [
        ofertaPuntuable(`${slug}-1`, { slug }),
        ofertaPuntuable(`${slug}-2`, { slug }),
      ]);
      const { ejecutar } = montar({
        empresas: [empresa(1, { atsSlug: "uno" }), empresa(2, { atsSlug: "dos" })],
        conectores: { greenhouse: conector },
        puntuacion: dependencias(puntuarLote),
      });

      const resumen = await ejecutar();

      expect(resumen.ofertasSinPuntuar).toBe(4);
      expect(resumen.resultado).toBe("ok");
      expect(resumen.errores).toEqual([
        expect.objectContaining({
          empresaId: 0,
          mensaje: expect.stringMatching(/Tope diario.*4|4.*Tope diario/),
        }),
      ]);
    });

    it("el lote que recibe puntuarLote va intercalado por empresa aunque una tenga muchas ofertas", async () => {
      // Empresa "uno" con 4 ofertas, "dos" con 1, "tres" con 2. Entrada: uno, uno, uno, uno, dos, tres, tres.
      const puntuarLote = loteSimulado(() => puntuada(70));
      const conector = vi.fn<Conector>(async (slug) => {
        const cuantas = slug === "uno" ? 4 : slug === "dos" ? 1 : 2;
        return Array.from({ length: cuantas }, (_, i) =>
          ofertaPuntuable(`${slug}-${i + 1}`, { slug }),
        );
      });
      const { ejecutar } = montar({
        empresas: [empresa(1, { atsSlug: "uno" }), empresa(2, { atsSlug: "dos" }), empresa(3, { atsSlug: "tres" })],
        conectores: { greenhouse: conector },
        puntuacion: dependencias(puntuarLote),
      });

      const resumen = await ejecutar();

      expect(puntuarLote).toHaveBeenCalledTimes(1);
      const lote = puntuarLote.mock.calls[0]?.[0] ?? [];
      expect(lote.map((o) => o.idExterno)).toEqual([
        "uno-1",
        "dos-1",
        "tres-1",
        "uno-2",
        "tres-2",
        "uno-3",
        "uno-4",
      ]);
      expect(resumen.ofertasNuevas).toBe(7);
    });

    it("con el tope agotado a mitad de lote, las puntuadas incluyen una oferta de cada empresa y el resto cuenta como tope_diario", async () => {
      // Tras el reparto el lote es uno-1, dos-1, tres-1, uno-2, tres-2, uno-3, uno-4.
      // Solo las tres primeras se puntuan; el resto vuelve como tope_diario.
      const puntuarLote = vi.fn(async (ofertas: OfertaNormalizada[]) =>
        ofertas.map((o, indice) =>
          indice < 3
            ? puntuada(70, [o.slug ?? ""])
            : sinPuntuar("tope_diario", "Tope diario alcanzado"),
        ),
      );
      const conector = vi.fn<Conector>(async (slug) => {
        const cuantas = slug === "uno" ? 4 : slug === "dos" ? 1 : 2;
        return Array.from({ length: cuantas }, (_, i) =>
          ofertaPuntuable(`${slug}-${i + 1}`, { slug }),
        );
      });
      const { ejecutar, repo } = montar({
        empresas: [empresa(1, { atsSlug: "uno" }), empresa(2, { atsSlug: "dos" }), empresa(3, { atsSlug: "tres" })],
        conectores: { greenhouse: conector },
        puntuacion: dependencias(puntuarLote),
      });

      const resumen = await ejecutar();

      const motivosGuardados = vi
        .mocked(repo.guardarExtraccionYPuntuar)
        .mock.calls.map(([, , , datos]) => datos.motivo);
      expect(motivosGuardados).toHaveLength(3);
      expect(motivosGuardados).toEqual(expect.arrayContaining(["uno", "dos", "tres"]));
      expect(resumen).toMatchObject({
        ofertasNuevas: 7,
        ofertasPuntuadas: 3,
        ofertasSinPuntuar: 4,
      });
      expect(resumen.claude).toEqual({ topeAlcanzado: 4, fallos: 0 });
      expect(resumen.errores).toEqual([
        expect.objectContaining({
          empresaId: 0,
          mensaje: expect.stringMatching(/Tope diario.*4|4.*Tope diario/),
        }),
      ]);
    });

    it("si guardarExtraccionYPuntuar lanza, esa oferta cuenta como sin puntuar y las demas se siguen guardando", async () => {
      const puntuarLote = loteSimulado(() => puntuada(70));
      const conector = vi.fn<Conector>(async () => [ofertaPuntuable("1"), ofertaPuntuable("2")]);
      const repo: Partial<RepositorioPasada> = {
        guardarExtraccionYPuntuar: vi
          .fn<RepositorioPasada["guardarExtraccionYPuntuar"]>()
          .mockRejectedValueOnce(new Error("BD caida"))
          .mockResolvedValue({ creada: true }),
      };
      const { ejecutar, repo: repoMontado } = montar({
        empresas: [empresa(1)],
        conectores: { greenhouse: conector },
        repo,
        puntuacion: dependencias(puntuarLote),
      });

      const resumen = await ejecutar();

      expect(repoMontado.guardarExtraccionYPuntuar).toHaveBeenCalledTimes(2);
      expect(resumen.ofertasPuntuadas).toBe(1);
      expect(resumen.ofertasSinPuntuar).toBe(1);
      expect(resumen.errores).toEqual([
        expect.objectContaining({
          empresaId: 1,
          mensaje: expect.stringContaining("no se pudo guardar"),
        }),
      ]);
      expect(resumen.resultado).toBe("ok");
    });

    it("si puntuarLote lanza, las ofertas del lote cuentan como sin puntuar y la pasada termina normal", async () => {
      const puntuarLote = vi.fn(async () => {
        throw new Error("Lote caido");
      });
      const conector = vi.fn<Conector>(async () => [ofertaPuntuable("1"), ofertaPuntuable("2")]);
      const { ejecutar, repo } = montar({
        empresas: [empresa(1)],
        conectores: { greenhouse: conector },
        puntuacion: dependencias(puntuarLote),
      });

      const resumen = await ejecutar();

      expect(resumen.ofertasSinPuntuar).toBe(2);
      expect(resumen.ofertasPuntuadas).toBe(0);
      expect(resumen.resultado).toBe("ok");
      expect(resumen.errores.length).toBeGreaterThanOrEqual(1);
      expect(repo.guardarExtraccionYPuntuar).not.toHaveBeenCalled();
      expect(repo.registrarFalloExtraccion).toHaveBeenCalledTimes(2);
      expect(repo.registrarFalloExtraccion).toHaveBeenNthCalledWith(1, 1);
      expect(repo.registrarFalloExtraccion).toHaveBeenNthCalledWith(2, 2);
      expect(repo.finalizarEjecucion).toHaveBeenCalledTimes(1);
    });

    it("la puntuacion ocurre antes de finalizarEjecucion", async () => {
      const puntuarLote = loteSimulado(() => puntuada(70));
      const conector = vi.fn<Conector>(async () => [ofertaPuntuable("1")]);
      const { ejecutar, repo } = montar({
        empresas: [empresa(1)],
        conectores: { greenhouse: conector },
        puntuacion: dependencias(puntuarLote),
      });

      await ejecutar();

      const ordenFinal = vi.mocked(repo.finalizarEjecucion).mock.invocationCallOrder[0] ?? 0;
      const ordenLote = puntuarLote.mock.invocationCallOrder[0] ?? 0;
      const ordenGuardado = vi.mocked(repo.guardarExtraccionYPuntuar).mock.invocationCallOrder[0] ?? 0;
      expect(ordenLote).toBeGreaterThan(0);
      expect(ordenLote).toBeLessThan(ordenFinal);
      expect(ordenGuardado).toBeLessThan(ordenFinal);
    });

    it("en una segunda pasada con las mismas ofertas no llama a puntuarLote ni a guardarExtraccionYPuntuar", async () => {
      let vez = 0;
      const puntuarLote = loteSimulado(() => puntuada(70));
      const conector = vi.fn<Conector>(async () => [ofertaPuntuable("1")]);
      const repo: Partial<RepositorioPasada> = {
        guardarOferta: vi.fn(async () => {
          vez += 1;
          return { id: 1, creada: vez === 1 };
        }),
      };
      const { ejecutar, repo: repoMontado } = montar({
        empresas: [empresa(1)],
        conectores: { greenhouse: conector },
        repo,
        puntuacion: dependencias(puntuarLote),
      });

      await ejecutar();
      const segunda = await ejecutar();

      expect(puntuarLote).toHaveBeenCalledTimes(1);
      expect(repoMontado.guardarExtraccionYPuntuar).toHaveBeenCalledTimes(1);
      expect(segunda).toMatchObject({
        ofertasNuevas: 0,
        ofertasPuntuadas: 0,
        ofertasSinPuntuar: 0,
      });
    });

    describe("veredicto del modelo", () => {
      function repoConId101(): Partial<RepositorioPasada> {
        return { guardarOferta: vi.fn(async () => ({ id: 101, creada: true })) };
      }

      it("con veredicto rechazar guarda rechazada true y el motivo con el prefijo del agente", async () => {
        const puntuarLote = loteSimulado(() => rechazada("Exige ingles nativo"));
        const conector = vi.fn<Conector>(async () => [ofertaPuntuable("9001")]);
        const { ejecutar, repo: repoMontado } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: conector },
          repo: repoConId101(),
          puntuacion: dependencias(puntuarLote),
        });

        await ejecutar();

        expect(repoMontado.guardarExtraccionYPuntuar).toHaveBeenCalledWith(101, expect.anything(), expect.anything(), {
          puntuacion: 70,
          motivo: "Rechazada por el agente: Exige ingles nativo; encaje con backend",
          modelo: "sonnet",
          desglose: desgloseDe(70),
          resumen: null,
          rechazada: true,
        });
      });

      it("con veredicto rechazar sin motivo usa 'sin motivo indicado'", async () => {
        const puntuarLote = loteSimulado(() => rechazada(null));
        const conector = vi.fn<Conector>(async () => [ofertaPuntuable("9001")]);
        const { ejecutar, repo: repoMontado } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: conector },
          repo: repoConId101(),
          puntuacion: dependencias(puntuarLote),
        });

        await ejecutar();

        expect(repoMontado.guardarExtraccionYPuntuar).toHaveBeenCalledWith(
          101,
          expect.anything(),
          expect.anything(),
          expect.objectContaining({
            motivo: "Rechazada por el agente: sin motivo indicado; encaje con backend",
            rechazada: true,
          }),
        );
      });

      it("la oferta rechazada cuenta en ofertasPuntuadas y tambien en ofertasRechazadas", async () => {
        const puntuarLote = loteSimulado(() => rechazada("Exige ingles nativo"));
        const conector = vi.fn<Conector>(async () => [ofertaPuntuable("9001")]);
        const { ejecutar } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: conector },
          repo: repoConId101(),
          puntuacion: dependencias(puntuarLote),
        });

        const resumen = await ejecutar();

        expect(resumen).toMatchObject({
          ofertasPuntuadas: 1,
          ofertasRechazadas: 1,
          ofertasSinPuntuar: 0,
        });
      });

      it("con veredicto aceptar el motivo es el habitual, no se marca rechazada y ofertasRechazadas es 0", async () => {
        const puntuarLote = loteSimulado(() => puntuada(70));
        const conector = vi.fn<Conector>(async () => [ofertaPuntuable("9001")]);
        const { ejecutar, repo: repoMontado } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: conector },
          repo: repoConId101(),
          puntuacion: dependencias(puntuarLote),
        });

        const resumen = await ejecutar();

        expect(repoMontado.guardarExtraccionYPuntuar).toHaveBeenCalledWith(
          101,
          expect.anything(),
          expect.anything(),
          expect.objectContaining({ motivo: "encaje con backend" }),
        );
        expect(vi.mocked(repoMontado.guardarExtraccionYPuntuar).mock.calls[0]?.[3].rechazada).not.toBe(true);
        expect(resumen.ofertasRechazadas).toBe(0);
      });

      it("sin dependencias de puntuacion ofertasRechazadas vale 0", async () => {
        const conector = vi.fn<Conector>(async () => [ofertaPuntuable("1")]);
        const { ejecutar } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: conector },
        });

        const resumen = await ejecutar();

        expect(resumen.ofertasRechazadas).toBe(0);
      });

      it("con avisoVeredicto registra un [WARNING] con el id y el aviso, y guarda la oferta como aceptada", async () => {
        const aviso = "La salida no trae un veredicto valido";
        const puntuarLote = loteSimulado(() => ({
          ...puntuada(70),
          avisoVeredicto: aviso,
        }));
        const conector = vi.fn<Conector>(async () => [ofertaPuntuable("9001")]);
        const { ejecutar, repo: repoMontado, log } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: conector },
          repo: repoConId101(),
          puntuacion: dependencias(puntuarLote),
        });

        const resumen = await ejecutar();

        expect(log.warn).toHaveBeenCalledWith(
          expect.stringMatching(new RegExp(`^\\[WARNING\\] Oferta 101 .*${aviso}`)),
        );
        expect(repoMontado.guardarExtraccionYPuntuar).toHaveBeenCalledWith(
          101,
          expect.anything(),
          expect.anything(),
          expect.objectContaining({ motivo: "encaje con backend" }),
        );
        expect(vi.mocked(repoMontado.guardarExtraccionYPuntuar).mock.calls[0]?.[3].rechazada).not.toBe(true);
        expect(resumen).toMatchObject({ ofertasPuntuadas: 1, ofertasRechazadas: 0 });
      });
    });

    describe("rechazo por reglas de experiencia", () => {
      function repoConId101(): Partial<RepositorioPasada> {
        return { guardarOferta: vi.fn(async () => ({ id: 101, creada: true })) };
      }

      // Puntuada que el modelo acepta, pero con 6 anos pedidos: claude.ts fija rechazoExperiencia.
      function puntuadaConExperiencia(nivel: "senior" | "desconocido" = "desconocido"): ResultadoPuntuacion {
        return {
          ...puntuada(70),
          datosExtraidos: datosDe({ experiencia_anos_min: 6, nivel_puesto: nivel }),
          rechazoExperiencia: "pide 6 anos de experiencia, a partir de 5",
        };
      }

      it("oferta con 6 anos pedidos se guarda rechazada con el motivo de experiencia aunque el veredicto sea aceptar", async () => {
        const puntuarLote = loteSimulado(() => puntuadaConExperiencia());
        const { ejecutar, repo } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: vi.fn<Conector>(async () => [ofertaPuntuable("9001")]) },
          repo: repoConId101(),
          puntuacion: dependencias(puntuarLote),
        });

        await ejecutar();

        expect(repo.guardarExtraccionYPuntuar).toHaveBeenCalledWith(
          101,
          expect.anything(),
          expect.anything(),
          expect.objectContaining({
            rechazada: true,
            motivo: expect.stringMatching(
              /^Rechazada por reglas de experiencia: pide 6 anos de experiencia, a partir de 5; encaje con backend$/,
            ),
          }),
        );
      });

      it("la oferta rechazada por experiencia cuenta en ofertasPuntuadas y en ofertasRechazadas", async () => {
        const puntuarLote = loteSimulado(() => puntuadaConExperiencia());
        const { ejecutar } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: vi.fn<Conector>(async () => [ofertaPuntuable("9001")]) },
          repo: repoConId101(),
          puntuacion: dependencias(puntuarLote),
        });

        const resumen = await ejecutar();

        expect(resumen).toMatchObject({ ofertasPuntuadas: 1, ofertasRechazadas: 1, ofertasSinPuntuar: 0 });
      });

      it("la extraccion guarda nivelPuesto junto a los anos de experiencia", async () => {
        const puntuarLote = loteSimulado(() => puntuadaConExperiencia("senior"));
        const { ejecutar, repo } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: vi.fn<Conector>(async () => [ofertaPuntuable("9001")]) },
          repo: repoConId101(),
          puntuacion: dependencias(puntuarLote),
        });

        await ejecutar();

        expect(repo.guardarExtraccionYPuntuar).toHaveBeenCalledWith(
          101,
          expect.objectContaining({ experienciaAnosMin: 6, nivelPuesto: "senior" }),
          expect.anything(),
          expect.anything(),
        );
      });
    });

    describe("resumen de la oferta", () => {
      function repoConId101(): Partial<RepositorioPasada> {
        return { guardarOferta: vi.fn(async () => ({ id: 101, creada: true })) };
      }

      it("pasa el resumen del resultado a guardarExtraccionYPuntuar", async () => {
        const resumen = "Backend en Node.js para una fintech. Remoto desde Espana.";
        const puntuarLote = loteSimulado(() => ({ ...puntuada(70), resumen }));
        const conector = vi.fn<Conector>(async () => [ofertaPuntuable("9001")]);
        const { ejecutar, repo: repoMontado } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: conector },
          repo: repoConId101(),
          puntuacion: dependencias(puntuarLote),
        });

        await ejecutar();

        expect(repoMontado.guardarExtraccionYPuntuar).toHaveBeenCalledWith(
          101,
          expect.anything(),
          expect.anything(),
          expect.objectContaining({ resumen, puntuacion: 70 }),
        );
      });

      it("con resumen null guarda resumen null sin marcar la oferta como rechazada", async () => {
        const puntuarLote = loteSimulado(() => ({ ...puntuada(70), resumen: null }));
        const conector = vi.fn<Conector>(async () => [ofertaPuntuable("9001")]);
        const { ejecutar, repo: repoMontado } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: conector },
          repo: repoConId101(),
          puntuacion: dependencias(puntuarLote),
        });

        await ejecutar();

        expect(repoMontado.guardarExtraccionYPuntuar).toHaveBeenCalledWith(
          101,
          expect.anything(),
          expect.anything(),
          expect.objectContaining({ resumen: null, motivo: "encaje con backend" }),
        );
      });

      it("con avisoResumen registra un [WARNING] que empieza por el id, guarda la oferta y no falla la pasada", async () => {
        const aviso = "resumen ausente o invalido";
        const puntuarLote = loteSimulado(() => ({
          ...puntuada(70),
          resumen: null,
          avisoResumen: aviso,
        }));
        const conector = vi.fn<Conector>(async () => [ofertaPuntuable("9001")]);
        const { ejecutar, repo: repoMontado, log } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: conector },
          repo: repoConId101(),
          puntuacion: dependencias(puntuarLote),
        });

        const resumen = await ejecutar();

        expect(log.warn).toHaveBeenCalledWith(
          expect.stringMatching(/^\[WARNING\] Oferta 101 sin resumen valido/),
        );
        expect(repoMontado.guardarExtraccionYPuntuar).toHaveBeenCalledWith(
          101,
          expect.anything(),
          expect.anything(),
          expect.objectContaining({ resumen: null, motivo: "encaje con backend" }),
        );
        expect(resumen).toMatchObject({
          resultado: "ok",
          ofertasPuntuadas: 1,
          ofertasSinPuntuar: 0,
        });
        expect(resumen.errores).toEqual([]);
      });

      it("sin avisoResumen no registra el aviso de resumen", async () => {
        const puntuarLote = loteSimulado(() => ({ ...puntuada(70), resumen: "Resumen valido." }));
        const conector = vi.fn<Conector>(async () => [ofertaPuntuable("9001")]);
        const { ejecutar, log } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: conector },
          repo: repoConId101(),
          puntuacion: dependencias(puntuarLote),
        });

        await ejecutar();

        const avisos = vi.mocked(log.warn).mock.calls.filter(([mensaje]) =>
          mensaje.includes("sin resumen valido"),
        );
        expect(avisos).toEqual([]);
      });
    });

    describe("reintento de pendientes", () => {
      it("puntua las pendientes junto a las nuevas y pasa primero las nuevas al lote", async () => {
        const puntuarLote = loteSimulado(() => puntuada(70));
        const deps = dependencias(puntuarLote);
        const repo: Partial<RepositorioPasada> = {
          listarPendientesPuntuar: vi.fn(async () => [pendiente(500, "P1")]),
        };
        const { ejecutar, repo: repoMontado } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: vi.fn<Conector>(async () => [ofertaPuntuable("1")]) },
          repo,
          puntuacion: deps,
        });

        const resumen = await ejecutar();

        expect(puntuarLote).toHaveBeenCalledTimes(1);
        expect(puntuarLote).toHaveBeenCalledWith(
          [ofertaPuntuable("1"), ofertaPuntuable("P1")],
          PERFIL,
          deps.opciones,
        );
        const lote = puntuarLote.mock.calls[0]?.[0] ?? [];
        expect("sueldo" in (lote[1] ?? {})).toBe(false);
        expect(repoMontado.guardarExtraccionYPuntuar).toHaveBeenCalledWith(500, expect.anything(), expect.anything(), expect.anything());
        expect(resumen).toMatchObject({
          ofertasNuevas: 1,
          ofertasPendientes: 1,
          ofertasPuntuadas: 2,
          ofertasSinPuntuar: 0,
        });
      });

      it("una pendiente con el mismo id que una nueva se ignora y no se duplica", async () => {
        const puntuarLote = loteSimulado(() => puntuada(70));
        const deps = dependencias(puntuarLote);
        // La primera oferta nueva recibe id 1 del repositorio falso.
        const repo: Partial<RepositorioPasada> = {
          listarPendientesPuntuar: vi.fn(async () => [pendiente(1, "1")]),
        };
        const { ejecutar, repo: repoMontado } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: vi.fn<Conector>(async () => [ofertaPuntuable("1")]) },
          repo,
          puntuacion: deps,
        });

        const resumen = await ejecutar();

        expect(puntuarLote).toHaveBeenCalledTimes(1);
        expect(puntuarLote).toHaveBeenCalledWith([ofertaPuntuable("1")], PERFIL, deps.opciones);
        expect(repoMontado.guardarExtraccionYPuntuar).toHaveBeenCalledTimes(1);
        expect(resumen).toMatchObject({ ofertasPendientes: 0, ofertasPuntuadas: 1 });
      });

      it("una pendiente descartada por reglas no llega a puntuarLote y cuenta en ofertasDescartadas", async () => {
        const puntuarLote = loteSimulado(() => puntuada(70));
        const repo: Partial<RepositorioPasada> = {
          listarPendientesPuntuar: vi.fn(async () => [
            pendiente(500, "P1", { titulo: "Desarrollador frontend" }),
          ]),
        };
        const { ejecutar, repo: repoMontado } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: vi.fn<Conector>(async () => [ofertaPuntuable("1")]) },
          repo,
          puntuacion: dependencias(puntuarLote),
        });

        const resumen = await ejecutar();

        expect(puntuarLote).toHaveBeenCalledWith([ofertaPuntuable("1")], PERFIL, expect.anything());
        expect(repoMontado.guardarExtraccionYPuntuar).not.toHaveBeenCalledWith(500, expect.anything(), expect.anything(), expect.anything());
        expect(repoMontado.descartarPrevio).toHaveBeenCalledWith(500, expect.stringMatching(/\S/));
        expect(resumen).toMatchObject({
          ofertasPendientes: 1,
          ofertasDescartadas: 1,
          ofertasDescartadasPrevio: 1,
          ofertasPuntuadas: 1,
        });
      });

      it("sin ofertas nuevas puntua las pendientes en una sola llamada a puntuarLote", async () => {
        const puntuarLote = loteSimulado(() => puntuada(70));
        const deps = dependencias(puntuarLote);
        const repo: Partial<RepositorioPasada> = {
          listarPendientesPuntuar: vi.fn(async () => [pendiente(500, "P1"), pendiente(501, "P2")]),
        };
        const { ejecutar, repo: repoMontado } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: vi.fn<Conector>(async () => []) },
          repo,
          puntuacion: deps,
        });

        const resumen = await ejecutar();

        expect(puntuarLote).toHaveBeenCalledTimes(1);
        expect(puntuarLote).toHaveBeenCalledWith(
          [ofertaPuntuable("P1"), ofertaPuntuable("P2")],
          PERFIL,
          deps.opciones,
        );
        expect(repoMontado.guardarExtraccionYPuntuar).toHaveBeenCalledTimes(2);
        expect(resumen).toMatchObject({
          ofertasNuevas: 0,
          ofertasPendientes: 2,
          ofertasPuntuadas: 2,
        });
      });

      it("con el tope diario agotado, las nuevas quedan puntuadas y las pendientes sin puntuar", async () => {
        // Las dos primeras del lote (nuevas) se puntuan; desde la tercera el tope esta agotado.
        const puntuarLote = vi.fn(async (ofertas: OfertaNormalizada[]) =>
          ofertas.map((_oferta, indice) =>
            indice < 2 ? puntuada(70) : sinPuntuar("tope_diario", "Tope diario alcanzado"),
          ),
        );
        const repo: Partial<RepositorioPasada> = {
          listarPendientesPuntuar: vi.fn(async () => [pendiente(500, "P1"), pendiente(501, "P2")]),
        };
        const { ejecutar, repo: repoMontado } = montar({
          empresas: [empresa(1)],
          conectores: {
            greenhouse: vi.fn<Conector>(async () => [ofertaPuntuable("1"), ofertaPuntuable("2")]),
          },
          repo,
          puntuacion: dependencias(puntuarLote),
        });

        const resumen = await ejecutar();

        expect(repoMontado.guardarExtraccionYPuntuar).toHaveBeenCalledTimes(2);
        expect(repoMontado.guardarExtraccionYPuntuar).toHaveBeenCalledWith(1, expect.anything(), expect.anything(), expect.anything());
        expect(repoMontado.guardarExtraccionYPuntuar).toHaveBeenCalledWith(2, expect.anything(), expect.anything(), expect.anything());
        expect(repoMontado.guardarExtraccionYPuntuar).not.toHaveBeenCalledWith(500, expect.anything(), expect.anything(), expect.anything());
        expect(repoMontado.guardarExtraccionYPuntuar).not.toHaveBeenCalledWith(501, expect.anything(), expect.anything(), expect.anything());
        expect(resumen).toMatchObject({
          ofertasNuevas: 2,
          ofertasPendientes: 2,
          ofertasPuntuadas: 2,
          ofertasSinPuntuar: 2,
        });
        expect(resumen.resultado).toBe("ok");
      });

      it("pide las pendientes desde 7 dias antes del inicio por defecto", async () => {
        const listar = vi.fn(async () => []);
        const { ejecutar } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: vi.fn<Conector>(async () => []) },
          repo: { listarPendientesPuntuar: listar },
          puntuacion: dependencias(loteSimulado(() => puntuada(70))),
        });

        await ejecutar();

        expect(listar).toHaveBeenCalledTimes(1);
        expect(listar).toHaveBeenCalledWith(new Date(INICIO.getTime() - 7 * DIA_MS));
      });

      it("respeta diasPendientes cuando se indica", async () => {
        const listar = vi.fn(async () => []);
        const { ejecutar } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: vi.fn<Conector>(async () => []) },
          repo: { listarPendientesPuntuar: listar },
          diasPendientes: 3,
          puntuacion: dependencias(loteSimulado(() => puntuada(70))),
        });

        await ejecutar();

        expect(listar).toHaveBeenCalledWith(new Date(INICIO.getTime() - 3 * DIA_MS));
      });

      it("si listarPendientesPuntuar lanza, se puntuan las nuevas y se registra el error sin cambiar el resultado", async () => {
        const puntuarLote = loteSimulado(() => puntuada(70));
        const deps = dependencias(puntuarLote);
        const repo: Partial<RepositorioPasada> = {
          listarPendientesPuntuar: vi.fn(async () => {
            throw new Error("BD caida");
          }),
        };
        const { ejecutar, repo: repoMontado } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: vi.fn<Conector>(async () => [ofertaPuntuable("1")]) },
          repo,
          puntuacion: deps,
        });

        const resumen = await ejecutar();

        expect(puntuarLote).toHaveBeenCalledWith([ofertaPuntuable("1")], PERFIL, deps.opciones);
        expect(resumen.ofertasPuntuadas).toBe(1);
        expect(resumen.resultado).toBe("ok");
        expect(resumen.errores).toEqual([
          expect.objectContaining({
            empresaId: 0,
            mensaje: expect.stringMatching(/^Pendientes sin consultar:/),
          }),
        ]);
        expect(repoMontado.finalizarEjecucion).toHaveBeenCalledTimes(1);
      });

      it("sin dependencias de puntuacion no llama a listarPendientesPuntuar", async () => {
        const listar = vi.fn(async () => [pendiente(500, "P1")]);
        const { ejecutar } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: vi.fn<Conector>(async () => [ofertaPuntuable("1")]) },
          repo: { listarPendientesPuntuar: listar },
        });

        await ejecutar();

        expect(listar).not.toHaveBeenCalled();
      });

      it("la pendiente puntuada se guarda con su id y una segunda pasada que ya no la devuelve no vuelve a puntuar", async () => {
        const puntuarLote = loteSimulado(() => puntuada(70));
        const listar = vi
          .fn<RepositorioPasada["listarPendientesPuntuar"]>()
          .mockResolvedValueOnce([pendiente(500, "P1")])
          .mockResolvedValue([]);
        const { ejecutar, repo: repoMontado } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: vi.fn<Conector>(async () => []) },
          repo: { listarPendientesPuntuar: listar },
          puntuacion: dependencias(puntuarLote),
        });

        await ejecutar();

        expect(repoMontado.guardarExtraccionYPuntuar).toHaveBeenCalledWith(500, expect.anything(), expect.anything(), {
          puntuacion: 70,
          motivo: "encaje con backend",
          modelo: "sonnet",
          desglose: desgloseDe(70),
          resumen: null,
        });

        const segunda = await ejecutar();

        expect(puntuarLote).toHaveBeenCalledTimes(1);
        expect(repoMontado.guardarExtraccionYPuntuar).toHaveBeenCalledTimes(1);
        expect(segunda).toMatchObject({ ofertasPendientes: 0, ofertasPuntuadas: 0 });
      });
    });

    describe("extraccion y filtro previo", () => {
      type Puntuada = Extract<ResultadoPuntuacion, { estado: "puntuada" }>;

      function repoConId101(overrides: Partial<RepositorioPasada> = {}): Partial<RepositorioPasada> {
        return { guardarOferta: vi.fn(async () => ({ id: 101, creada: true })), ...overrides };
      }

      // Datos extraidos de una oferta remota de Espana con sueldo y requisitos.
      function datosRemotoEspana() {
        return datosDe({
          zona_ubicacion: "remoto_espana",
          ubicacion_normalizada: "Remoto (Espana)",
          modalidad: "remoto",
          sueldo_min: 40000,
          sueldo_max: 50000,
          sueldo_moneda: "EUR",
          sueldo_periodo: "ano",
          experiencia_anos_min: 3,
          experiencia_anos_max: 5,
          idiomas_exigidos: [{ idioma: "en", nivel: "avanzado", obligatorio: true }],
          contrato: "indefinido",
          requisitos_obligatorios: ["Node.js"],
          requisitos_deseables: ["Kubernetes"],
          evidencias: {
            ubicacion: "Remoto",
            modalidad: null,
            sueldo: null,
            experiencia: null,
            nivel_puesto: null,
            idiomas: null,
            contrato: null,
            requisitos: "Node.js",
          },
        });
      }

      // Resultado puntuado con el filtro duro indicado (pasar o descartar).
      function puntuadaCon(decision: "pasar" | "descartar", overrides: Partial<Puntuada> = {}): Puntuada {
        return {
          ...(puntuada(70) as Puntuada),
          datosExtraidos: datosRemotoEspana(),
          filtroDuro: {
            decision,
            motivos:
              decision === "pasar" ? [] : ["ubicacion: presencial o hibrido fuera de Europa"],
          },
          ...overrides,
        };
      }

      it("una oferta que ya estaba guardada no se puntua ni se extrae", async () => {
        const puntuarLote = loteSimulado(() => puntuada(70));
        const { ejecutar, repo } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: vi.fn<Conector>(async () => [ofertaPuntuable("1")]) },
          repo: { guardarOferta: vi.fn(async () => ({ id: 101, creada: false })) },
          puntuacion: dependencias(puntuarLote),
        });

        const resumen = await ejecutar();

        expect(puntuarLote).not.toHaveBeenCalled();
        expect(repo.guardarExtraccionYPuntuar).not.toHaveBeenCalled();
        expect(repo.guardarExtraccionYPuntuar).not.toHaveBeenCalled();
        expect(resumen).toMatchObject({ ofertasNuevas: 0, ofertasExtraidas: 0 });
      });

      it.each<[string, Partial<OfertaNormalizada>]>([
        ["titulo con un descarte del perfil", { titulo: "Desarrollador frontend" }],
        ["ubicacion presencial fuera de Europa", { ubicacion: "Austin, Texas" }],
        ["ubicacion de Nueva York", { ubicacion: "New York, NY" }],
        ["remoto limitado a Estados Unidos", { ubicacion: "Remoto, Estados Unidos" }],
      ])("descarta antes de Claude si hay %s", async (_etiqueta, overrides) => {
        const puntuarLote = loteSimulado(() => puntuada(70));
        const { ejecutar, repo } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: vi.fn<Conector>(async () => [ofertaPuntuable("1", overrides)]) },
          repo: repoConId101(),
          puntuacion: dependencias(puntuarLote),
        });

        const resumen = await ejecutar();

        expect(repo.descartarPrevio).toHaveBeenCalledWith(101, expect.stringMatching(/\S/));
        expect(puntuarLote).not.toHaveBeenCalled();
        expect(repo.guardarExtraccionYPuntuar).not.toHaveBeenCalled();
        expect(resumen).toMatchObject({
          ofertasDescartadas: 1,
          ofertasDescartadasPrevio: 1,
          ofertasExtraidas: 0,
        });
      });

      it.each<[string, Partial<OfertaNormalizada>]>([
        ["ubicacion Getafe con sueldo bajo", { ubicacion: "Getafe", sueldo: "18000-22000 EUR/ano" }],
        ["ubicacion vacia con sueldo bajo", { ubicacion: "", sueldo: "18000-22000 EUR/ano" }],
        ["ubicacion Getafe y experiencia alta", { ubicacion: "Getafe", texto: "Minimo 10 anos de experiencia en backend" }],
      ])("no descarta por sueldo ni experiencia antes de Claude: %s", async (_etiqueta, overrides) => {
        const puntuarLote = loteSimulado(() => puntuada(70));
        const oferta = ofertaPuntuable("1", overrides);
        const { ejecutar, repo } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: vi.fn<Conector>(async () => [oferta]) },
          repo: repoConId101(),
          puntuacion: dependencias(puntuarLote),
        });

        await ejecutar();

        expect(repo.descartarPrevio).not.toHaveBeenCalled();
        expect(puntuarLote).toHaveBeenCalledWith([oferta], PERFIL, expect.anything());
      });

      it("resultado puntuado con filtro pasar: guarda extraccion y puntuacion en una sola llamada, con datos y metadatos", async () => {
        const puntuarLote = loteSimulado(() => puntuadaCon("pasar"));
        const { ejecutar, repo } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: vi.fn<Conector>(async () => [ofertaPuntuable("9001")]) },
          repo: repoConId101(),
          puntuacion: dependencias(puntuarLote),
        });

        const resumen = await ejecutar();

        expect(repo.guardarExtraccionYPuntuar).toHaveBeenCalledTimes(1);
        expect(repo.guardarExtraccionYPuntuar).toHaveBeenCalledWith(
          101,
          {
            zonaUbicacion: "remoto_espana",
            ubicacionNormalizada: "Remoto (Espana)",
            modalidad: "remoto",
            sueldoMin: 40000,
            sueldoMax: 50000,
            sueldoMoneda: "EUR",
            sueldoPeriodo: "ano",
            experienciaAnosMin: 3,
            experienciaAnosMax: 5,
            nivelPuesto: "desconocido",
            idiomasExigidos: [{ idioma: "en", nivel: "avanzado", obligatorio: true }],
            contrato: "indefinido",
            requisitosObligatorios: ["Node.js"],
            requisitosDeseables: ["Kubernetes"],
            evidenciasExtraccion: datosRemotoEspana().evidencias,
          },
          { modelo: "sonnet", version: VERSION_EXTRACCION, extraidaEn: INICIO },
          expect.objectContaining({ puntuacion: 70, motivo: "encaje con backend", modelo: "sonnet" }),
        );
        expect(repo.guardarExtraccionYDescartar).not.toHaveBeenCalled();
        expect(repo.guardarPuntuacion).not.toHaveBeenCalled();
        expect(repo.guardarExtraccion).not.toHaveBeenCalled();
        expect(resumen).toMatchObject({ ofertasExtraidas: 1, ofertasPuntuadas: 1 });
      });

      it("filtro duro post-extraccion en descartar: guarda la extraccion, no la puntuacion y descarta", async () => {
        const puntuarLote = loteSimulado(() => puntuadaCon("descartar"));
        const { ejecutar, repo } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: vi.fn<Conector>(async () => [ofertaPuntuable("9001")]) },
          repo: repoConId101(),
          puntuacion: dependencias(puntuarLote),
        });

        const resumen = await ejecutar();

        expect(repo.guardarExtraccionYDescartar).toHaveBeenCalledTimes(1);
        expect(repo.guardarExtraccionYDescartar).toHaveBeenCalledWith(
          101,
          expect.objectContaining({ zonaUbicacion: "remoto_espana" }),
          expect.objectContaining({ version: VERSION_EXTRACCION }),
          "ubicacion: presencial o hibrido fuera de Europa",
        );
        expect(repo.guardarExtraccionYPuntuar).not.toHaveBeenCalled();
        expect(repo.guardarPuntuacion).not.toHaveBeenCalled();
        expect(repo.descartarPostExtraccion).not.toHaveBeenCalled();
        expect(resumen).toMatchObject({
          ofertasExtraidas: 1,
          ofertasDescartadas: 1,
          ofertasDescartadasPrevio: 0,
          ofertasPuntuadas: 0,
        });
      });

      it("el motivo del descarte tras extraccion une los motivos del filtro duro con '; ' y se trunca a 300 caracteres", async () => {
        const motivoLargo = "a".repeat(200);
        const otroMotivo = "b".repeat(200);
        const puntuarLote = loteSimulado(() =>
          puntuadaCon("descartar", {
            filtroDuro: { decision: "descartar", motivos: [motivoLargo, otroMotivo] },
          }),
        );
        const { ejecutar, repo } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: vi.fn<Conector>(async () => [ofertaPuntuable("9001")]) },
          repo: repoConId101(),
          puntuacion: dependencias(puntuarLote),
        });

        await ejecutar();

        const motivoGuardado = vi.mocked(repo.guardarExtraccionYDescartar!).mock.calls[0]?.[3];
        expect(motivoGuardado).toBe(`${motivoLargo}; ${otroMotivo}`.slice(0, 300));
        expect(motivoGuardado).toHaveLength(300);
      });

      it("con avisosEvidencia registra un [WARNING] con el id y el aviso, y guarda la oferta igual", async () => {
        const aviso = "evidencia de sueldo no aparece en la oferta";
        const puntuarLote = loteSimulado(() => puntuadaCon("pasar", { avisosEvidencia: [aviso] }));
        const { ejecutar, repo, log } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: vi.fn<Conector>(async () => [ofertaPuntuable("9001")]) },
          repo: repoConId101(),
          puntuacion: dependencias(puntuarLote),
        });

        const resumen = await ejecutar();

        expect(log.warn).toHaveBeenCalledWith(
          expect.stringMatching(/^\[WARNING\] Oferta 101 .*evidencia de sueldo/),
        );
        expect(repo.guardarExtraccionYPuntuar).toHaveBeenCalledWith(101, expect.anything(), expect.anything(), expect.anything());
        expect(resumen).toMatchObject({ ofertasPuntuadas: 1 });
      });

      it("si guardarExtraccionYPuntuar lanza, cuenta como sin puntuar, registra el error y suma un intento", async () => {
        const puntuarLote = loteSimulado(() => puntuadaCon("pasar"));
        const { ejecutar, repo } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: vi.fn<Conector>(async () => [ofertaPuntuable("9001")]) },
          repo: repoConId101({
            guardarExtraccionYPuntuar: vi.fn(async () => {
              throw new Error("BD caida extraccion");
            }),
          }),
          puntuacion: dependencias(puntuarLote),
        });

        const resumen = await ejecutar();

        expect(repo.guardarExtraccionYPuntuar).toHaveBeenCalledTimes(1);
        expect(repo.registrarFalloExtraccion).toHaveBeenCalledWith(101);
        expect(resumen).toMatchObject({ ofertasSinPuntuar: 1, ofertasPuntuadas: 0 });
        expect(resumen.errores).toEqual([
          expect.objectContaining({
            empresaId: 1,
            mensaje: expect.stringContaining("no se pudo guardar la extraccion"),
          }),
        ]);
      });

      it("si guardarExtraccionYPuntuar lanza un error con texto de la oferta, ni los errores ni los logs lo contienen", async () => {
        const puntuarLote = loteSimulado(() => puntuadaCon("pasar"));
        const { ejecutar, log } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: vi.fn<Conector>(async () => [ofertaPuntuable("9001")]) },
          repo: repoConId101({
            guardarExtraccionYPuntuar: vi.fn(async () => {
              throw new Error("Failed query: UPDATE ofertas SET x = $1 params: SECRETO-OFERTA");
            }),
          }),
          puntuacion: dependencias(puntuarLote),
        });

        const resumen = await ejecutar();

        expect(resumen.errores.length).toBeGreaterThan(0);
        for (const error of resumen.errores) {
          expect(error.mensaje).not.toContain("SECRETO-OFERTA");
        }
        for (const llamada of [...log.error.mock.calls, ...log.warn.mock.calls]) {
          expect(String(llamada[0])).not.toContain("SECRETO-OFERTA");
        }
      });

      it("si guardarExtraccionYPuntuar lanza un error de puntuacion con texto de la oferta, ni los errores ni los logs lo contienen", async () => {
        const puntuarLote = loteSimulado(() => puntuadaCon("pasar"));
        const { ejecutar, log } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: vi.fn<Conector>(async () => [ofertaPuntuable("9001")]) },
          repo: repoConId101({
            guardarExtraccionYPuntuar: vi.fn(async () => {
              throw new Error("Failed query: INSERT INTO puntuaciones params: SECRETO-OFERTA");
            }),
          }),
          puntuacion: dependencias(puntuarLote),
        });

        const resumen = await ejecutar();

        expect(resumen.errores.length).toBeGreaterThan(0);
        for (const error of resumen.errores) {
          expect(error.mensaje).not.toContain("SECRETO-OFERTA");
        }
        for (const llamada of [...log.error.mock.calls, ...log.warn.mock.calls]) {
          expect(String(llamada[0])).not.toContain("SECRETO-OFERTA");
        }
      });

      it("el codigo de pg del error se conserva en el mensaje saneado", async () => {
        const puntuarLote = loteSimulado(() => puntuadaCon("pasar"));
        const { ejecutar } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: vi.fn<Conector>(async () => [ofertaPuntuable("9001")]) },
          repo: repoConId101({
            guardarExtraccionYPuntuar: vi.fn(async () => {
              throw Object.assign(new Error("Failed query: params: SECRETO-OFERTA"), {
                cause: { code: "23505" },
              });
            }),
          }),
          puntuacion: dependencias(puntuarLote),
        });

        const resumen = await ejecutar();

        expect(resumen.errores[0]?.mensaje).toContain("23505");
        expect(resumen.errores[0]?.mensaje).not.toContain("SECRETO-OFERTA");
      });

      it("si guardarExtraccionYPuntuar lanza al guardar la puntuacion, suma un intento y registra el error", async () => {
        const puntuarLote = loteSimulado(() => puntuadaCon("pasar"));
        const { ejecutar, repo } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: vi.fn<Conector>(async () => [ofertaPuntuable("9001")]) },
          repo: repoConId101({
            guardarExtraccionYPuntuar: vi.fn(async () => {
              throw new Error("BD caida puntuacion");
            }),
          }),
          puntuacion: dependencias(puntuarLote),
        });

        const resumen = await ejecutar();

        expect(repo.guardarExtraccionYPuntuar).toHaveBeenCalledTimes(1);
        expect(repo.registrarFalloExtraccion).toHaveBeenCalledWith(101);
        expect(resumen).toMatchObject({
          ofertasSinPuntuar: 1,
          ofertasPuntuadas: 0,
          ofertasExtraidas: 0,
        });
        expect(resumen.errores).toEqual([
          expect.objectContaining({ mensaje: expect.stringContaining("no se pudo guardar") }),
        ]);
      });

      it("si guardarExtraccionYDescartar lanza, registra fallo de extraccion y no cuenta la oferta como descartada ni extraida", async () => {
        const puntuarLote = loteSimulado(() => puntuadaCon("descartar"));
        const { ejecutar, repo } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: vi.fn<Conector>(async () => [ofertaPuntuable("9001")]) },
          repo: repoConId101({
            guardarExtraccionYDescartar: vi.fn(async () => {
              throw new Error("BD caida descarte");
            }),
          }),
          puntuacion: dependencias(puntuarLote),
        });

        const resumen = await ejecutar();

        expect(repo.guardarExtraccionYDescartar).toHaveBeenCalledTimes(1);
        expect(repo.registrarFalloExtraccion).toHaveBeenCalledWith(101);
        expect(resumen).toMatchObject({
          ofertasDescartadas: 0,
          ofertasExtraidas: 0,
          ofertasPuntuadas: 0,
        });
        expect(resumen.errores).toEqual([
          expect.objectContaining({ empresaId: 1, mensaje: expect.stringContaining("no se pudo guardar") }),
        ]);
      });

      it("un sin_puntuar tope_diario no registra fallo, no escribe extraccion y suma topeAlcanzado", async () => {
        const puntuarLote = loteSimulado(() => sinPuntuar("tope_diario", "Tope diario alcanzado"));
        const { ejecutar, repo } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: vi.fn<Conector>(async () => [ofertaPuntuable("9001")]) },
          repo: repoConId101(),
          puntuacion: dependencias(puntuarLote),
        });

        const resumen = await ejecutar();

        expect(repo.registrarFalloExtraccion).not.toHaveBeenCalled();
        expect(repo.guardarExtraccionYPuntuar).not.toHaveBeenCalled();
        expect(resumen.claude).toEqual({ topeAlcanzado: 1, fallos: 0 });
      });

      it.each(["timeout", "fallo_ejecucion", "error_api", "salida_invalida"] as const)(
        "un sin_puntuar %s registra fallo de extraccion una vez por oferta y suma claude.fallos",
        async (razon) => {
          const puntuarLote = loteSimulado(() => sinPuntuar(razon, "detalle"));
          const { ejecutar, repo } = montar({
            empresas: [empresa(1)],
            conectores: {
              greenhouse: vi.fn<Conector>(async () => [ofertaPuntuable("1"), ofertaPuntuable("2")]),
            },
            puntuacion: dependencias(puntuarLote),
          });

          const resumen = await ejecutar();

          expect(repo.registrarFalloExtraccion).toHaveBeenCalledTimes(2);
          expect(repo.registrarFalloExtraccion).toHaveBeenNthCalledWith(1, 1);
          expect(repo.registrarFalloExtraccion).toHaveBeenNthCalledWith(2, 2);
          expect(repo.guardarExtraccionYPuntuar).not.toHaveBeenCalled();
          expect(resumen.claude.fallos).toBe(2);
        },
      );

      it("con intentos 3 y estado fallida suma ofertasFallidas y avisa con [WARNING] que menciona fallida", async () => {
        const puntuarLote = loteSimulado(() => sinPuntuar("error_api", "HTTP 500"));
        const { ejecutar, log } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: vi.fn<Conector>(async () => [ofertaPuntuable("9001")]) },
          repo: repoConId101({
            registrarFalloExtraccion: vi.fn(async () => ({ intentos: 3, estado: "fallida" as const })),
          }),
          puntuacion: dependencias(puntuarLote),
        });

        const resumen = await ejecutar();

        expect(resumen.ofertasFallidas).toBe(1);
        expect(log.warn).toHaveBeenCalledWith(expect.stringMatching(/^\[WARNING\] Oferta 101 .*fallida/));
      });

      it("con estado pendiente tras el fallo no suma ofertasFallidas ni avisa de fallida", async () => {
        const puntuarLote = loteSimulado(() => sinPuntuar("error_api", "HTTP 500"));
        const { ejecutar, log } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: vi.fn<Conector>(async () => [ofertaPuntuable("9001")]) },
          repo: repoConId101(),
          puntuacion: dependencias(puntuarLote),
        });

        const resumen = await ejecutar();

        expect(resumen.ofertasFallidas).toBe(0);
        expect(log.warn).not.toHaveBeenCalledWith(expect.stringContaining("fallida"));
      });

      it("una pendiente de una pasada anterior va detras de las nuevas y recibe la extraccion guardada", async () => {
        const puntuarLote = loteSimulado(() => puntuadaCon("pasar"));
        const deps = dependencias(puntuarLote);
        const repo: Partial<RepositorioPasada> = {
          listarPendientesPuntuar: vi.fn(async () => [pendiente(500, "P1")]),
        };
        const { ejecutar, repo: repoMontado } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: vi.fn<Conector>(async () => [ofertaPuntuable("1")]) },
          repo,
          puntuacion: deps,
        });

        await ejecutar();

        expect(puntuarLote).toHaveBeenCalledWith(
          [ofertaPuntuable("1"), ofertaPuntuable("P1")],
          PERFIL,
          deps.opciones,
        );
        expect(repoMontado.guardarExtraccionYPuntuar).toHaveBeenCalledWith(
          500,
          expect.objectContaining({ zonaUbicacion: "remoto_espana" }),
          expect.objectContaining({ version: VERSION_EXTRACCION }),
          expect.objectContaining({ puntuacion: 70 }),
        );
      });

      it("sin dependencias de puntuacion no extrae ni descarta en el prefiltro y las nuevas cuentan como sin puntuar", async () => {
        const { ejecutar, repo } = montar({
          empresas: [empresa(1)],
          conectores: {
            greenhouse: vi.fn<Conector>(async () => [
              ofertaPuntuable("1", { titulo: "Desarrollador frontend" }),
              ofertaPuntuable("2"),
            ]),
          },
        });

        const resumen = await ejecutar();

        expect(repo.guardarExtraccionYPuntuar).not.toHaveBeenCalled();
        expect(repo.descartarPrevio).not.toHaveBeenCalled();
        expect(resumen).toMatchObject({
          ofertasSinPuntuar: 2,
          ofertasExtraidas: 0,
          ofertasDescartadasPrevio: 0,
          ofertasFallidas: 0,
        });
      });
    });

    describe("cribado previo por lotes", () => {
      type Cribar = NonNullable<DependenciasPuntuacion["cribar"]>;

      // Cribado simulado: marca no relevantes los ids indicados y deja el resto decidido como relevante.
      function cribadoSimulado(noRelevantes: number[]) {
        return vi.fn<Cribar>(async (entradas) => ({
          decisiones: new Map(entradas.map((e) => [e.id, !noRelevantes.includes(e.id)])),
          llamadas: 1,
          fallos: 0,
        }));
      }

      function conCribado(puntuarLote: DependenciasPuntuacion["puntuarLote"], cribar: Cribar) {
        return { ...dependencias(puntuarLote), cribar };
      }

      const cinco = () => [1, 2, 3, 4, 5].map((n) => ofertaPuntuable(String(n)));

      it("descarta las no relevantes con el motivo y solo extrae el resto", async () => {
        const puntuarLote = loteSimulado(() => puntuada(70));
        const cribar = cribadoSimulado([2, 4]);
        const { ejecutar, repo } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: vi.fn<Conector>(async () => cinco()) },
          puntuacion: conCribado(puntuarLote, cribar),
        });

        const resumen = await ejecutar();

        expect(repo.descartarPrevio).toHaveBeenCalledTimes(2);
        expect(repo.descartarPrevio).toHaveBeenCalledWith(2, "Cribado previo: puesto no relacionado");
        expect(repo.descartarPrevio).toHaveBeenCalledWith(4, "Cribado previo: puesto no relacionado");
        expect(puntuarLote.mock.calls[0]?.[0]).toHaveLength(3);
        expect(resumen).toMatchObject({ ofertasDescartadas: 2, ofertasDescartadasPrevio: 2, ofertasPuntuadas: 3 });
      });

      it("el cribado recibe id, titulo, empresa y ubicacion, sin el texto de la oferta", async () => {
        const cribar = cribadoSimulado([]);
        const { ejecutar } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: vi.fn<Conector>(async () => [ofertaPuntuable("1")]) },
          puntuacion: conCribado(loteSimulado(() => puntuada(70)), cribar),
        });

        await ejecutar();

        expect(cribar).toHaveBeenCalledTimes(1);
        expect(cribar.mock.calls[0]?.[0]).toEqual([
          { id: 1, titulo: "Ingeniero/a de backend", empresa: "Empresa 1", ubicacion: "Remoto" },
        ]);
      });

      it("solo cribar las que pasan el filtro previo por palabras", async () => {
        const cribar = cribadoSimulado([]);
        const { ejecutar } = montar({
          empresas: [empresa(1)],
          conectores: {
            greenhouse: vi.fn<Conector>(async () => [
              ofertaPuntuable("1", { titulo: "Desarrollador frontend" }),
              ofertaPuntuable("2"),
            ]),
          },
          puntuacion: conCribado(loteSimulado(() => puntuada(70)), cribar),
        });

        await ejecutar();

        expect(cribar.mock.calls[0]?.[0].map((e) => e.id)).toEqual([2]);
      });

      it("sin decision para una oferta, la oferta sigue a la extraccion", async () => {
        const puntuarLote = loteSimulado(() => puntuada(70));
        const cribar = vi.fn<Cribar>(async () => ({ decisiones: new Map([[1, false]]), llamadas: 1, fallos: 0 }));
        const { ejecutar, repo } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: vi.fn<Conector>(async () => [ofertaPuntuable("1"), ofertaPuntuable("2")]) },
          puntuacion: conCribado(puntuarLote, cribar),
        });

        await ejecutar();

        expect(repo.descartarPrevio).toHaveBeenCalledTimes(1);
        expect(puntuarLote.mock.calls[0]?.[0]).toHaveLength(1);
      });

      it("fallo del cribado (lanza): todas siguen a la extraccion y no se descarta nada", async () => {
        const puntuarLote = loteSimulado(() => puntuada(70));
        const cribar = vi.fn<Cribar>(async () => {
          throw new Error("cribado roto");
        });
        const { ejecutar, repo, log } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: vi.fn<Conector>(async () => cinco()) },
          puntuacion: conCribado(puntuarLote, cribar),
        });

        const resumen = await ejecutar();

        expect(repo.descartarPrevio).not.toHaveBeenCalled();
        expect(puntuarLote.mock.calls[0]?.[0]).toHaveLength(5);
        expect(resumen.ofertasPuntuadas).toBe(5);
        expect(log.warn).toHaveBeenCalledWith(expect.stringContaining("Cribado previo sin ejecutar"));
      });

      it("fallo de la llamada (sin decisiones): todas siguen a la extraccion", async () => {
        const puntuarLote = loteSimulado(() => puntuada(70));
        const cribar = vi.fn<Cribar>(async () => ({ decisiones: new Map(), llamadas: 1, fallos: 1 }));
        const { ejecutar, repo } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: vi.fn<Conector>(async () => cinco()) },
          puntuacion: conCribado(puntuarLote, cribar),
        });

        await ejecutar();

        expect(repo.descartarPrevio).not.toHaveBeenCalled();
        expect(puntuarLote.mock.calls[0]?.[0]).toHaveLength(5);
      });

      it("si falla el descarte de una oferta, esa oferta sigue a la extraccion", async () => {
        const puntuarLote = loteSimulado(() => puntuada(70));
        const { ejecutar } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: vi.fn<Conector>(async () => cinco()) },
          repo: {
            descartarPrevio: vi.fn(async () => {
              throw new Error("bd caida");
            }),
          },
          puntuacion: conCribado(puntuarLote, cribadoSimulado([1, 2])),
        });

        await ejecutar();

        expect(puntuarLote.mock.calls[0]?.[0]).toHaveLength(5);
      });

      it("sin cribar configurado no se descarta nada por cribado", async () => {
        const puntuarLote = loteSimulado(() => puntuada(70));
        const { ejecutar, repo } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: vi.fn<Conector>(async () => cinco()) },
          puntuacion: dependencias(puntuarLote),
        });

        await ejecutar();

        expect(repo.descartarPrevio).not.toHaveBeenCalled();
      });

      it("compara las extracciones de una pasada de ejemplo antes y despues del cribado", async () => {
        const titulos = ["Cajero", "Teller", "Ingeniero/a de backend", "Cajero", "Ingeniero/a de plataforma", "Teller"];
        const ofertas = () => titulos.map((titulo, i) => ofertaPuntuable(String(i + 1), { titulo }));
        // Mismo criterio que el modelo del cribado: lo que no es de informatica no es relevante.
        const cribar = vi.fn<Cribar>(async (entradas) => ({
          decisiones: new Map(entradas.map((e) => [e.id, !/Cajero|Teller/.test(e.titulo)])),
          llamadas: 1,
          fallos: 0,
        }));

        const antes = loteSimulado(() => puntuada(70));
        await montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: vi.fn<Conector>(async () => ofertas()) },
          puntuacion: dependencias(antes),
        }).ejecutar();

        const despues = loteSimulado(() => puntuada(70));
        await montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: vi.fn<Conector>(async () => ofertas()) },
          puntuacion: conCribado(despues, cribar),
        }).ejecutar();

        // Cada oferta del lote de extraccion es una llamada completa a claude -p.
        const extraccionesAntes = antes.mock.calls[0]?.[0].length ?? 0;
        const extraccionesDespues = despues.mock.calls[0]?.[0].length ?? 0;
        expect(extraccionesAntes).toBe(6);
        expect(extraccionesDespues).toBe(2);
        expect(cribar).toHaveBeenCalledTimes(1);
      });
    });

    describe("apagado ordenado y cribado con marcas", () => {
      type Cribar = NonNullable<DependenciasPuntuacion["cribar"]>;

      const tres = () => ["1", "2", "3"].map((n) => ofertaPuntuable(n));
      const cuatro = () => ["1", "2", "3", "4"].map((n) => ofertaPuntuable(n));
      const finalizacionInterrumpida = [{ empresaId: 0, mensaje: ERROR_EJECUCION_INTERRUMPIDA }];

      // Repositorio con estado entre pasadas: simula lo que guarda la base de datos.
      function repositorioPersistente(empresas: EmpresaAprobada[]) {
        const filas: {
          pendiente: PendientePuntuar;
          idExterno: string;
          cribada: boolean;
          descartada: boolean;
          extraida: boolean;
        }[] = [];
        const buscar = (id: number) => filas.find((fila) => fila.pendiente.id === id);
        const repo = repositorioFalso(empresas, {
          guardarOferta: vi.fn(async (empresaId: number, oferta: OfertaAGuardar) => {
            const existente = filas.find((fila) => fila.idExterno === oferta.idExterno);
            if (existente) {
              return { id: existente.pendiente.id, creada: false };
            }
            const id = filas.length + 1;
            filas.push({
              idExterno: oferta.idExterno,
              cribada: false,
              descartada: false,
              extraida: false,
              pendiente: {
                id,
                empresaId,
                ats: oferta.ats,
                atsSlug: oferta.atsSlug,
                idExterno: oferta.idExterno,
                titulo: oferta.titulo,
                texto: oferta.texto,
                ubicacion: oferta.ubicacion,
                sueldo: oferta.sueldo ?? null,
                url: oferta.url,
              },
            });
            return { id, creada: true };
          }),
          listarPendientesPuntuar: vi.fn(async () =>
            filas
              .filter((fila) => !fila.descartada && !fila.extraida)
              .map((fila) => ({ ...fila.pendiente, cribada: fila.cribada })),
          ),
          marcarCribadas: vi.fn(async (ids: number[]) => {
            for (const id of ids) {
              const fila = buscar(id);
              if (fila) fila.cribada = true;
            }
          }),
          descartarPrevio: vi.fn(async (id: number) => {
            const fila = buscar(id);
            if (fila) fila.descartada = true;
          }),
          guardarExtraccionYPuntuar: vi.fn(async (id: number) => {
            const fila = buscar(id);
            if (fila) fila.extraida = true;
            return { creada: true };
          }),
        });
        return { repo, filas };
      }

      it("con la senal ya abortada no consulta empresas ni lanza cribado ni extraccion", async () => {
        const apagado = new AbortController();
        apagado.abort();
        const conector = vi.fn<Conector>(async () => tres());
        const lote = loteSimulado(() => puntuada(70));
        const cribar = vi.fn<Cribar>(async () => ({ decisiones: new Map(), llamadas: 0, fallos: 0 }));
        const { ejecutar, repo } = montar({
          empresas: [empresa(1), empresa(2)],
          conectores: { greenhouse: conector },
          puntuacion: { ...dependencias(lote), cribar },
          senal: apagado.signal,
        });

        await ejecutar();

        expect(conector).not.toHaveBeenCalled();
        expect(cribar).not.toHaveBeenCalled();
        expect(lote).not.toHaveBeenCalled();
        expect(repo.marcarDesaparecidas).not.toHaveBeenCalled();
        expect(repo.registrarFalloExtraccion).not.toHaveBeenCalled();
        expect(repo.finalizarEjecucion).toHaveBeenCalledWith(
          ID_EJECUCION,
          expect.any(Date),
          "error",
          expect.arrayContaining(finalizacionInterrumpida),
        );
      });

      it("un conector que nunca responde no bloquea la pasada al abortar y no consulta la empresa siguiente", async () => {
        const apagado = new AbortController();
        const colgado = vi.fn<Conector>(() => new Promise<OfertaNormalizada[]>(() => undefined));
        const siguiente = vi.fn<Conector>(async () => []);
        const { ejecutar, repo } = montar({
          empresas: [empresa(1), empresa(2, { ats: "lever", atsSlug: "empresa-2" })],
          conectores: { greenhouse: colgado, lever: siguiente },
          senal: apagado.signal,
        });
        setTimeout(() => apagado.abort(), 20);

        await ejecutar();

        expect(siguiente).not.toHaveBeenCalled();
        expect(repo.marcarDesaparecidas).not.toHaveBeenCalled();
        expect(repo.finalizarEjecucion).toHaveBeenCalledWith(
          ID_EJECUCION,
          expect.any(Date),
          "error",
          expect.arrayContaining(finalizacionInterrumpida),
        );
      }, 2000);

      it("una espera colgada entre empresas no bloquea la pasada al abortar", async () => {
        const apagado = new AbortController();
        const siguiente = vi.fn<Conector>(async () => []);
        const { deps, ejecutar, repo } = montar({
          empresas: [empresa(1), empresa(2, { ats: "lever", atsSlug: "empresa-2" })],
          conectores: { greenhouse: vi.fn<Conector>(async () => []), lever: siguiente },
          senal: apagado.signal,
        });
        deps.sleep = () => new Promise<void>(() => undefined);
        setTimeout(() => apagado.abort(), 20);

        await ejecutar();

        expect(siguiente).not.toHaveBeenCalled();
        expect(repo.finalizarEjecucion).toHaveBeenCalledWith(
          ID_EJECUCION,
          expect.any(Date),
          "error",
          expect.arrayContaining(finalizacionInterrumpida),
        );
      }, 2000);

      it("abortar mientras el conector responde no marca desaparecidas ni lanza cribado ni extraccion", async () => {
        const apagado = new AbortController();
        const cribar = vi.fn<Cribar>(async () => ({ decisiones: new Map(), llamadas: 0, fallos: 0 }));
        const lote = loteSimulado(() => puntuada(70));
        const { ejecutar, repo } = montar({
          empresas: [empresa(1)],
          conectores: {
            greenhouse: vi.fn<Conector>(async () => {
              apagado.abort();
              return tres();
            }),
          },
          puntuacion: { ...dependencias(lote), cribar },
          senal: apagado.signal,
        });

        await ejecutar();

        expect(repo.marcarDesaparecidas).not.toHaveBeenCalled();
        expect(cribar).not.toHaveBeenCalled();
        expect(lote).not.toHaveBeenCalled();
        expect(repo.guardarExtraccionYPuntuar).not.toHaveBeenCalled();
        expect(repo.finalizarEjecucion).toHaveBeenCalledWith(
          ID_EJECUCION,
          expect.any(Date),
          "error",
          expect.arrayContaining(finalizacionInterrumpida),
        );
      });

      it("guarda los resultados que el lote ya devolvio y no registra fallos para las ofertas sin resultado", async () => {
        const apagado = new AbortController();
        // Solo dos de las tres ofertas llegaron a completarse antes del apagado.
        const lote = vi.fn(async () => {
          apagado.abort();
          return [puntuada(70), puntuada(60)];
        });
        const { ejecutar, repo } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: vi.fn<Conector>(async () => tres()) },
          puntuacion: dependencias(lote),
          senal: apagado.signal,
        });

        await ejecutar();

        expect(lote).toHaveBeenCalledTimes(1);
        expect(repo.guardarExtraccionYPuntuar).toHaveBeenCalledTimes(2);
        expect(repo.registrarFalloExtraccion).not.toHaveBeenCalled();
        expect(repo.finalizarEjecucion).toHaveBeenCalledWith(
          ID_EJECUCION,
          expect.any(Date),
          "error",
          expect.arrayContaining(finalizacionInterrumpida),
        );
      });

      it("pasa la senal a cribar en control.senal y a la funcion de lote en opciones.senal", async () => {
        const apagado = new AbortController();
        const cribar = vi.fn<Cribar>(async () => ({ decisiones: new Map(), llamadas: 0, fallos: 0 }));
        const lote = loteSimulado(() => puntuada(70));
        const { ejecutar } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: vi.fn<Conector>(async () => [ofertaPuntuable("1")]) },
          puntuacion: { ...dependencias(lote), cribar },
          senal: apagado.signal,
        });

        await ejecutar();

        expect(cribar.mock.calls[0]?.[1]?.senal).toBe(apagado.signal);
        expect(lote.mock.calls[0]?.[2].senal).toBe(apagado.signal);
      });

      it("cribado por lotes: descarta y marca cada lote dentro de alRecibirLote, antes del siguiente", async () => {
        const orden: string[] = [];
        const cribar = vi.fn<Cribar>(async (_entradas, control) => {
          await control?.alRecibirLote?.(
            new Map([
              [1, true],
              [2, false],
            ]),
          );
          orden.push("lote 2");
          await control?.alRecibirLote?.(new Map([[3, true]]));
          return { decisiones: new Map(), llamadas: 2, fallos: 0 };
        });
        const lote = loteSimulado(() => puntuada(70));
        const { ejecutar } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: vi.fn<Conector>(async () => tres()) },
          repo: {
            marcarCribadas: vi.fn(async (ids: number[]) => {
              orden.push(`marcar ${ids.join(",")}`);
            }),
            descartarPrevio: vi.fn(async (id: number) => {
              orden.push(`descartar ${id}`);
            }),
          },
          puntuacion: { ...dependencias(lote), cribar },
        });

        await ejecutar();

        expect(orden.slice(0, 2).sort()).toEqual(["descartar 2", "marcar 1"]);
        expect(orden.slice(2)).toEqual(["lote 2", "marcar 3"]);
        // La oferta descartada dentro del lote no llega a la extraccion.
        expect(lote.mock.calls[0]?.[0]).toHaveLength(2);
      });

      it("un fallo de marcarCribadas no quita ofertas de la lista", async () => {
        const cribar = vi.fn<Cribar>(async (_entradas, control) => {
          await control?.alRecibirLote?.(
            new Map([
              [1, true],
              [2, true],
              [3, true],
            ]),
          );
          return { decisiones: new Map(), llamadas: 1, fallos: 0 };
        });
        const lote = loteSimulado(() => puntuada(70));
        const { ejecutar } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: vi.fn<Conector>(async () => tres()) },
          repo: {
            marcarCribadas: vi.fn(async () => {
              throw new Error("bd caida");
            }),
          },
          puntuacion: { ...dependencias(lote), cribar },
        });

        await ejecutar();

        expect(lote.mock.calls[0]?.[0]).toHaveLength(3);
      });

      it("un fallo de descartarPrevio dentro de alRecibirLote deja la oferta en la lista", async () => {
        const cribar = vi.fn<Cribar>(async (_entradas, control) => {
          await control?.alRecibirLote?.(
            new Map([
              [1, false],
              [2, true],
              [3, true],
            ]),
          );
          return { decisiones: new Map(), llamadas: 1, fallos: 0 };
        });
        const lote = loteSimulado(() => puntuada(70));
        const { ejecutar } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: vi.fn<Conector>(async () => tres()) },
          repo: {
            descartarPrevio: vi.fn(async () => {
              throw new Error("bd caida");
            }),
          },
          puntuacion: { ...dependencias(lote), cribar },
        });

        await ejecutar();

        expect(lote.mock.calls[0]?.[0]).toHaveLength(3);
      });

      it("un pendiente con cribada true no se envia a cribar, pero si a extraccion", async () => {
        const cribar = vi.fn<Cribar>(async (entradas) => ({
          decisiones: new Map(entradas.map((entrada) => [entrada.id, true])),
          llamadas: 1,
          fallos: 0,
        }));
        const lote = loteSimulado(() => puntuada(70));
        const { ejecutar } = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: vi.fn<Conector>(async () => [ofertaPuntuable("1")]) },
          repo: {
            listarPendientesPuntuar: vi.fn(async () => [
              pendiente(7, "7", { cribada: true }),
              pendiente(8, "8"),
            ]),
          },
          puntuacion: { ...dependencias(lote), cribar },
        });

        await ejecutar();

        expect(cribar.mock.calls[0]?.[0].map((entrada) => entrada.id).sort()).toEqual([1, 8]);
        expect(lote.mock.calls[0]?.[0].map((o) => o.idExterno).sort()).toEqual(["1", "7", "8"]);
      });

      it("reanudacion: tras interrumpir a mitad de cribado, la pasada siguiente no vuelve a cribar las ya decididas", async () => {
        const persistente = repositorioPersistente([empresa(1)]);
        const apagado = new AbortController();
        // Primer lote (ids 1 y 2) decidido; el apagado llega antes del segundo lote.
        const cribarPrimera = vi.fn<Cribar>(async (_entradas, control) => {
          await control?.alRecibirLote?.(
            new Map([
              [1, true],
              [2, false],
            ]),
          );
          apagado.abort();
          return { decisiones: new Map(), llamadas: 1, fallos: 0 };
        });
        const primera = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: vi.fn<Conector>(async () => cuatro()) },
          repo: persistente.repo,
          puntuacion: { ...dependencias(loteSimulado(() => puntuada(70))), cribar: cribarPrimera },
          senal: apagado.signal,
        });

        await primera.ejecutar();

        expect(primera.repo.finalizarEjecucion).toHaveBeenCalledWith(
          ID_EJECUCION,
          expect.any(Date),
          "error",
          expect.arrayContaining(finalizacionInterrumpida),
        );

        const cribarSegunda = vi.fn<Cribar>(async (entradas) => ({
          decisiones: new Map(entradas.map((entrada) => [entrada.id, true])),
          llamadas: 1,
          fallos: 0,
        }));
        const loteSegunda = loteSimulado(() => puntuada(70));
        const segunda = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: vi.fn<Conector>(async () => []) },
          repo: persistente.repo,
          puntuacion: { ...dependencias(loteSegunda), cribar: cribarSegunda },
        });

        await segunda.ejecutar();

        // El id 1 ya es relevante y el 2 esta descartado: solo se cribran 3 y 4.
        expect(cribarSegunda.mock.calls[0]?.[0].map((entrada) => entrada.id).sort()).toEqual([3, 4]);
        expect(loteSegunda.mock.calls[0]?.[0].map((o) => o.idExterno).sort()).toEqual(["1", "3", "4"]);
      });

      it("reanudacion: interrumpir a mitad de extraccion no reintenta las ya extraidas ni registra fallos", async () => {
        const persistente = repositorioPersistente([empresa(1)]);
        const apagado = new AbortController();
        // Solo la primera oferta del lote llega a completarse.
        const lotePrimera = vi.fn(async () => {
          apagado.abort();
          return [puntuada(70)];
        });
        const primera = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: vi.fn<Conector>(async () => tres()) },
          repo: persistente.repo,
          puntuacion: dependencias(lotePrimera),
          senal: apagado.signal,
        });

        await primera.ejecutar();

        expect(primera.repo.finalizarEjecucion).toHaveBeenCalledWith(
          ID_EJECUCION,
          expect.any(Date),
          "error",
          expect.arrayContaining(finalizacionInterrumpida),
        );

        const loteSegunda = loteSimulado(() => puntuada(70));
        const segunda = montar({
          empresas: [empresa(1)],
          conectores: { greenhouse: vi.fn<Conector>(async () => []) },
          repo: persistente.repo,
          puntuacion: dependencias(loteSegunda),
        });

        await segunda.ejecutar();

        const extraidas = vi
          .mocked(persistente.repo.guardarExtraccionYPuntuar)
          .mock.calls.map((llamada) => llamada[0]);
        expect(extraidas).toHaveLength(3);
        expect(new Set(extraidas).size).toBe(3);
        expect(persistente.repo.registrarFalloExtraccion).not.toHaveBeenCalled();
        expect(loteSegunda.mock.calls[0]?.[0]).toHaveLength(2);
      });
    });
  });

  // Los errores que se imprimen o se persisten en la ejecucion no llevan la consulta, sus
  // parametros ni secretos (regla 8). Los textos de oferta son generados en cada ejecucion.
  describe("saneado de errores impresos y persistidos", () => {
    const SQL = "insert into ofertas (titulo, descripcion) values ($1, $2)";
    let PERFIL: Perfil;

    beforeAll(() => {
      PERFIL = cargarPerfil(fileURLToPath(new URL("../../../config/perfil.yaml", import.meta.url)));
    });

    afterEach(() => {
      vi.unstubAllEnvs();
    });

    // Error con la forma de drizzle: el mensaje lleva la consulta y sus parametros.
    function errorDeConsulta(texto: string): DrizzleQueryError {
      const causa = Object.assign(new Error(`duplicate key: ${texto}`), { code: "23505" });
      return new DrizzleQueryError(SQL, [texto, "https://portal.invalid/oferta/1"], causa);
    }

    function textoOferta(): string {
      return `Oferta ${randomUUID()} - Ingeniero de datos`;
    }

    function salidaDeLogs(log: {
      info: { mock: { calls: unknown[][] } };
      warn: { mock: { calls: unknown[][] } };
      error: { mock: { calls: unknown[][] } };
    }): string {
      return [...log.info.mock.calls, ...log.warn.mock.calls, ...log.error.mock.calls]
        .map((llamada) => String(llamada[0]))
        .join("\n");
    }

    function expectSinConsulta(salida: string, texto: string): void {
      expect(salida).not.toContain("Failed query");
      expect(salida).not.toContain(SQL);
      expect(salida).not.toContain(texto);
    }

    function puntuacion(puntuarLote: DependenciasPuntuacion["puntuarLote"]): DependenciasPuntuacion {
      return {
        perfil: PERFIL,
        opciones: {
          config: {
            ejecutable: "no-usar",
            modelo: "sonnet",
            maxLlamadasDia: 10,
            timeoutMs: 1000,
            maxTurnos: 3,
          },
          tope: new TopeDiario(10),
        },
        puntuarLote,
      };
    }

    it("un fallo al listar empresas persiste y relanza el error sin la consulta ni los parametros", async () => {
      const texto = textoOferta();
      const error = errorDeConsulta(texto);
      const { ejecutar, repo } = montar({
        repo: {
          listarEmpresasAprobadas: vi.fn(async () => {
            throw error;
          }),
        },
      });

      await expect(ejecutar()).rejects.toBe(error);

      const persistido = JSON.stringify(vi.mocked(repo.finalizarEjecucion).mock.calls);
      expectSinConsulta(persistido, texto);
      expect(persistido).toContain("DrizzleQueryError");
    });

    it("un fallo al listar pendientes registra el error sin la consulta ni los parametros", async () => {
      const texto = textoOferta();
      const { ejecutar, log } = montar({
        empresas: [],
        puntuacion: puntuacion(vi.fn(async () => [])),
        repo: {
          listarPendientesPuntuar: vi.fn(async () => {
            throw errorDeConsulta(texto);
          }),
        },
      });

      const resumen = await ejecutar();

      expect(JSON.stringify(resumen.errores)).toContain("Pendientes sin consultar");
      expectSinConsulta(JSON.stringify(resumen.errores), texto);
      expectSinConsulta(salidaDeLogs(log), texto);
    });

    it("un fallo de puntuacion con error de base de datos no registra la consulta", async () => {
      const texto = textoOferta();
      const { ejecutar, log } = montar({
        empresas: [empresa(1)],
        conectores: {
          greenhouse: vi.fn<Conector>(async () => [
            oferta("1", { titulo: "Ingeniero/a de backend", ubicacion: "Remoto" }),
          ]),
        },
        puntuacion: puntuacion(
          vi.fn(async () => {
            throw errorDeConsulta(texto);
          }),
        ),
      });

      const resumen = await ejecutar();

      expect(JSON.stringify(resumen.errores)).toContain("sin puntuar");
      expectSinConsulta(JSON.stringify(resumen.errores), texto);
      expectSinConsulta(salidaDeLogs(log), texto);
    });

    it("un fallo al marcar desaparecidas no registra la consulta ni los parametros", async () => {
      const texto = textoOferta();
      const { ejecutar, log } = montar({
        empresas: [empresa(1)],
        conectores: { greenhouse: vi.fn<Conector>(async () => [oferta("1")]) },
        repo: {
          marcarDesaparecidas: vi.fn(async () => {
            throw errorDeConsulta(texto);
          }),
        },
      });

      const resumen = await ejecutar();

      expect(resumen.errores).toHaveLength(1);
      expectSinConsulta(JSON.stringify(resumen.errores), texto);
      expectSinConsulta(salidaDeLogs(log), texto);
    });

    it("un error del conector con un secreto recibido no lo registra en errores, logs ni persistencia", async () => {
      const secreto = secretoGenerado();
      const { ejecutar, log, repo } = montar({
        empresas: [empresa(1)],
        conectores: {
          greenhouse: vi.fn<Conector>(async () => {
            throw new Error(`respuesta rechazada con ${secreto}`);
          }),
        },
        secretos: [secreto],
      });

      const resumen = await ejecutar();

      expect(resumen.errores[0]?.mensaje).toContain("respuesta rechazada");
      expect(JSON.stringify(resumen.errores)).not.toContain(secreto);
      expect(salidaDeLogs(log)).not.toContain(secreto);
      expect(JSON.stringify(vi.mocked(repo.finalizarEjecucion).mock.calls)).not.toContain(secreto);
    });

    it("un sin_puntuar con un secreto en el detalle no lo imprime en el aviso ni lo persiste", async () => {
      const secreto = secretoGenerado();
      const { ejecutar, log, repo } = montar({
        empresas: [empresa(1)],
        conectores: {
          greenhouse: vi.fn<Conector>(async () => [
            oferta("1", { titulo: "Ingeniero/a de backend", ubicacion: "Remoto" }),
          ]),
        },
        puntuacion: puntuacion(
          vi.fn(async (ofertas: OfertaNormalizada[]) =>
            ofertas.map(() => ({
              estado: "sin_puntuar" as const,
              razon: "error_api" as const,
              detalle: `respuesta rechazada con ${secreto}`,
            })),
          ),
        ),
        secretos: [secreto],
      });

      const resumen = await ejecutar();

      expect(log.warn).toHaveBeenCalledWith(expect.stringContaining("sin extraer (error_api): "));
      expect(salidaDeLogs(log)).not.toContain(secreto);
      expect(JSON.stringify(resumen.errores)).not.toContain(secreto);
      expect(JSON.stringify(vi.mocked(repo.finalizarEjecucion).mock.calls)).not.toContain(secreto);
    });

    it("sin secretos explicitos usa los del entorno del proceso", async () => {
      const secreto = secretoGenerado();
      vi.stubEnv("INCIDENCIAS_API_TOKEN", secreto);
      const { ejecutar, log } = montar({
        empresas: [empresa(1)],
        conectores: {
          greenhouse: vi.fn<Conector>(async () => {
            throw new Error(`respuesta rechazada con ${secreto}`);
          }),
        },
      });

      const resumen = await ejecutar();

      expect(JSON.stringify(resumen.errores)).not.toContain(secreto);
      expect(salidaDeLogs(log)).not.toContain(secreto);
    });
  });
});
