import { describe, it, expect, vi } from "vitest";
import {
  comprobarCupo,
  crearCandado,
  esPrimerArranque,
  lanzarPasadaConCupo,
} from "../src/pasada-a-demanda.js";
import { inicioDelDia } from "../src/scheduler.js";

// 2026-12-18T10:00:00Z son las 11:00 del 18 de diciembre en Madrid (UTC+1).
const AHORA = new Date("2026-12-18T10:00:00Z");
const INICIO_ESPERADO = new Date("2026-12-17T23:00:00Z");

function loggerFalso() {
  return {
    info: vi.fn<(mensaje: string) => void>(),
    warn: vi.fn<(mensaje: string) => void>(),
    error: vi.fn<(mensaje: string) => void>(),
  };
}

function dependencias(hechas: number, maximo = 2) {
  return {
    contarEjecucionesDesde: vi.fn<(desde: Date) => Promise<number>>(async () => hechas),
    ahora: () => new Date(AHORA),
    ejecutar: vi.fn(async () => undefined),
    maximo,
    log: loggerFalso(),
  };
}

describe("comprobarCupo", () => {
  it.each([0, 1])("con %i pasadas hoy y maximo 2 permite lanzar otra", async (hechas) => {
    const deps = dependencias(hechas, 2);

    await expect(comprobarCupo(deps)).resolves.toEqual({ permitido: true, hechas });
  });

  it.each([2, 3])("con %i pasadas hoy y maximo 2 no permite lanzar", async (hechas) => {
    const deps = dependencias(hechas, 2);

    await expect(comprobarCupo(deps)).resolves.toEqual({ permitido: false, hechas });
  });

  it.each([
    [4, true],
    [5, false],
    [6, false],
  ])("con %i pasadas hoy y maximo 5 permitido es %s", async (hechas, permitido) => {
    const deps = dependencias(hechas, 5);

    await expect(comprobarCupo(deps)).resolves.toEqual({ permitido, hechas });
  });

  it("con maximo 1 una sola pasada agota el cupo", async () => {
    await expect(comprobarCupo(dependencias(0, 1))).resolves.toEqual({
      permitido: true,
      hechas: 0,
    });
    await expect(comprobarCupo(dependencias(1, 1))).resolves.toEqual({
      permitido: false,
      hechas: 1,
    });
  });

  it("cuenta desde el inicio del dia en Europe/Madrid por defecto", async () => {
    const deps = dependencias(0);

    await comprobarCupo(deps);

    expect(deps.contarEjecucionesDesde).toHaveBeenCalledTimes(1);
    expect(deps.contarEjecucionesDesde).toHaveBeenCalledWith(INICIO_ESPERADO);
    expect(inicioDelDia(AHORA)).toEqual(INICIO_ESPERADO);
  });

  it("respeta la zona indicada", async () => {
    const deps = { ...dependencias(0), zona: "UTC" };

    await comprobarCupo(deps);

    expect(deps.contarEjecucionesDesde).toHaveBeenCalledWith(new Date("2026-12-18T00:00:00Z"));
  });
});

describe("lanzarPasadaConCupo", () => {
  it.each([0, 1])("con %i pasadas hoy ejecuta una vez y devuelve 'ejecutada'", async (hechas) => {
    const deps = dependencias(hechas);

    const resultado = await lanzarPasadaConCupo(deps);

    expect(resultado).toBe("ejecutada");
    expect(deps.ejecutar).toHaveBeenCalledTimes(1);
  });

  it("con el cupo agotado no ejecuta, avisa con pasadas hechas y maximo y devuelve 'limite'", async () => {
    const deps = dependencias(2);

    const resultado = await lanzarPasadaConCupo(deps);

    expect(resultado).toBe("limite");
    expect(deps.ejecutar).not.toHaveBeenCalled();
    expect(deps.log.warn).toHaveBeenCalledTimes(1);
    const mensaje = deps.log.warn.mock.calls[0]?.[0] ?? "";
    expect(mensaje).toContain("[WARNING]");
    expect(mensaje).toContain("2");
  });

  it("el aviso incluye el numero real de pasadas hechas", async () => {
    const deps = dependencias(3, 2);

    await lanzarPasadaConCupo(deps);

    const mensaje = deps.log.warn.mock.calls[0]?.[0] ?? "";
    expect(mensaje).toContain("3");
    expect(mensaje).toContain("maximo 2");
  });

  it("el aviso cita el maximo configurado, no un numero fijo", async () => {
    const deps = dependencias(5, 5);

    const resultado = await lanzarPasadaConCupo(deps);

    expect(resultado).toBe("limite");
    expect(deps.ejecutar).not.toHaveBeenCalled();
    const mensaje = deps.log.warn.mock.calls[0]?.[0] ?? "";
    expect(mensaje).toBe("[WARNING] Pasada no lanzada: ya hay 5 pasadas hoy (maximo 5)");
  });

  it("con maximo 5 y 4 pasadas hoy ejecuta", async () => {
    const deps = dependencias(4, 5);

    await expect(lanzarPasadaConCupo(deps)).resolves.toBe("ejecutada");
    expect(deps.ejecutar).toHaveBeenCalledTimes(1);
  });

  it("propaga el error de ejecutar", async () => {
    const deps = dependencias(0);
    const error = new Error("fallo en la pasada");
    deps.ejecutar.mockRejectedValueOnce(error);

    await expect(lanzarPasadaConCupo(deps)).rejects.toBe(error);
  });

  it("comprueba el cupo desde el inicio del dia local", async () => {
    const deps = dependencias(0);

    await lanzarPasadaConCupo(deps);

    expect(deps.contarEjecucionesDesde).toHaveBeenCalledWith(INICIO_ESPERADO);
  });
});

describe("esPrimerArranque", () => {
  it("es true si no hay ninguna ejecucion registrada", async () => {
    const contar = vi.fn<(desde: Date) => Promise<number>>(async () => 0);

    await expect(esPrimerArranque(contar)).resolves.toBe(true);
  });

  it("es false si ya hay ejecuciones", async () => {
    const contar = vi.fn<(desde: Date) => Promise<number>>(async () => 1);

    await expect(esPrimerArranque(contar)).resolves.toBe(false);
  });

  it("cuenta desde new Date(0)", async () => {
    const contar = vi.fn<(desde: Date) => Promise<number>>(async () => 0);

    await esPrimerArranque(contar);

    expect(contar).toHaveBeenCalledTimes(1);
    expect(contar).toHaveBeenCalledWith(new Date(0));
  });
});

describe("crearCandado", () => {
  it("ejecuta fn y devuelve true si no hay otra en curso", async () => {
    const candado = crearCandado();
    const fn = vi.fn(async () => undefined);

    await expect(candado.enExclusiva(fn)).resolves.toBe(true);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("una segunda llamada concurrente devuelve false sin ejecutar fn", async () => {
    const candado = crearCandado();
    let terminar!: () => void;
    const primera = vi.fn(
      () =>
        new Promise<void>((resolver) => {
          terminar = resolver;
        }),
    );
    const segunda = vi.fn(async () => undefined);

    const enCurso = candado.enExclusiva(primera);
    const resultadoSegunda = await candado.enExclusiva(segunda);

    expect(resultadoSegunda).toBe(false);
    expect(segunda).not.toHaveBeenCalled();

    terminar();
    await expect(enCurso).resolves.toBe(true);
  });

  it("tras terminar vuelve a permitir una nueva ejecucion", async () => {
    const candado = crearCandado();
    const fn = vi.fn(async () => undefined);

    await candado.enExclusiva(fn);
    await expect(candado.enExclusiva(fn)).resolves.toBe(true);

    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("libera el candado si fn lanza y propaga el error", async () => {
    const candado = crearCandado();
    const error = new Error("fallo");

    await expect(
      candado.enExclusiva(async () => {
        throw error;
      }),
    ).rejects.toBe(error);

    const fn = vi.fn(async () => undefined);
    await expect(candado.enExclusiva(fn)).resolves.toBe(true);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  describe("adquirir", () => {
    it("con el candado libre devuelve una funcion liberar y bloquea hasta llamarla", () => {
      const candado = crearCandado();

      const liberar = candado.adquirir();
      expect(typeof liberar).toBe("function");
      expect(candado.adquirir()).toBeNull();

      liberar?.();
      expect(candado.adquirir()).not.toBeNull();
    });

    it("con el candado ocupado devuelve null", () => {
      const candado = crearCandado();
      candado.adquirir();

      expect(candado.adquirir()).toBeNull();
      expect(candado.adquirir()).toBeNull();
    });

    it("liberar es idempotente: una segunda llamada no libera un candado tomado despues", () => {
      const candado = crearCandado();
      const primera = candado.adquirir();
      primera?.();
      const segunda = candado.adquirir();
      expect(segunda).not.toBeNull();

      primera?.();

      expect(candado.adquirir()).toBeNull();
      segunda?.();
      expect(candado.adquirir()).not.toBeNull();
    });

    it("con una ejecucion en curso por enExclusiva devuelve null", async () => {
      const candado = crearCandado();
      let terminar!: () => void;
      const enCurso = candado.enExclusiva(
        () =>
          new Promise<void>((resolver) => {
            terminar = resolver;
          }),
      );

      expect(candado.adquirir()).toBeNull();

      terminar();
      await expect(enCurso).resolves.toBe(true);
      expect(candado.adquirir()).not.toBeNull();
    });

    it("con el candado tomado por adquirir, enExclusiva devuelve false sin ejecutar fn", async () => {
      const candado = crearCandado();
      const liberar = candado.adquirir();
      const fn = vi.fn(async () => undefined);

      await expect(candado.enExclusiva(fn)).resolves.toBe(false);
      expect(fn).not.toHaveBeenCalled();

      liberar?.();
      await expect(candado.enExclusiva(fn)).resolves.toBe(true);
    });

    it("tras liberar y una ejecucion posterior que falla, el candado queda libre", async () => {
      const candado = crearCandado();
      const liberar = candado.adquirir();

      liberar?.();
      await expect(
        candado.enExclusiva(async () => {
          throw new Error("fallo");
        }),
      ).rejects.toThrow("fallo");

      expect(candado.adquirir()).not.toBeNull();
    });
  });
});
