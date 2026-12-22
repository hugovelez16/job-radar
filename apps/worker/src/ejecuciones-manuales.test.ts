import { describe, expect, it, vi } from "vitest";
import { crearServicioEjecuciones } from "./ejecuciones-manuales.js";
import { crearCandado, type Candado } from "./pasada-a-demanda.js";

// 2026-12-18T10:00:00Z son las 11:00 del 18 de diciembre en Madrid.
const AHORA = new Date("2026-12-18T10:00:00Z");

type Dependencias = Parameters<typeof crearServicioEjecuciones>[0];

function loggerFalso() {
  return {
    info: vi.fn<(mensaje: string) => void>(),
    warn: vi.fn<(mensaje: string) => void>(),
    error: vi.fn<(mensaje: string) => void>(),
  };
}

// Promesa que el test resuelve o rechaza cuando quiere.
function diferida() {
  let resolver!: () => void;
  let rechazar!: (error: unknown) => void;
  const promesa = new Promise<void>((res, rej) => {
    resolver = res;
    rechazar = rej;
  });
  return { promesa, resolver, rechazar };
}

function dependencias(
  sobrescribir: Partial<Omit<Dependencias, "log">> = {},
): Dependencias & { log: ReturnType<typeof loggerFalso> } {
  return {
    candado: crearCandado(),
    contarEjecucionesDesde: vi.fn(async () => 0),
    ahora: () => new Date(AHORA),
    maximoPasadas: 2,
    ejecutarPasadaCompleta: vi.fn(async () => undefined),
    ejecutarPuntuarPendientes: vi.fn(async () => undefined),
    log: loggerFalso(),
    ...sobrescribir,
  };
}

// Comprueba el candado sin dejarlo tomado: enExclusiva solo ejecuta si esta libre.
async function candadoLibre(candado: Candado): Promise<boolean> {
  return candado.enExclusiva(async () => undefined);
}

describe("pasadaCompleta", () => {
  it("con candado libre y cupo disponible responde 202 sin esperar a que termine la pasada", async () => {
    const pendiente = diferida();
    const ejecutar = vi.fn(() => pendiente.promesa);
    const deps = dependencias({ ejecutarPasadaCompleta: ejecutar });
    const servicio = crearServicioEjecuciones(deps);

    const respuesta = await servicio.pasadaCompleta();

    expect(respuesta).toEqual({ estado: 202, cuerpo: { resultado: "lanzada" } });
    await vi.waitFor(() => {
      expect(ejecutar).toHaveBeenCalledTimes(1);
    });
    expect(await candadoLibre(deps.candado)).toBe(false);

    pendiente.resolver();

    await vi.waitFor(async () => {
      expect(await candadoLibre(deps.candado)).toBe(true);
    });
  });

  it("la ejecucion en segundo plano pasa por el cupo: consulta el inicio del dia local", async () => {
    const deps = dependencias();
    const servicio = crearServicioEjecuciones(deps);

    await servicio.pasadaCompleta();

    await vi.waitFor(() => {
      expect(deps.ejecutarPasadaCompleta).toHaveBeenCalledTimes(1);
    });
    expect(deps.contarEjecucionesDesde).toHaveBeenCalledWith(new Date("2026-12-17T23:00:00Z"));
  });

  it("tras terminar una pasada, una nueva peticion vuelve a responder 202", async () => {
    const deps = dependencias();
    const servicio = crearServicioEjecuciones(deps);

    await expect(servicio.pasadaCompleta()).resolves.toMatchObject({ estado: 202 });
    await vi.waitFor(async () => {
      expect(await candadoLibre(deps.candado)).toBe(true);
    });

    await expect(servicio.pasadaCompleta()).resolves.toEqual({
      estado: 202,
      cuerpo: { resultado: "lanzada" },
    });
    await vi.waitFor(() => {
      expect(deps.ejecutarPasadaCompleta).toHaveBeenCalledTimes(2);
    });
  });

  it("si la pasada falla, la respuesta ya enviada no cambia, se registra sin el mensaje y libera el candado", async () => {
    const error = new Error("detalle-interno-no-registrar");
    error.name = "FalloPasada";
    const deps = dependencias({
      ejecutarPasadaCompleta: vi.fn(async () => {
        throw error;
      }),
    });
    const servicio = crearServicioEjecuciones(deps);

    const respuesta = await servicio.pasadaCompleta();

    expect(respuesta).toEqual({ estado: 202, cuerpo: { resultado: "lanzada" } });
    await vi.waitFor(() => {
      expect(deps.log.error).toHaveBeenCalledTimes(1);
    });
    const mensaje = deps.log.error.mock.calls[0]?.[0] ?? "";
    expect(mensaje).toContain("FalloPasada");
    expect(mensaje).not.toContain("detalle-interno-no-registrar");
    await vi.waitFor(async () => {
      expect(await candadoLibre(deps.candado)).toBe(true);
    });
  });

  it("con el cupo agotado responde 429 con hechas y maximo, no ejecuta y deja el candado libre", async () => {
    const deps = dependencias({
      maximoPasadas: 5,
      contarEjecucionesDesde: vi.fn(async () => 5),
    });
    const servicio = crearServicioEjecuciones(deps);

    const respuesta = await servicio.pasadaCompleta();

    expect(respuesta).toEqual({
      estado: 429,
      cuerpo: { resultado: "limite", hechas: 5, maximo: 5 },
    });
    expect(deps.ejecutarPasadaCompleta).not.toHaveBeenCalled();
    expect(await candadoLibre(deps.candado)).toBe(true);
  });

  it("con maximo 5 y 4 pasadas hoy responde 202 y ejecuta la pasada", async () => {
    const deps = dependencias({
      maximoPasadas: 5,
      contarEjecucionesDesde: vi.fn(async () => 4),
    });
    const servicio = crearServicioEjecuciones(deps);

    await expect(servicio.pasadaCompleta()).resolves.toEqual({
      estado: 202,
      cuerpo: { resultado: "lanzada" },
    });
    await vi.waitFor(() => {
      expect(deps.ejecutarPasadaCompleta).toHaveBeenCalledTimes(1);
    });
  });

  it("con maximo 5 y 2 pasadas hoy no informa de limite", async () => {
    const deps = dependencias({
      maximoPasadas: 5,
      contarEjecucionesDesde: vi.fn(async () => 2),
    });
    const servicio = crearServicioEjecuciones(deps);

    const respuesta = await servicio.pasadaCompleta();

    expect(respuesta.estado).toBe(202);
    expect(respuesta.cuerpo).not.toHaveProperty("maximo");
  });

  it("con mas pasadas que el maximo informa del numero real de hechas y del maximo configurado", async () => {
    const deps = dependencias({
      maximoPasadas: 5,
      contarEjecucionesDesde: vi.fn(async () => 7),
    });
    const servicio = crearServicioEjecuciones(deps);

    await expect(servicio.pasadaCompleta()).resolves.toEqual({
      estado: 429,
      cuerpo: { resultado: "limite", hechas: 7, maximo: 5 },
    });
  });

  it("con el candado tomado por adquirir responde 409 en_curso sin ejecutar ni consultar el cupo", async () => {
    const deps = dependencias();
    const liberarOtra = deps.candado.adquirir();
    expect(liberarOtra).not.toBeNull();
    const servicio = crearServicioEjecuciones(deps);

    const respuesta = await servicio.pasadaCompleta();

    expect(respuesta).toEqual({ estado: 409, cuerpo: { resultado: "en_curso" } });
    expect(deps.contarEjecucionesDesde).not.toHaveBeenCalled();
    expect(deps.ejecutarPasadaCompleta).not.toHaveBeenCalled();
  });

  it("con otra ejecucion en curso por enExclusiva responde 409 en_curso", async () => {
    const pendiente = diferida();
    const deps = dependencias();
    const enCurso = deps.candado.enExclusiva(() => pendiente.promesa);
    const servicio = crearServicioEjecuciones(deps);

    await expect(servicio.pasadaCompleta()).resolves.toEqual({
      estado: 409,
      cuerpo: { resultado: "en_curso" },
    });
    expect(deps.ejecutarPasadaCompleta).not.toHaveBeenCalled();

    pendiente.resolver();
    await enCurso;
  });

  it("un fallo al consultar el cupo responde 500 error, no ejecuta y libera el candado", async () => {
    const deps = dependencias({
      contarEjecucionesDesde: vi.fn(async () => {
        throw new Error("conexion caida");
      }),
    });
    const servicio = crearServicioEjecuciones(deps);

    const respuesta = await servicio.pasadaCompleta();

    expect(respuesta).toEqual({ estado: 500, cuerpo: { resultado: "error" } });
    expect(deps.ejecutarPasadaCompleta).not.toHaveBeenCalled();
    expect(await candadoLibre(deps.candado)).toBe(true);
  });
});

describe("puntuarPendientes", () => {
  it("con candado libre responde 202 lanzada y ejecuta en segundo plano con el mismo candado", async () => {
    const pendiente = diferida();
    const ejecutar = vi.fn(() => pendiente.promesa);
    const deps = dependencias({ ejecutarPuntuarPendientes: ejecutar });
    const servicio = crearServicioEjecuciones(deps);

    const respuesta = await servicio.puntuarPendientes();

    expect(respuesta).toEqual({ estado: 202, cuerpo: { resultado: "lanzada" } });
    await vi.waitFor(() => {
      expect(ejecutar).toHaveBeenCalledTimes(1);
    });
    expect(await candadoLibre(deps.candado)).toBe(false);

    pendiente.resolver();
    await vi.waitFor(async () => {
      expect(await candadoLibre(deps.candado)).toBe(true);
    });
  });

  it("no consulta el cupo y funciona aunque el cupo de pasadas este agotado", async () => {
    const deps = dependencias({
      maximoPasadas: 2,
      contarEjecucionesDesde: vi.fn(async () => 5),
    });
    const servicio = crearServicioEjecuciones(deps);

    await expect(servicio.puntuarPendientes()).resolves.toEqual({
      estado: 202,
      cuerpo: { resultado: "lanzada" },
    });

    await vi.waitFor(() => {
      expect(deps.ejecutarPuntuarPendientes).toHaveBeenCalledTimes(1);
    });
    expect(deps.contarEjecucionesDesde).not.toHaveBeenCalled();
  });

  it("con el candado tomado responde 409 en_curso sin ejecutar", async () => {
    const deps = dependencias();
    deps.candado.adquirir();
    const servicio = crearServicioEjecuciones(deps);

    await expect(servicio.puntuarPendientes()).resolves.toEqual({
      estado: 409,
      cuerpo: { resultado: "en_curso" },
    });
    expect(deps.ejecutarPuntuarPendientes).not.toHaveBeenCalled();
  });

  it("mientras puntuar pendientes corre, pasada completa responde 409 en_curso", async () => {
    const pendiente = diferida();
    const deps = dependencias({ ejecutarPuntuarPendientes: vi.fn(() => pendiente.promesa) });
    const servicio = crearServicioEjecuciones(deps);
    await servicio.puntuarPendientes();

    await expect(servicio.pasadaCompleta()).resolves.toEqual({
      estado: 409,
      cuerpo: { resultado: "en_curso" },
    });
    expect(deps.contarEjecucionesDesde).not.toHaveBeenCalled();
    expect(deps.ejecutarPasadaCompleta).not.toHaveBeenCalled();

    pendiente.resolver();
  });

  it("mientras una pasada completa corre, puntuar pendientes responde 409 en_curso", async () => {
    const pendiente = diferida();
    const deps = dependencias({ ejecutarPasadaCompleta: vi.fn(() => pendiente.promesa) });
    const servicio = crearServicioEjecuciones(deps);
    await servicio.pasadaCompleta();
    await vi.waitFor(() => {
      expect(deps.ejecutarPasadaCompleta).toHaveBeenCalledTimes(1);
    });

    await expect(servicio.puntuarPendientes()).resolves.toEqual({
      estado: 409,
      cuerpo: { resultado: "en_curso" },
    });
    expect(deps.ejecutarPuntuarPendientes).not.toHaveBeenCalled();

    pendiente.resolver();
  });

  it("sin ejecutor disponible responde 503 no_disponible sin tomar el candado", async () => {
    const deps = dependencias({ ejecutarPuntuarPendientes: null });
    const servicio = crearServicioEjecuciones(deps);

    const respuesta = await servicio.puntuarPendientes();

    expect(respuesta).toEqual({ estado: 503, cuerpo: { resultado: "no_disponible" } });
    expect(deps.contarEjecucionesDesde).not.toHaveBeenCalled();
    expect(await candadoLibre(deps.candado)).toBe(true);
  });

  it("si la puntuacion falla, la respuesta no cambia, se registra sin el mensaje y libera el candado", async () => {
    const error = new Error("texto-de-oferta-no-registrar");
    error.name = "FalloPuntuacion";
    const deps = dependencias({
      ejecutarPuntuarPendientes: vi.fn(async () => {
        throw error;
      }),
    });
    const servicio = crearServicioEjecuciones(deps);

    await expect(servicio.puntuarPendientes()).resolves.toEqual({
      estado: 202,
      cuerpo: { resultado: "lanzada" },
    });
    await vi.waitFor(() => {
      expect(deps.log.error).toHaveBeenCalledTimes(1);
    });
    const mensaje = deps.log.error.mock.calls[0]?.[0] ?? "";
    expect(mensaje).toContain("FalloPuntuacion");
    expect(mensaje).not.toContain("texto-de-oferta-no-registrar");
    await vi.waitFor(async () => {
      expect(await candadoLibre(deps.candado)).toBe(true);
    });
  });
});
