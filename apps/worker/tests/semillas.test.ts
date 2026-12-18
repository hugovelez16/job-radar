import { describe, it, expect, vi } from "vitest";
import {
  leerSemillas,
  sembrarEmpresas,
  type EmpresaSemillaNueva,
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

/** Repositorio en memoria con conflicto en (ats, ats_slug) cuando ats no es nulo. */
function repositorioEnMemoria(nombres: string[] = []) {
  const filas: EmpresaSemillaNueva[] = [];
  const repositorio: RepositorioSemillas = {
    listarNombresEmpresas: vi.fn(async () => [...nombres]),
    insertarEmpresa: vi.fn(async (e: EmpresaSemillaNueva) => {
      if (e.ats !== null && filas.some((f) => f.ats === e.ats && f.atsSlug === e.atsSlug)) {
        return false;
      }
      filas.push(e);
      return true;
    }),
  };
  return { repositorio, filas };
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
      avisos: 0,
      errores: 0,
    });
  });
});
