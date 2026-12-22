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

    expect(deps.contarNuevasDesde).toHaveBeenCalledWith(new Date(AHORA.getTime() - HORA_MS));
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
