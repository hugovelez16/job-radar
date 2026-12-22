import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { DatosRegistroIncidencia } from "../src/incidencias/emisor.js";
import { crearRegistroConFrenos, leerFrenos, type DepsFrenos } from "../src/incidencias/frenos.js";
import { AHORA, HORA_MS, incidencia } from "./helpers/incidencias.js";

const VENTANA_MS = 24 * HORA_MS;
const MAXIMO = 3;

const datos: DatosRegistroIncidencia = {
  componente: `componente-${randomUUID()}`,
  tipo: "pasada_error",
  codigo: null,
  mensaje: "Fallo de prueba",
  ahora: AHORA,
  paquete: {} as DatosRegistroIncidencia["paquete"],
};

function montar(opciones: { nueva?: boolean; regresion?: boolean; total?: number } = {}) {
  const orden: string[] = [];
  const fila = incidencia({ id: 42, componente: datos.componente });
  const deps = {
    registrar: vi.fn<DepsFrenos["registrar"]>(async () => {
      orden.push("registrar");
      return { incidencia: fila, nueva: opciones.nueva ?? true };
    }),
    hayArregloEnObservacion: vi.fn<DepsFrenos["hayArregloEnObservacion"]>(async () => {
      orden.push("regresion");
      return opciones.regresion ?? false;
    }),
    apagarAgente: vi.fn<DepsFrenos["apagarAgente"]>(async () => true),
    contarNuevasDesde: vi.fn<DepsFrenos["contarNuevasDesde"]>(async () => {
      orden.push("contar");
      return opciones.total ?? 1;
    }),
    agrupar: vi.fn<DepsFrenos["agrupar"]>(async () => undefined),
    log: { warn: vi.fn<(mensaje: string) => void>() },
    maxNuevosHora: MAXIMO,
    ventanaObservacionMs: VENTANA_MS,
  };
  return { deps, orden, registrar: crearRegistroConFrenos(deps) };
}

describe("crearRegistroConFrenos: registro", () => {
  it("registra con los datos recibidos antes de evaluar los frenos", async () => {
    const { deps, orden, registrar } = montar();

    await registrar(datos);

    expect(deps.registrar).toHaveBeenCalledWith(datos);
    expect(orden[0]).toBe("registrar");
  });

  it("una incidencia repetida no evalua ningun freno", async () => {
    const { deps, registrar } = montar({ nueva: false, regresion: true, total: 99 });

    await registrar(datos);

    expect(deps.hayArregloEnObservacion).not.toHaveBeenCalled();
    expect(deps.apagarAgente).not.toHaveBeenCalled();
    expect(deps.contarNuevasDesde).not.toHaveBeenCalled();
    expect(deps.agrupar).not.toHaveBeenCalled();
  });

  it("si el registro falla rechaza y no evalua los frenos", async () => {
    const { deps, registrar } = montar();
    const fallo = new Error("fallo de registro");
    deps.registrar.mockRejectedValueOnce(fallo);

    await expect(registrar(datos)).rejects.toBe(fallo);

    expect(deps.hayArregloEnObservacion).not.toHaveBeenCalled();
    expect(deps.contarNuevasDesde).not.toHaveBeenCalled();
  });
});

describe("crearRegistroConFrenos: freno por regresion", () => {
  it("consulta el mismo componente dentro de la ventana excluyendo la nueva", async () => {
    const { deps, registrar } = montar();

    await registrar(datos);

    expect(deps.hayArregloEnObservacion).toHaveBeenCalledWith({
      componente: datos.componente,
      desde: new Date(AHORA.getTime() - VENTANA_MS),
      hasta: AHORA,
      excluirId: 42,
    });
  });

  it("sin arreglo en observacion no apaga el agente", async () => {
    const { deps, registrar } = montar({ regresion: false });

    await registrar(datos);

    expect(deps.apagarAgente).not.toHaveBeenCalled();
  });

  it("con un arreglo en observacion apaga el agente sobre la incidencia nueva", async () => {
    const { deps, registrar } = montar({ regresion: true });

    await registrar(datos);

    expect(deps.apagarAgente).toHaveBeenCalledTimes(1);
    const llamada = deps.apagarAgente.mock.calls[0]![0];
    expect(llamada.incidenciaId).toBe(42);
    expect(llamada.ahora).toEqual(AHORA);
    expect(llamada.texto.length).toBeGreaterThan(0);
    expect(llamada.texto.length).toBeLessThanOrEqual(500);
  });
});

describe("crearRegistroConFrenos: tope de nuevas por hora", () => {
  it("cuenta las incidencias nuevas de la ultima hora", async () => {
    const { deps, registrar } = montar();

    await registrar(datos);

    expect(deps.contarNuevasDesde).toHaveBeenCalledWith(
      new Date(AHORA.getTime() - HORA_MS),
      AHORA,
    );
  });

  it.each([1, MAXIMO])("con %i nuevas (no supera el maximo) no agrupa", async (total) => {
    const { deps, registrar } = montar({ total });

    await registrar(datos);

    expect(deps.agrupar).not.toHaveBeenCalled();
  });

  it("al superar el maximo agrupa la incidencia nueva", async () => {
    const { deps, registrar } = montar({ total: MAXIMO + 1 });

    await registrar(datos);

    expect(deps.agrupar).toHaveBeenCalledTimes(1);
    expect(deps.agrupar).toHaveBeenCalledWith({ id: 42, ahora: AHORA });
  });

  it("los dos frenos actuan a la vez sobre la misma incidencia", async () => {
    const { deps, registrar } = montar({ regresion: true, total: MAXIMO + 1 });

    await registrar(datos);

    expect(deps.apagarAgente).toHaveBeenCalledTimes(1);
    expect(deps.agrupar).toHaveBeenCalledTimes(1);
  });
});

describe("crearRegistroConFrenos: fallos independientes", () => {
  it.each(["hayArregloEnObservacion", "apagarAgente"] as const)(
    "si falla %s se aplica igualmente el tope por hora y rechaza",
    async (dependencia) => {
      const { deps, registrar } = montar({ regresion: true, total: MAXIMO + 1 });
      const fallo = new Error("fallo del freno de regresion");
      deps[dependencia].mockRejectedValueOnce(fallo);

      await expect(registrar(datos)).rejects.toThrow();

      expect(deps.agrupar).toHaveBeenCalledWith({ id: 42, ahora: AHORA });
    },
  );

  it.each(["contarNuevasDesde", "agrupar"] as const)(
    "si falla %s se aplica igualmente la regresion y rechaza",
    async (dependencia) => {
      const { deps, registrar } = montar({ regresion: true, total: MAXIMO + 1 });
      deps[dependencia].mockRejectedValueOnce(new Error("fallo del tope"));

      await expect(registrar(datos)).rejects.toThrow();

      expect(deps.apagarAgente).toHaveBeenCalledTimes(1);
    },
  );
});

describe("crearRegistroConFrenos: reintento de frenos fallidos", () => {
  const fila = incidencia({ id: 42, componente: datos.componente });
  const fallo = () => new Error("fallo del freno");
  const otraHora = new Date(AHORA.getTime() + HORA_MS);

  it("si frenarRegresion falla la llamada rechaza y la siguiente reintenta con los datos originales", async () => {
    const { deps, registrar } = montar({ regresion: true });
    const error = fallo();
    deps.apagarAgente.mockRejectedValueOnce(error);
    await expect(registrar(datos)).rejects.toBe(error);
    deps.registrar.mockResolvedValueOnce({ incidencia: fila, nueva: false });

    await registrar({ ...datos, ahora: otraHora });

    expect(deps.hayArregloEnObservacion).toHaveBeenLastCalledWith({
      componente: datos.componente,
      desde: new Date(AHORA.getTime() - VENTANA_MS),
      hasta: AHORA,
      excluirId: 42,
    });
    expect(deps.apagarAgente).toHaveBeenCalledTimes(2);
    expect(deps.apagarAgente).toHaveBeenLastCalledWith({
      incidenciaId: 42,
      texto: expect.any(String),
      ahora: AHORA,
    });
  });

  it("si frenarTope falla la llamada rechaza y la siguiente reintenta con id y ahora originales", async () => {
    const { deps, registrar } = montar({ total: MAXIMO + 1 });
    const error = fallo();
    deps.agrupar.mockRejectedValueOnce(error);
    await expect(registrar(datos)).rejects.toBe(error);
    deps.registrar.mockResolvedValueOnce({ incidencia: fila, nueva: false });

    await registrar({ ...datos, ahora: otraHora });

    expect(deps.contarNuevasDesde).toHaveBeenLastCalledWith(
      new Date(AHORA.getTime() - HORA_MS),
      AHORA,
    );
    expect(deps.agrupar).toHaveBeenCalledTimes(2);
    expect(deps.agrupar).toHaveBeenLastCalledWith({ id: 42, ahora: AHORA });
  });

  it("si el reintento tiene exito no vuelve a reintentarse", async () => {
    const { deps, registrar } = montar({ regresion: true });
    deps.apagarAgente.mockRejectedValueOnce(fallo());
    await expect(registrar(datos)).rejects.toThrow();
    deps.registrar.mockResolvedValue({ incidencia: fila, nueva: false });

    await registrar(datos);
    await registrar(datos);

    expect(deps.apagarAgente).toHaveBeenCalledTimes(2);
    expect(deps.hayArregloEnObservacion).toHaveBeenCalledTimes(2);
  });

  it("si el reintento vuelve a fallar se reintenta en la siguiente llamada", async () => {
    const { deps, registrar } = montar({ regresion: true });
    deps.apagarAgente.mockRejectedValueOnce(fallo()).mockRejectedValueOnce(fallo());
    await expect(registrar(datos)).rejects.toThrow();
    deps.registrar.mockResolvedValue({ incidencia: fila, nueva: false });
    await registrar(datos).catch(() => undefined);

    await registrar(datos);

    expect(deps.apagarAgente).toHaveBeenCalledTimes(3);
    expect(deps.apagarAgente).toHaveBeenLastCalledWith({
      incidenciaId: 42,
      texto: expect.any(String),
      ahora: AHORA,
    });
  });

  it("la siguiente llamada con otra incidencia reintenta igualmente con los datos de la primera", async () => {
    const { deps, registrar } = montar({ total: MAXIMO + 1 });
    deps.agrupar.mockRejectedValueOnce(fallo());
    await expect(registrar(datos)).rejects.toThrow();
    deps.registrar.mockResolvedValueOnce({
      incidencia: incidencia({ id: 77, componente: `otro-${randomUUID()}` }),
      nueva: false,
    });

    await registrar({ ...datos, componente: `otro-${randomUUID()}`, ahora: otraHora });

    expect(deps.agrupar).toHaveBeenLastCalledWith({ id: 42, ahora: AHORA });
  });

  it.each([
    ["hayArregloEnObservacion", "regresion"],
    ["apagarAgente", "regresion"],
    ["contarNuevasDesde", "tope"],
    ["agrupar", "tope"],
  ] as const)(
    "si falla %s solo se reintenta su freno (%s), el otro no se repite",
    async (dependencia, freno) => {
      const { deps, registrar } = montar({ regresion: true, total: MAXIMO + 1 });
      deps[dependencia].mockRejectedValueOnce(fallo());
      await expect(registrar(datos)).rejects.toThrow();
      const otro = freno === "regresion" ? deps.contarNuevasDesde : deps.hayArregloEnObservacion;
      const llamadasOtro = otro.mock.calls.length;
      deps.registrar.mockResolvedValueOnce({ incidencia: fila, nueva: false });

      await registrar(datos);

      expect(otro).toHaveBeenCalledTimes(llamadasOtro);
      expect(deps[dependencia].mock.calls.length).toBeGreaterThanOrEqual(2);
    },
  );
});

describe("crearRegistroConFrenos: limite de frenos pendientes", () => {
  const fallo = () => new Error("fallo del freno");
  const MENSAJE_LIMITE =
    "[WARNING] demasiados frenos de incidencias pendientes; se descarta el mas antiguo";

  // Cada llamada nueva recibe un id distinto, empezando en 1.
  function montarNumerado(opciones: { regresion?: boolean; total?: number } = {}) {
    const montado = montar(opciones);
    let siguiente = 0;
    montado.deps.registrar.mockImplementation(async (datosRegistro) => ({
      incidencia: incidencia({ id: ++siguiente, componente: datosRegistro.componente }),
      nueva: true,
    }));
    return montado;
  }

  it("con mas de 100 pendientes descarta el mas antiguo y avisa con el mensaje fijo", async () => {
    const { deps, registrar } = montarNumerado({ regresion: true });
    deps.hayArregloEnObservacion.mockRejectedValue(fallo());
    for (let i = 0; i < 101; i++) {
      await registrar(datos).catch(() => undefined);
    }
    expect(deps.log.warn).toHaveBeenCalledTimes(1);
    expect(deps.log.warn).toHaveBeenCalledWith(MENSAJE_LIMITE);

    deps.hayArregloEnObservacion.mockClear();
    deps.hayArregloEnObservacion.mockResolvedValue(false);
    deps.registrar.mockResolvedValueOnce({
      incidencia: incidencia({ id: 999, componente: datos.componente }),
      nueva: false,
    });
    await registrar(datos);

    const excluidos = deps.hayArregloEnObservacion.mock.calls.map(([d]) => d.excluirId);
    expect(excluidos).toHaveLength(100);
    expect(excluidos).not.toContain(1);
    expect(excluidos).toContain(2);
    expect(excluidos).toContain(101);
  });

  it("con 100 pendientes no descarta ninguno ni avisa", async () => {
    const { deps, registrar } = montarNumerado({ regresion: true });
    deps.hayArregloEnObservacion.mockRejectedValue(fallo());
    for (let i = 0; i < 100; i++) {
      await registrar(datos).catch(() => undefined);
    }
    expect(deps.log.warn).not.toHaveBeenCalled();
  });

  it("los reintentos pendientes se ejecutan en serie y no en paralelo", async () => {
    const { deps, registrar } = montarNumerado({ regresion: true });
    deps.hayArregloEnObservacion.mockRejectedValue(fallo());
    for (let i = 0; i < 3; i++) {
      await registrar(datos).catch(() => undefined);
    }
    let activos = 0;
    let maximo = 0;
    deps.hayArregloEnObservacion.mockClear();
    deps.hayArregloEnObservacion.mockImplementation(async () => {
      activos++;
      maximo = Math.max(maximo, activos);
      await new Promise((resolver) => setTimeout(resolver, 1));
      activos--;
      return false;
    });
    deps.registrar.mockResolvedValueOnce({
      incidencia: incidencia({ id: 999, componente: datos.componente }),
      nueva: false,
    });

    await registrar(datos);

    expect(deps.hayArregloEnObservacion).toHaveBeenCalledTimes(3);
    expect(maximo).toBe(1);
  });
});

describe("crearRegistroConFrenos: reintento de tope con 23 h o mas", () => {
  const fallo = () => new Error("fallo del freno");
  const fila = incidencia({ id: 42, componente: datos.componente });

  it("un reintento de tope con 23 h de antiguedad se descarta sin agrupar", async () => {
    const { deps, registrar } = montar({ total: MAXIMO + 1 });
    deps.agrupar.mockRejectedValueOnce(fallo());
    await expect(registrar(datos)).rejects.toThrow();
    deps.registrar.mockResolvedValueOnce({ incidencia: fila, nueva: false });

    await registrar({ ...datos, ahora: new Date(AHORA.getTime() + 23 * HORA_MS) });

    expect(deps.agrupar).toHaveBeenCalledTimes(1);
    expect(deps.contarNuevasDesde).toHaveBeenCalledTimes(1);
  });

  it("un reintento de tope con menos de 23 h sigue reintentandose", async () => {
    const { deps, registrar } = montar({ total: MAXIMO + 1 });
    deps.agrupar.mockRejectedValueOnce(fallo());
    await expect(registrar(datos)).rejects.toThrow();
    deps.registrar.mockResolvedValueOnce({ incidencia: fila, nueva: false });

    await registrar({ ...datos, ahora: new Date(AHORA.getTime() + 22 * HORA_MS) });

    expect(deps.agrupar).toHaveBeenCalledTimes(2);
    expect(deps.agrupar).toHaveBeenLastCalledWith({ id: 42, ahora: AHORA });
  });

  it("un reintento de regresion con 23 h o mas sigue reintentandose", async () => {
    const { deps, registrar } = montar({ regresion: true });
    deps.apagarAgente.mockRejectedValueOnce(fallo());
    await expect(registrar(datos)).rejects.toThrow();
    deps.registrar.mockResolvedValueOnce({ incidencia: fila, nueva: false });

    await registrar({ ...datos, ahora: new Date(AHORA.getTime() + 23 * HORA_MS) });

    expect(deps.apagarAgente).toHaveBeenCalledTimes(2);
    expect(deps.apagarAgente).toHaveBeenLastCalledWith({
      incidenciaId: 42,
      texto: expect.any(String),
      ahora: AHORA,
    });
  });
});

describe("leerFrenos", () => {
  const leer = (env: Record<string, string>) => {
    const log = { warn: vi.fn<(mensaje: string) => void>() };
    return { frenos: leerFrenos(env, log), log };
  };

  it("por defecto son 10 nuevas por hora y 24 h de observacion, sin avisos", () => {
    const { frenos, log } = leer({});

    expect(frenos).toEqual({ maxNuevosHora: 10, ventanaObservacionMs: 24 * HORA_MS });
    expect(log.warn).not.toHaveBeenCalled();
  });

  it("admite enteros positivos", () => {
    const { frenos, log } = leer({
      INCIDENCIAS_MAX_NUEVOS_HORA: "5",
      INCIDENCIAS_VENTANA_OBSERVACION_H: "48",
    });

    expect(frenos).toEqual({ maxNuevosHora: 5, ventanaObservacionMs: 48 * HORA_MS });
    expect(log.warn).not.toHaveBeenCalled();
  });

  it("admite la ventana maxima de 72 h sin avisar", () => {
    const { frenos, log } = leer({ INCIDENCIAS_VENTANA_OBSERVACION_H: "72" });

    expect(frenos.ventanaObservacionMs).toBe(72 * HORA_MS);
    expect(log.warn).not.toHaveBeenCalled();
  });

  it("admite el tope maximo de 100 nuevas por hora sin avisar", () => {
    const { frenos, log } = leer({ INCIDENCIAS_MAX_NUEVOS_HORA: "100" });

    expect(frenos.maxNuevosHora).toBe(100);
    expect(log.warn).not.toHaveBeenCalled();
  });

  it("recorta a 100 nuevas por hora un valor mayor y avisa con el mensaje fijo", () => {
    const { frenos, log } = leer({ INCIDENCIAS_MAX_NUEVOS_HORA: "101" });

    expect(frenos.maxNuevosHora).toBe(100);
    expect(log.warn).toHaveBeenCalledWith(
      "[WARNING] INCIDENCIAS_MAX_NUEVOS_HORA supera el maximo; se usan 100",
    );
  });

  it("recorta a 72 h una ventana mayor y avisa con [WARNING]", () => {
    const { frenos, log } = leer({ INCIDENCIAS_VENTANA_OBSERVACION_H: "73" });

    expect(frenos.ventanaObservacionMs).toBe(72 * HORA_MS);
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining("[WARNING]"));
  });

  it.each(["0", "-5", "1.5", "abc"])("con %s usa los valores por defecto y avisa", (valor) => {
    const maximo = leer({ INCIDENCIAS_MAX_NUEVOS_HORA: valor });
    const ventana = leer({ INCIDENCIAS_VENTANA_OBSERVACION_H: valor });

    expect(maximo.frenos.maxNuevosHora).toBe(10);
    expect(ventana.frenos.ventanaObservacionMs).toBe(24 * HORA_MS);
    expect(maximo.log.warn).toHaveBeenCalledWith(expect.stringContaining("[WARNING]"));
    expect(ventana.log.warn).toHaveBeenCalledWith(expect.stringContaining("[WARNING]"));
  });
});
