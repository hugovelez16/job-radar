import { describe, it, expect, vi } from "vitest";
import { ejecutarPasada } from "../src/run.js";
import type {
  Conector,
  DependenciasPasada,
  EmpresaAprobada,
  RepositorioPasada,
} from "../src/run.js";
import type { OfertaNormalizada } from "../src/connectors/types.js";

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
  return {
    listarEmpresasAprobadas: vi.fn(async () => empresas),
    guardarOferta: vi.fn(async () => ({ creada: true })),
    marcarDesaparecidas: vi.fn(async () => 0),
    ultimaVistaOferta: vi.fn(async () => null as Date | null),
    iniciarEjecucion: vi.fn(async () => ID_EJECUCION),
    finalizarEjecucion: vi.fn(async () => {}),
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
  return { deps, repo, sleep, log, ejecutar: () => ejecutarPasada(deps) };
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

      expect(repo.guardarOferta.mock.calls[0]?.[1].sueldo).toBeUndefined();
    });

    it("cuenta como nuevas solo las ofertas que el repositorio marca como creadas", async () => {
      const conector = vi.fn<Conector>(async () => [oferta("1"), oferta("2")]);
      const repo = {
        guardarOferta: vi
          .fn<RepositorioPasada["guardarOferta"]>()
          .mockResolvedValueOnce({ creada: true })
          .mockResolvedValueOnce({ creada: false }),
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
          .mockResolvedValueOnce({ creada: true })
          .mockResolvedValueOnce({ creada: false }),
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
        expect.objectContaining({ empresaId: 1, mensaje: "Board caido" }),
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
        { empresaId: 0, mensaje: "BD no disponible" },
      ]);
    });
  });
});
