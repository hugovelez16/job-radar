import { describe, it, expect, vi } from "vitest";
import {
  leerSemillas,
  sembrarEmpresas,
  type EmpresaSemillaNueva,
  type EmpresaSinAts,
  type RepositorioSemillas,
  type SemillaPerfil,
} from "../src/semillas.js";
import type { AtsEncontrado } from "../src/discovery/sondear-ats.js";

const CON_CONECTOR = new Set(["greenhouse", "lever", "ashby", "workday"]);

function loggerFalso() {
  return {
    info: vi.fn<(mensaje: string) => void>(),
    warn: vi.fn<(mensaje: string) => void>(),
    error: vi.fn<(mensaje: string) => void>(),
  };
}

function semilla(nombre: string, extra: Partial<SemillaPerfil> = {}): SemillaPerfil {
  return { nombre, ats: null, atsSlug: null, urlEmpleo: null, ...extra };
}

interface DatosCompletar {
  ats: string;
  atsSlug: string;
  urlEmpleo: string | null;
  estado: "aprobada" | null;
}

interface OpcionesRepositorio {
  /** ids cuyo completarAts devuelve false (conflicto unico simulado). */
  idsEnConflicto?: number[];
  /** ids cuyo completarAts lanza un error. */
  idsQueLanzan?: number[];
}

/**
 * Repositorio en memoria con conflicto en (ats, ats_slug) cuando ats no es nulo.
 * `sinAts` son filas existentes sin ATS: sus nombres cuentan como existentes y
 * listarEmpresasSinAts las devuelve hasta que completarAts (con true) las completa.
 * Cada llamada a completarAts queda registrada en `llamadasCompletar`.
 */
function repositorioEnMemoria(
  nombres: string[] = [],
  sinAts: EmpresaSinAts[] = [],
  opciones: OpcionesRepositorio = {},
) {
  const filas: EmpresaSemillaNueva[] = [];
  const pendientes: EmpresaSinAts[] = sinAts.map((f) => ({ ...f }));
  const llamadasCompletar: { id: number; datos: DatosCompletar }[] = [];
  const repositorio: RepositorioSemillas = {
    listarNombresEmpresas: vi.fn(async () => [...nombres, ...sinAts.map((f) => f.nombre)]),
    listarEmpresasSinAts: vi.fn(async () => pendientes.map((f) => ({ ...f }))),
    completarAts: vi.fn(async (id: number, datos: DatosCompletar) => {
      llamadasCompletar.push({ id, datos });
      if (opciones.idsQueLanzan?.includes(id)) {
        throw new Error("conexion perdida");
      }
      if (opciones.idsEnConflicto?.includes(id)) {
        return false;
      }
      const indice = pendientes.findIndex((f) => f.id === id);
      if (indice >= 0) {
        pendientes.splice(indice, 1);
      }
      return true;
    }),
    insertarEmpresa: vi.fn(async (e: EmpresaSemillaNueva) => {
      if (e.ats !== null && filas.some((f) => f.ats === e.ats && f.atsSlug === e.atsSlug)) {
        return false;
      }
      filas.push(e);
      return true;
    }),
  };
  return { repositorio, filas, llamadasCompletar };
}

describe("leerSemillas", () => {
  it("devuelve lista vacia sin seccion empresas_semilla", () => {
    expect(leerSemillas({})).toEqual([]);
    expect(leerSemillas(null)).toEqual([]);
    expect(leerSemillas(undefined)).toEqual([]);
  });

  it("devuelve lista vacia si la seccion no es una lista", () => {
    expect(leerSemillas({ empresas_semilla: "BBVA" })).toEqual([]);
    expect(leerSemillas({ empresas_semilla: { nombre: "BBVA" } })).toEqual([]);
  });

  it("acepta entradas en forma de texto", () => {
    const resultado = leerSemillas({ empresas_semilla: ["BBVA", "Airbus"] });

    expect(resultado).toEqual([
      { nombre: "BBVA", ats: null, atsSlug: null, urlEmpleo: null },
      { nombre: "Airbus", ats: null, atsSlug: null, urlEmpleo: null },
    ]);
  });

  it("acepta objetos y convierte ats_slug y url_empleo a camelCase", () => {
    const resultado = leerSemillas({
      empresas_semilla: [
        {
          nombre: "Acme",
          ats: "greenhouse",
          ats_slug: "acme",
          url_empleo: "https://boards.greenhouse.io/acme",
        },
        { nombre: "Solo Nombre" },
      ],
    });

    expect(resultado).toEqual([
      {
        nombre: "Acme",
        ats: "greenhouse",
        atsSlug: "acme",
        urlEmpleo: "https://boards.greenhouse.io/acme",
      },
      { nombre: "Solo Nombre", ats: null, atsSlug: null, urlEmpleo: null },
    ]);
  });

  it("omite y avisa si ats viene sin ats_slug", () => {
    const log = loggerFalso();

    const resultado = leerSemillas(
      { empresas_semilla: [{ nombre: "Acme", ats: "greenhouse" }, "Valida"] },
      log,
    );

    expect(resultado.map((s) => s.nombre)).toEqual(["Valida"]);
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.warn.mock.calls[0]?.[0]).toContain("[WARNING]");
  });

  it("el aviso de ats sin ats_slug incluye el nombre y la causa", () => {
    const log = loggerFalso();

    leerSemillas({ empresas_semilla: [{ nombre: "Acme", ats: "greenhouse" }] }, log);

    const mensaje = log.warn.mock.calls[0]?.[0] ?? "";
    expect(mensaje).toContain("Acme");
    expect(mensaje).toContain("ats y ats_slug van juntos");
  });

  it("omite con aviso un ats_slug con caracteres no permitidos", () => {
    const log = loggerFalso();

    const resultado = leerSemillas(
      { empresas_semilla: [{ nombre: "Acme", ats: "lever", ats_slug: "a?b" }] },
      log,
    );

    expect(resultado).toEqual([]);
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.warn.mock.calls[0]?.[0]).toContain("Acme");
  });

  it("omite con aviso un url_empleo http o que no es URL", () => {
    const log = loggerFalso();

    const resultado = leerSemillas(
      {
        empresas_semilla: [
          { nombre: "Http", url_empleo: "http://empleo.example.invalid/" },
          { nombre: "NoUrl", url_empleo: "no es una url" },
        ],
      },
      log,
    );

    expect(resultado).toEqual([]);
    expect(log.warn).toHaveBeenCalledTimes(2);
    expect(log.warn.mock.calls[0]?.[0]).toContain("Http");
    expect(log.warn.mock.calls[1]?.[0]).toContain("NoUrl");
  });

  it("acepta un url_empleo https valido", () => {
    const log = loggerFalso();

    const resultado = leerSemillas(
      { empresas_semilla: [{ nombre: "Segura", url_empleo: "https://empleo.example.invalid/x" }] },
      log,
    );

    expect(resultado).toEqual([
      {
        nombre: "Segura",
        ats: null,
        atsSlug: null,
        urlEmpleo: "https://empleo.example.invalid/x",
      },
    ]);
    expect(log.warn).not.toHaveBeenCalled();
  });

  it("omite y avisa si ats_slug viene sin ats", () => {
    const log = loggerFalso();

    const resultado = leerSemillas({ empresas_semilla: [{ nombre: "Acme", ats_slug: "acme" }] }, log);

    expect(resultado).toEqual([]);
    expect(log.warn).toHaveBeenCalledTimes(1);
  });

  it("omite y avisa entradas invalidas (sin nombre, nombre vacio, tipo erroneo)", () => {
    const log = loggerFalso();

    const resultado = leerSemillas(
      { empresas_semilla: [{ ats: "lever", ats_slug: "x" }, "", 42, null, "Valida"] },
      log,
    );

    expect(resultado.map((s) => s.nombre)).toEqual(["Valida"]);
    expect(log.warn).toHaveBeenCalledTimes(4);
    for (const llamada of log.warn.mock.calls) {
      expect(llamada[0]).toContain("[WARNING]");
    }
  });
});

describe("sembrarEmpresas", () => {
  it("inserta como aprobada una semilla con ats con conector, sin sondear", async () => {
    const { repositorio, filas } = repositorioEnMemoria();
    const sondear = vi.fn(async () => null);

    const resumen = await sembrarEmpresas({
      semillas: [
        semilla("Acme", {
          ats: "greenhouse",
          atsSlug: "acme",
          urlEmpleo: "https://boards.greenhouse.io/acme",
        }),
      ],
      repositorio,
      atsConConector: CON_CONECTOR,
      sondear,
      log: loggerFalso(),
    });

    expect(sondear).not.toHaveBeenCalled();
    expect(filas).toEqual([
      {
        nombre: "Acme",
        estado: "aprobada",
        ats: "greenhouse",
        atsSlug: "acme",
        urlEmpleo: "https://boards.greenhouse.io/acme",
      },
    ]);
    expect(resumen).toMatchObject({ aprobadas: 1, candidatas: 0, existentes: 0, errores: 0 });
  });

  it("inserta como candidata con aviso 'sin conector' si el ats no tiene conector", async () => {
    const { repositorio, filas } = repositorioEnMemoria();
    const log = loggerFalso();

    const resumen = await sembrarEmpresas({
      semillas: [semilla("Rara", { ats: "workable", atsSlug: "rara" })],
      repositorio,
      atsConConector: CON_CONECTOR,
      sondear: vi.fn(async () => null),
      log,
    });

    expect(filas[0]).toMatchObject({
      nombre: "Rara",
      estado: "candidata",
      ats: "workable",
      atsSlug: "rara",
    });
    expect(log.warn).toHaveBeenCalledTimes(1);
    const mensaje = log.warn.mock.calls[0]?.[0] ?? "";
    expect(mensaje).toContain("[WARNING]");
    expect(mensaje).toContain("Rara");
    expect(mensaje).toContain("sin conector");
    expect(resumen).toMatchObject({ aprobadas: 0, candidatas: 1, avisos: 1 });
  });

  it("sin ats sondea con slugsCandidatos y guarda candidata con el resultado del sondeo", async () => {
    const { repositorio, filas } = repositorioEnMemoria();
    const sondear = vi.fn<(slugs: readonly string[]) => Promise<AtsEncontrado | null>>(async () => ({
      ats: "lever",
      slug: "nimbus-ejemplo",
      urlEmpleo: "https://jobs.lever.co/nimbus-ejemplo",
    }));

    const resumen = await sembrarEmpresas({
      semillas: [semilla("Nimbus Ejemplo S.L.")],
      repositorio,
      atsConConector: CON_CONECTOR,
      sondear,
      log: loggerFalso(),
    });

    expect(sondear).toHaveBeenCalledTimes(1);
    expect(sondear).toHaveBeenCalledWith(["nimbus-ejemplo", "nimbusejemplo"]);
    expect(filas).toEqual([
      {
        nombre: "Nimbus Ejemplo S.L.",
        estado: "candidata",
        ats: "lever",
        atsSlug: "nimbus-ejemplo",
        urlEmpleo: "https://jobs.lever.co/nimbus-ejemplo",
      },
    ]);
    expect(resumen).toMatchObject({ candidatas: 1, candidatasConAts: 1, aprobadas: 0 });
  });

  it("si el sondeo no encuentra nada guarda candidata sin ats, conserva la url y avisa", async () => {
    const { repositorio, filas } = repositorioEnMemoria();
    const log = loggerFalso();

    const resumen = await sembrarEmpresas({
      semillas: [
        semilla("Sin Rastro", { urlEmpleo: "https://empleo.example.invalid/" }),
        semilla("Otra Sin Rastro"),
      ],
      repositorio,
      atsConConector: CON_CONECTOR,
      sondear: vi.fn(async () => null),
      log,
    });

    expect(filas).toEqual([
      {
        nombre: "Sin Rastro",
        estado: "candidata",
        ats: null,
        atsSlug: null,
        urlEmpleo: "https://empleo.example.invalid/",
      },
      {
        nombre: "Otra Sin Rastro",
        estado: "candidata",
        ats: null,
        atsSlug: null,
        urlEmpleo: null,
      },
    ]);
    expect(log.warn).toHaveBeenCalledTimes(2);
    expect(log.warn.mock.calls[0]?.[0]).toContain("[WARNING]");
    expect(log.warn.mock.calls[0]?.[0]).toContain("Sin Rastro");
    expect(resumen).toMatchObject({ candidatas: 2, candidatasConAts: 0, avisos: 2 });
  });

  it("omite semillas ya existentes por nombre normalizado, sin insertar ni sondear", async () => {
    const { repositorio, filas } = repositorioEnMemoria(["bbva", "Airbus"]);
    const sondear = vi.fn(async () => null);

    const resumen = await sembrarEmpresas({
      semillas: [
        semilla("BBVA"),
        semilla("Airbus S.A."),
        semilla("Acme", { ats: "lever", atsSlug: "acme" }),
      ],
      repositorio,
      atsConConector: CON_CONECTOR,
      sondear,
      log: loggerFalso(),
    });

    expect(sondear).not.toHaveBeenCalled();
    expect(filas.map((f) => f.nombre)).toEqual(["Acme"]);
    expect(resumen).toMatchObject({ existentes: 2, aprobadas: 1 });
  });

  it("evita duplicados dentro de la propia lista de semillas", async () => {
    const { repositorio, filas } = repositorioEnMemoria();

    const resumen = await sembrarEmpresas({
      semillas: [
        semilla("Acme", { ats: "lever", atsSlug: "acme" }),
        semilla("ACME S.L.", { ats: "lever", atsSlug: "acme-2" }),
      ],
      repositorio,
      atsConConector: CON_CONECTOR,
      sondear: vi.fn(async () => null),
      log: loggerFalso(),
    });

    expect(filas).toHaveLength(1);
    expect(resumen).toMatchObject({ aprobadas: 1, existentes: 1 });
  });

  it("cuenta como existente si insertarEmpresa devuelve false (conflicto ats+slug)", async () => {
    const { repositorio, filas } = repositorioEnMemoria();

    const resumen = await sembrarEmpresas({
      semillas: [
        semilla("Acme Uno", { ats: "lever", atsSlug: "acme" }),
        semilla("Acme Dos", { ats: "lever", atsSlug: "acme" }),
      ],
      repositorio,
      atsConConector: CON_CONECTOR,
      sondear: vi.fn(async () => null),
      log: loggerFalso(),
    });

    expect(filas).toHaveLength(1);
    expect(resumen).toMatchObject({ aprobadas: 1, existentes: 1, candidatas: 0 });
  });

  it("un error de sondear se registra, cuenta en errores y continua con las demas", async () => {
    const { repositorio, filas } = repositorioEnMemoria();
    const log = loggerFalso();
    const sondear = vi.fn<(slugs: readonly string[]) => Promise<AtsEncontrado | null>>(async () => {
      throw new Error("fallo de red");
    });

    const resumen = await sembrarEmpresas({
      semillas: [semilla("Falla"), semilla("Acme", { ats: "ashby", atsSlug: "acme" })],
      repositorio,
      atsConConector: CON_CONECTOR,
      sondear,
      log,
    });

    expect(filas.map((f) => f.nombre)).toEqual(["Acme"]);
    expect(resumen.errores).toBe(1);
    expect(resumen.aprobadas).toBe(1);
    const mensajes = [...log.warn.mock.calls, ...log.error.mock.calls].map((c) => c[0]);
    expect(mensajes.some((m) => /^\[(WARNING|ERROR)\]/.test(m) && m.includes("Falla"))).toBe(true);
  });

  it("un error de insertarEmpresa se registra, cuenta en errores y continua", async () => {
    const log = loggerFalso();
    const insertadas: string[] = [];
    const repositorio: RepositorioSemillas = {
      listarNombresEmpresas: vi.fn(async () => []),
      insertarEmpresa: vi.fn(async (e: EmpresaSemillaNueva) => {
        if (e.nombre === "Rota") {
          throw new Error("conexion perdida");
        }
        insertadas.push(e.nombre);
        return true;
      }),
    };

    const resumen = await sembrarEmpresas({
      semillas: [
        semilla("Rota", { ats: "lever", atsSlug: "rota" }),
        semilla("Buena", { ats: "lever", atsSlug: "buena" }),
      ],
      repositorio,
      atsConConector: CON_CONECTOR,
      sondear: vi.fn(async () => null),
      log,
    });

    expect(insertadas).toEqual(["Buena"]);
    expect(resumen.errores).toBe(1);
    expect(resumen.aprobadas).toBe(1);
    const mensajes = [...log.warn.mock.calls, ...log.error.mock.calls].map((c) => c[0]);
    expect(mensajes.some((m) => /^\[(WARNING|ERROR)\]/.test(m))).toBe(true);
  });

  it("no actualiza ni inserta nada con una lista vacia", async () => {
    const { repositorio } = repositorioEnMemoria(["Acme"]);

    const resumen = await sembrarEmpresas({
      semillas: [],
      repositorio,
      atsConConector: CON_CONECTOR,
      sondear: vi.fn(async () => null),
      log: loggerFalso(),
    });

    expect(repositorio.insertarEmpresa).not.toHaveBeenCalled();
    expect(resumen).toEqual({
      existentes: 0,
      aprobadas: 0,
      candidatas: 0,
      candidatasConAts: 0,
      completadas: 0,
      avisos: 0,
      errores: 0,
    });
  });
});

describe("sembrarEmpresas: completar ATS de filas existentes sin ATS", () => {
  it("completa ats, ats_slug y url_empleo de una fila sin ATS y no inserta ni sondea", async () => {
    const { repositorio, filas, llamadasCompletar } = repositorioEnMemoria([], [
      { id: 7, nombre: "Acme", estado: "candidata" },
    ]);
    const sondear = vi.fn(async () => null);

    const resumen = await sembrarEmpresas({
      semillas: [
        semilla("ACME S.L.", {
          ats: "greenhouse",
          atsSlug: "acme",
          urlEmpleo: "https://boards.greenhouse.io/acme",
        }),
      ],
      repositorio,
      atsConConector: CON_CONECTOR,
      sondear,
      log: loggerFalso(),
    });

    expect(llamadasCompletar).toEqual([
      {
        id: 7,
        datos: {
          ats: "greenhouse",
          atsSlug: "acme",
          urlEmpleo: "https://boards.greenhouse.io/acme",
          estado: "aprobada",
        },
      },
    ]);
    expect(repositorio.insertarEmpresa).not.toHaveBeenCalled();
    expect(sondear).not.toHaveBeenCalled();
    expect(filas).toEqual([]);
    expect(resumen).toMatchObject({ completadas: 1, existentes: 0, aprobadas: 0, errores: 0 });
  });

  it("candidata con ATS sin conector completa el ATS pero no cambia el estado", async () => {
    const { repositorio, llamadasCompletar } = repositorioEnMemoria([], [
      { id: 8, nombre: "Rara", estado: "candidata" },
    ]);

    const resumen = await sembrarEmpresas({
      semillas: [semilla("Rara", { ats: "workable", atsSlug: "rara" })],
      repositorio,
      atsConConector: CON_CONECTOR,
      sondear: vi.fn(async () => null),
      log: loggerFalso(),
    });

    expect(llamadasCompletar).toEqual([
      {
        id: 8,
        datos: { ats: "workable", atsSlug: "rara", urlEmpleo: null, estado: null },
      },
    ]);
    expect(resumen).toMatchObject({ completadas: 1, existentes: 0 });
  });

  it.each(["descartada", "aprobada"] as const)(
    "una fila %s nunca cambia de estado al completar su ATS",
    async (estado) => {
      const { repositorio, llamadasCompletar } = repositorioEnMemoria([], [
        { id: 3, nombre: "Fija", estado },
      ]);

      const resumen = await sembrarEmpresas({
        semillas: [semilla("Fija", { ats: "greenhouse", atsSlug: "fija" })],
        repositorio,
        atsConConector: CON_CONECTOR,
        sondear: vi.fn(async () => null),
        log: loggerFalso(),
      });

      expect(llamadasCompletar).toHaveLength(1);
      expect(llamadasCompletar[0]?.datos).toMatchObject({
        ats: "greenhouse",
        atsSlug: "fija",
        estado: null,
      });
      expect(resumen).toMatchObject({ completadas: 1, aprobadas: 0 });
    },
  );

  it("una fila que ya tiene ATS no se toca aunque la semilla traiga otro ATS", async () => {
    const { repositorio, llamadasCompletar } = repositorioEnMemoria(["Acme"]);

    const resumen = await sembrarEmpresas({
      semillas: [semilla("Acme", { ats: "lever", atsSlug: "acme" })],
      repositorio,
      atsConConector: CON_CONECTOR,
      sondear: vi.fn(async () => null),
      log: loggerFalso(),
    });

    expect(repositorio.completarAts).not.toHaveBeenCalled();
    expect(llamadasCompletar).toEqual([]);
    expect(resumen).toMatchObject({ existentes: 1, completadas: 0 });
  });

  it("una semilla sin ATS no completa una fila sin ATS existente", async () => {
    const { repositorio, llamadasCompletar } = repositorioEnMemoria([], [
      { id: 9, nombre: "Acme", estado: "candidata" },
    ]);

    const resumen = await sembrarEmpresas({
      semillas: [semilla("Acme", { urlEmpleo: "https://empleo.example.invalid/acme" })],
      repositorio,
      atsConConector: CON_CONECTOR,
      sondear: vi.fn(async () => null),
      log: loggerFalso(),
    });

    expect(repositorio.completarAts).not.toHaveBeenCalled();
    expect(llamadasCompletar).toEqual([]);
    expect(resumen).toMatchObject({ existentes: 1, completadas: 0 });
  });

  it("un conflicto de ats+slug (false) avisa con [WARNING], cuenta como existente y continua", async () => {
    const { repositorio, llamadasCompletar } = repositorioEnMemoria(
      [],
      [
        { id: 1, nombre: "Acme Uno", estado: "candidata" },
        { id: 2, nombre: "Beta", estado: "candidata" },
      ],
      { idsEnConflicto: [1] },
    );
    const log = loggerFalso();

    const resumen = await sembrarEmpresas({
      semillas: [
        semilla("Acme Uno", { ats: "lever", atsSlug: "duplicado" }),
        semilla("Beta", { ats: "lever", atsSlug: "beta" }),
      ],
      repositorio,
      atsConConector: CON_CONECTOR,
      sondear: vi.fn(async () => null),
      log,
    });

    expect(llamadasCompletar.map((l) => l.id)).toEqual([1, 2]);
    expect(log.warn).toHaveBeenCalledTimes(1);
    const mensaje = log.warn.mock.calls[0]?.[0] ?? "";
    expect(mensaje).toContain("[WARNING]");
    expect(mensaje).toContain("Acme Uno");
    expect(log.error).not.toHaveBeenCalled();
    expect(resumen).toMatchObject({ completadas: 1, existentes: 1, avisos: 1, errores: 0 });
  });

  it("si completarAts lanza, registra [ERROR], cuenta en errores y continua con las demas", async () => {
    const { repositorio, llamadasCompletar } = repositorioEnMemoria(
      [],
      [
        { id: 1, nombre: "Falla", estado: "candidata" },
        { id: 2, nombre: "Beta", estado: "candidata" },
      ],
      { idsQueLanzan: [1] },
    );
    const log = loggerFalso();

    const resumen = await sembrarEmpresas({
      semillas: [
        semilla("Falla", { ats: "lever", atsSlug: "falla" }),
        semilla("Beta", { ats: "lever", atsSlug: "beta" }),
      ],
      repositorio,
      atsConConector: CON_CONECTOR,
      sondear: vi.fn(async () => null),
      log,
    });

    expect(llamadasCompletar.map((l) => l.id)).toEqual([1, 2]);
    expect(log.error).toHaveBeenCalledTimes(1);
    const mensaje = log.error.mock.calls[0]?.[0] ?? "";
    expect(mensaje).toContain("[ERROR]");
    expect(mensaje).toContain("Falla");
    expect(resumen).toMatchObject({ completadas: 1, errores: 1 });
  });

  it("el resumen y el log final incluyen las completadas", async () => {
    const { repositorio } = repositorioEnMemoria([], [{ id: 4, nombre: "Acme", estado: "candidata" }]);
    const log = loggerFalso();

    const resumen = await sembrarEmpresas({
      semillas: [semilla("Acme", { ats: "ashby", atsSlug: "acme" })],
      repositorio,
      atsConConector: CON_CONECTOR,
      sondear: vi.fn(async () => null),
      log,
    });

    expect(resumen.completadas).toBe(1);
    expect(log.info).toHaveBeenCalledTimes(1);
    const mensaje = log.info.mock.calls[0]?.[0] ?? "";
    expect(mensaje).toContain("[INFO] Siembra de empresas");
    expect(mensaje).toContain("1 completadas");
  });
});
