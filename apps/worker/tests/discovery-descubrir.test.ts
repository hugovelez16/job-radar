import { describe, it, expect, vi } from "vitest";
import {
  descubrirEmpresas,
  type CandidataNueva,
  type DependenciasDescubrimiento,
  type RepositorioDescubrimiento,
} from "../src/discovery/descubrir.js";
import type { EmpresaEncontrada, ResultadoBusqueda } from "../src/discovery/himalayas.js";
import type { AtsEncontrado } from "../src/discovery/sondear-ats.js";

const ATS_NIMBUS: AtsEncontrado = {
  ats: "greenhouse",
  slug: "nimbus-ejemplo",
  urlEmpleo: "https://boards.greenhouse.io/nimbus-ejemplo",
};

function encontrada(nombre: string, slugFuente: string): EmpresaEncontrada {
  return {
    nombre,
    slugFuente,
    urlFuente: `https://himalayas.app/companies/${slugFuente}`,
  };
}

function loggerFalso() {
  return {
    info: vi.fn<(mensaje: string) => void>(),
    warn: vi.fn<(mensaje: string) => void>(),
    error: vi.fn<(mensaje: string) => void>(),
  };
}

/**
 * Repositorio en memoria. Simula el conflicto de la restriccion unica (ats, ats_slug):
 * con ats nulo no hay conflicto (en PostgreSQL los NULL no colisionan).
 * Si guardarNombres es true, cada insercion anade el nombre a listarNombresEmpresas.
 */
function repositorioEnMemoria(opciones: { nombres?: string[]; guardarNombres?: boolean } = {}) {
  const guardarNombres = opciones.guardarNombres ?? true;
  const nombres = [...(opciones.nombres ?? [])];
  const filas: CandidataNueva[] = [];

  const repositorio: RepositorioDescubrimiento = {
    listarNombresEmpresas: vi.fn(async () => [...nombres]),
    insertarCandidata: vi.fn(async (empresa: CandidataNueva) => {
      const conflicto =
        empresa.ats !== null &&
        filas.some((f) => f.ats === empresa.ats && f.atsSlug === empresa.atsSlug);
      if (conflicto) {
        return false;
      }
      filas.push({ ...empresa });
      if (guardarNombres) {
        nombres.push(empresa.nombre);
      }
      return true;
    }),
  };

  return { repositorio, filas };
}

function montar(opciones: {
  terminos?: readonly string[];
  empresas?: EmpresaEncontrada[];
  errores?: ResultadoBusqueda["errores"];
  sondear?: (slugs: readonly string[]) => Promise<AtsEncontrado | null>;
  repositorio?: RepositorioDescubrimiento;
  maxNuevas?: number;
}) {
  const logger = loggerFalso();
  const buscar = vi.fn<(terminos: readonly string[]) => Promise<ResultadoBusqueda>>(async () => ({
    empresas: opciones.empresas ?? [],
    errores: opciones.errores ?? [],
  }));
  const sondear = vi.fn<(slugs: readonly string[]) => Promise<AtsEncontrado | null>>(
    opciones.sondear ?? (async () => null),
  );
  const repositorio = opciones.repositorio ?? repositorioEnMemoria().repositorio;

  const deps: DependenciasDescubrimiento = {
    terminos: opciones.terminos ?? ["devops"],
    buscar,
    sondear,
    repositorio,
    logger,
    ...(opciones.maxNuevas !== undefined ? { maxNuevas: opciones.maxNuevas } : {}),
  };

  return { deps, buscar, sondear, repositorio, logger };
}

const RESUMEN_VACIO = { encontradas: 0, nuevas: 0, conAts: 0, omitidas: 0, errores: 0 };

describe("descubrirEmpresas", () => {
  describe("caso feliz", () => {
    it("inserta una empresa nueva con su ATS y la URL de empleo del ATS", async () => {
      const { deps, repositorio } = montar({
        empresas: [encontrada("Nimbus Ejemplo S.L.", "nimbus-ejemplo")],
        sondear: async () => ATS_NIMBUS,
      });

      const resumen = await descubrirEmpresas(deps);

      expect(repositorio.insertarCandidata).toHaveBeenCalledTimes(1);
      expect(repositorio.insertarCandidata).toHaveBeenCalledWith({
        nombre: "Nimbus Ejemplo S.L.",
        ats: "greenhouse",
        atsSlug: "nimbus-ejemplo",
        urlEmpleo: "https://boards.greenhouse.io/nimbus-ejemplo",
      });
      expect(resumen).toEqual({ encontradas: 1, nuevas: 1, conAts: 1, omitidas: 0, errores: 0 });
    });

    it("inserta sin ATS con la URL de la pagina de la fuente cuando no hay ATS", async () => {
      const { deps, repositorio } = montar({
        empresas: [encontrada("Cobalto Demo", "cobalto-demo")],
      });

      const resumen = await descubrirEmpresas(deps);

      expect(repositorio.insertarCandidata).toHaveBeenCalledWith({
        nombre: "Cobalto Demo",
        ats: null,
        atsSlug: null,
        urlEmpleo: "https://himalayas.app/companies/cobalto-demo",
      });
      expect(resumen).toEqual({ encontradas: 1, nuevas: 1, conAts: 0, omitidas: 0, errores: 0 });
    });

    it("sondea los slugs candidatos del nombre, sin repetir el slug de la fuente", async () => {
      const { deps, sondear } = montar({
        empresas: [encontrada("Nimbus Ejemplo S.L.", "nimbus-ejemplo")],
      });

      await descubrirEmpresas(deps);

      expect(sondear).toHaveBeenCalledWith(["nimbus-ejemplo", "nimbusejemplo"]);
    });
  });

  describe("terminos y busqueda", () => {
    it("sin terminos devuelve todo a cero, no busca y avisa con warn", async () => {
      const { deps, buscar, logger } = montar({ terminos: [] });

      const resumen = await descubrirEmpresas(deps);

      expect(resumen).toEqual(RESUMEN_VACIO);
      expect(buscar).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledTimes(1);
    });

    it("pasa los terminos tal cual a buscar", async () => {
      const { deps, buscar } = montar({ terminos: ["devops", "cloud"] });

      await descubrirEmpresas(deps);

      expect(buscar).toHaveBeenCalledWith(["devops", "cloud"]);
    });

    it("cada error de busqueda se avisa con termino y mensaje y cuenta en errores", async () => {
      const { deps, logger } = montar({
        terminos: ["devops", "cloud"],
        empresas: [encontrada("Nimbus Ejemplo S.L.", "nimbus-ejemplo")],
        errores: [{ termino: "cloud", mensaje: "HTTP 403 al pedir https://himalayas.app" }],
        sondear: async () => ATS_NIMBUS,
      });

      const resumen = await descubrirEmpresas(deps);

      const avisos = logger.warn.mock.calls.map((c) => String(c[0]));
      expect(avisos.some((m) => m.includes("cloud") && m.includes("HTTP 403"))).toBe(true);
      expect(resumen.errores).toBe(1);
      expect(resumen.nuevas).toBe(1);
    });

    it("encontradas cuenta todas las empresas devueltas por buscar, tambien las descartadas", async () => {
      const { deps } = montar({
        empresas: [
          encontrada("Nimbus Ejemplo S.L.", "nimbus-ejemplo"),
          encontrada("Nimbus Ejemplo", "nimbus-ejemplo-2"),
          encontrada("Cobalto Demo", "cobalto-demo"),
        ],
      });

      const resumen = await descubrirEmpresas(deps);

      expect(resumen.encontradas).toBe(3);
    });
  });

  describe("empresas ya existentes y duplicadas", () => {
    it("omite la empresa cuyo nombre normalizado ya existe en la base", async () => {
      const { repositorio } = repositorioEnMemoria({ nombres: ["Sopra Steria S.A."] });
      const { deps, sondear } = montar({
        empresas: [encontrada("Sopra Steria", "sopra-steria")],
        repositorio,
      });

      const resumen = await descubrirEmpresas(deps);

      expect(repositorio.listarNombresEmpresas).toHaveBeenCalledTimes(1);
      expect(sondear).not.toHaveBeenCalled();
      expect(repositorio.insertarCandidata).not.toHaveBeenCalled();
      expect(resumen).toEqual({ encontradas: 1, nuevas: 0, conAts: 0, omitidas: 1, errores: 0 });
    });

    it("omite las empresas cuyo nombre normalizado es vacio", async () => {
      const { deps, sondear, repositorio } = montar({
        empresas: [encontrada("...", "puntos")],
      });

      const resumen = await descubrirEmpresas(deps);

      expect(sondear).not.toHaveBeenCalled();
      expect(repositorio.insertarCandidata).not.toHaveBeenCalled();
      expect(resumen.omitidas).toBe(1);
    });

    it("deduplica por nombre normalizado dentro de la misma ejecucion", async () => {
      const { deps, sondear } = montar({
        empresas: [
          encontrada("Acme Ejemplo S.L.", "acme-ejemplo"),
          encontrada("ACME Ejemplo", "acme-ejemplo-2"),
        ],
      });

      const resumen = await descubrirEmpresas(deps);

      expect(sondear).toHaveBeenCalledTimes(1);
      expect(resumen).toEqual({ encontradas: 2, nuevas: 1, conAts: 0, omitidas: 1, errores: 0 });
    });
  });

  describe("limite maxNuevas", () => {
    it("procesa como mucho maxNuevas en orden y cuenta el resto como omitidas", async () => {
      const { deps, sondear, logger } = montar({
        empresas: [
          encontrada("Primera Ejemplo", "primera-ejemplo"),
          encontrada("Segunda Ejemplo", "segunda-ejemplo"),
          encontrada("Tercera Ejemplo", "tercera-ejemplo"),
        ],
        maxNuevas: 2,
      });

      const resumen = await descubrirEmpresas(deps);

      expect(sondear).toHaveBeenCalledTimes(2);
      expect(sondear.mock.calls[0]?.[0]).toContain("primera-ejemplo");
      expect(sondear.mock.calls[1]?.[0]).toContain("segunda-ejemplo");
      expect(resumen).toEqual({ encontradas: 3, nuevas: 2, conAts: 0, omitidas: 1, errores: 0 });
      expect(logger.info).toHaveBeenCalled();
    });

    it("el limite se aplica a las nuevas: las existentes no consumen cupo", async () => {
      const { repositorio } = repositorioEnMemoria({ nombres: ["Existente Ejemplo"] });
      const { deps, sondear } = montar({
        empresas: [
          encontrada("Existente Ejemplo", "existente-ejemplo"),
          encontrada("Primera Ejemplo", "primera-ejemplo"),
          encontrada("Segunda Ejemplo", "segunda-ejemplo"),
          encontrada("Tercera Ejemplo", "tercera-ejemplo"),
        ],
        repositorio,
        maxNuevas: 2,
      });

      const resumen = await descubrirEmpresas(deps);

      expect(sondear).toHaveBeenCalledTimes(2);
      expect(resumen.nuevas).toBe(2);
      expect(resumen.omitidas).toBe(2);
    });

    it("por defecto procesa hasta 30 empresas nuevas", async () => {
      const empresas = Array.from({ length: 31 }, (_, i) =>
        encontrada(`Empresa Ejemplo ${i}`, `empresa-ejemplo-${i}`),
      );
      const { deps, sondear } = montar({ empresas });

      const resumen = await descubrirEmpresas(deps);

      expect(sondear).toHaveBeenCalledTimes(30);
      expect(resumen.nuevas).toBe(30);
      expect(resumen.omitidas).toBe(1);
    });
  });

  describe("errores y conflictos al insertar", () => {
    it("si insertarCandidata devuelve false la empresa cuenta como omitida", async () => {
      const repositorio: RepositorioDescubrimiento = {
        listarNombresEmpresas: vi.fn(async () => []),
        insertarCandidata: vi.fn(async () => false),
      };
      const { deps } = montar({
        empresas: [encontrada("Cobalto Demo", "cobalto-demo")],
        repositorio,
      });

      const resumen = await descubrirEmpresas(deps);

      expect(resumen).toEqual({ encontradas: 1, nuevas: 0, conAts: 0, omitidas: 1, errores: 0 });
    });

    it("si sondear lanza se registra con error, suma errores y sigue con la siguiente", async () => {
      const { deps, logger } = montar({
        empresas: [
          encontrada("Faro Prueba", "faro-prueba"),
          encontrada("Cobalto Demo", "cobalto-demo"),
        ],
        sondear: async (slugs) => {
          if (slugs.includes("faro-prueba")) {
            throw new Error("Fallo de red");
          }
          return null;
        },
      });

      const resumen = await descubrirEmpresas(deps);

      expect(logger.error).toHaveBeenCalledTimes(1);
      expect(resumen).toEqual({ encontradas: 2, nuevas: 1, conAts: 0, omitidas: 0, errores: 1 });
    });

    it("si insertarCandidata lanza se registra con error, suma errores y sigue con la siguiente", async () => {
      const insertarCandidata = vi.fn(async (empresa: CandidataNueva) => {
        if (empresa.nombre === "Faro Prueba") {
          throw new Error("Violacion de restriccion");
        }
        return true;
      });
      const repositorio: RepositorioDescubrimiento = {
        listarNombresEmpresas: vi.fn(async () => []),
        insertarCandidata,
      };
      const { deps, logger } = montar({
        empresas: [
          encontrada("Faro Prueba", "faro-prueba"),
          encontrada("Cobalto Demo", "cobalto-demo"),
        ],
        repositorio,
      });

      const resumen = await descubrirEmpresas(deps);

      expect(logger.error).toHaveBeenCalledTimes(1);
      expect(resumen).toEqual({ encontradas: 2, nuevas: 1, conAts: 0, omitidas: 0, errores: 1 });
    });

    it("el resumen final suma correctamente una ejecucion mixta", async () => {
      const repositorio: RepositorioDescubrimiento = {
        listarNombresEmpresas: vi.fn(async () => ["Sopra Steria S.A."]),
        insertarCandidata: vi.fn(async (empresa: CandidataNueva) => empresa.nombre !== "Vega Ficticia"),
      };
      const { deps, logger } = montar({
        terminos: ["devops", "cloud"],
        empresas: [
          encontrada("Nimbus Ejemplo S.L.", "nimbus-ejemplo"),
          encontrada("Cobalto Demo", "cobalto-demo"),
          encontrada("Sopra Steria", "sopra-steria"),
          encontrada("Vega Ficticia", "vega-ficticia"),
          encontrada("Faro Prueba", "faro-prueba"),
        ],
        errores: [{ termino: "cloud", mensaje: "HTTP 403 al pedir https://himalayas.app" }],
        sondear: async (slugs) => {
          if (slugs.includes("nimbus-ejemplo")) {
            return ATS_NIMBUS;
          }
          if (slugs.includes("faro-prueba")) {
            throw new Error("Fallo de red");
          }
          return null;
        },
        repositorio,
      });

      const resumen = await descubrirEmpresas(deps);

      expect(resumen).toEqual({
        encontradas: 5,
        nuevas: 2,
        conAts: 1,
        omitidas: 2,
        errores: 2,
      });
      expect(logger.error).toHaveBeenCalledTimes(1);
    });

    it("registra un resumen final con logger.info", async () => {
      const { deps, logger } = montar({
        empresas: [encontrada("Cobalto Demo", "cobalto-demo")],
      });

      await descubrirEmpresas(deps);

      const ultimo = logger.info.mock.calls.at(-1)?.[0];
      expect(typeof ultimo).toBe("string");
    });
  });

  describe("segunda ejecucion con repositorio en memoria", () => {
    it("no reinserta las empresas ya guardadas en la primera ejecucion", async () => {
      const { repositorio, filas } = repositorioEnMemoria();
      const { deps } = montar({
        empresas: [
          encontrada("Nimbus Ejemplo S.L.", "nimbus-ejemplo"),
          encontrada("Cobalto Demo", "cobalto-demo"),
        ],
        sondear: async (slugs) => (slugs.includes("nimbus-ejemplo") ? ATS_NIMBUS : null),
        repositorio,
      });

      const primera = await descubrirEmpresas(deps);
      const segunda = await descubrirEmpresas(deps);

      expect(primera).toEqual({ encontradas: 2, nuevas: 2, conAts: 1, omitidas: 0, errores: 0 });
      expect(segunda).toEqual({ encontradas: 2, nuevas: 0, conAts: 0, omitidas: 2, errores: 0 });
      expect(repositorio.insertarCandidata).toHaveBeenCalledTimes(2);
      expect(filas).toHaveLength(2);
    });

    it("si la lista de nombres no lo muestra, el conflicto ats+slug impide la segunda insercion", async () => {
      const { repositorio, filas } = repositorioEnMemoria({ guardarNombres: false });
      const { deps } = montar({
        empresas: [encontrada("Acme Ejemplo S.L.", "acme-ejemplo")],
        sondear: async () => ({
          ats: "greenhouse",
          slug: "acme-ejemplo",
          urlEmpleo: "https://boards.greenhouse.io/acme-ejemplo",
        }),
        repositorio,
      });

      const primera = await descubrirEmpresas(deps);
      const segunda = await descubrirEmpresas(deps);

      expect(primera.nuevas).toBe(1);
      expect(segunda).toEqual({ encontradas: 1, nuevas: 0, conAts: 0, omitidas: 1, errores: 0 });
      expect(filas).toHaveLength(1);
    });

    it("dos nombres distintos con el mismo ats+slug solo insertan el primero", async () => {
      const { repositorio, filas } = repositorioEnMemoria();
      const { deps } = montar({
        empresas: [
          encontrada("Acme Ejemplo", "acme-ejemplo"),
          encontrada("Acme Ejemplo Global", "acme-ejemplo-global"),
        ],
        sondear: async () => ({
          ats: "greenhouse",
          slug: "acme-ejemplo",
          urlEmpleo: "https://boards.greenhouse.io/acme-ejemplo",
        }),
        repositorio,
      });

      const resumen = await descubrirEmpresas(deps);

      expect(resumen).toEqual({ encontradas: 2, nuevas: 1, conAts: 1, omitidas: 1, errores: 0 });
      expect(filas.map((f) => f.nombre)).toEqual(["Acme Ejemplo"]);
    });

    it("las empresas sin ATS no colisionan entre si por ats+slug", async () => {
      const { repositorio, filas } = repositorioEnMemoria();
      const { deps } = montar({
        empresas: [
          encontrada("Cobalto Demo", "cobalto-demo"),
          encontrada("Faro Prueba", "faro-prueba"),
        ],
        repositorio,
      });

      const resumen = await descubrirEmpresas(deps);

      expect(resumen.nuevas).toBe(2);
      expect(filas).toHaveLength(2);
    });
  });
});
