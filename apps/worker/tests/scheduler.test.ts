import { describe, it, expect, vi } from "vitest";
import {
  HORAS_POR_DEFECTO,
  PASADAS_MAX_DIA_LIMITE,
  PASADAS_MAX_DIA_POR_DEFECTO,
  ZONA_POR_DEFECTO,
  inicioDelDia,
  iniciarPlanificador,
  parsearHoras,
  parsearMaxPasadas,
  siguienteEjecucion,
} from "../src/scheduler.js";
import * as modulo from "../src/scheduler.js";

const HORA_MS = 60 * 60 * 1000;
const HORAS = ["08:00", "20:00"];

interface Programacion {
  fn: () => void;
  ms: number;
  manejador: { id: number };
}

function relojFalso(inicial: string) {
  let actual = new Date(inicial);
  return {
    ahora: () => new Date(actual),
    fijar: (nueva: string) => {
      actual = new Date(nueva);
    },
  };
}

function temporizadorFalso() {
  const programaciones: Programacion[] = [];
  const limpiados: unknown[] = [];
  return {
    programaciones,
    limpiados,
    set: vi.fn((fn: () => void, ms: number) => {
      const manejador = { id: programaciones.length };
      programaciones.push({ fn, ms, manejador });
      return manejador;
    }),
    clear: vi.fn((manejador: unknown) => {
      limpiados.push(manejador);
    }),
  };
}

function ultimaProgramacion(temporizador: ReturnType<typeof temporizadorFalso>): Programacion {
  const ultima = temporizador.programaciones[temporizador.programaciones.length - 1];
  if (!ultima) {
    throw new Error("No hay ninguna programacion registrada");
  }
  return ultima;
}

const vaciarCola = (): Promise<void> => new Promise<void>((resolver) => setImmediate(resolver));

describe("parsearHoras", () => {
  it("convierte una lista separada por comas en horas", () => {
    expect(parsearHoras("08:00,20:00")).toEqual(["08:00", "20:00"]);
  });

  it("devuelve HORAS_POR_DEFECTO cuando el texto es undefined", () => {
    expect(parsearHoras(undefined)).toEqual(HORAS_POR_DEFECTO);
  });

  it("devuelve HORAS_POR_DEFECTO cuando el texto es vacio", () => {
    expect(parsearHoras("")).toEqual(HORAS_POR_DEFECTO);
  });

  it("ordena las horas de forma ascendente", () => {
    expect(parsearHoras("20:00,08:00")).toEqual(["08:00", "20:00"]);
  });

  it.each(["8:00", "25:00", "abc", "08:60", "08-00"])(
    "lanza Error si el formato no es HH:MM valido (%s)",
    (texto) => {
      expect(() => parsearHoras(texto)).toThrow(Error);
    },
  );

  it("lanza Error si hay horas duplicadas", () => {
    expect(() => parsearHoras("08:00,08:00")).toThrow(Error);
  });

  it("lanza Error si hay mas de dos horas con el maximo por defecto", () => {
    expect(() => parsearHoras("08:00,14:00,20:00")).toThrow(Error);
  });

  it("admite tantas horas como indique el maximo", () => {
    expect(parsearHoras("20:00,08:00,14:00", 3)).toEqual(["08:00", "14:00", "20:00"]);
  });

  it("lanza Error si hay mas horas que el maximo indicado", () => {
    expect(() => parsearHoras("08:00,11:00,14:00,20:00", 3)).toThrow(Error);
  });

  it("sin texto devuelve las horas por defecto recortadas al maximo", () => {
    expect(parsearHoras(undefined, 1)).toEqual(["08:00"]);
    expect(parsearHoras("", 2)).toEqual(HORAS_POR_DEFECTO);
  });

  it("no exporta la constante MAX_PASADAS_DIA", () => {
    expect(modulo).not.toHaveProperty("MAX_PASADAS_DIA");
  });
});

describe("parsearMaxPasadas", () => {
  it("las constantes son 2 por defecto y 10 como limite", () => {
    expect(PASADAS_MAX_DIA_POR_DEFECTO).toBe(2);
    expect(PASADAS_MAX_DIA_LIMITE).toBe(10);
  });

  it.each([undefined, "", "   "])("sin valor (%j) devuelve 2", (texto) => {
    expect(parsearMaxPasadas(texto)).toBe(2);
  });

  it.each([
    ["1", 1],
    ["2", 2],
    ["5", 5],
    ["10", 10],
    [" 5 ", 5],
  ])("acepta %j y devuelve %i", (texto, esperado) => {
    expect(parsearMaxPasadas(texto)).toBe(esperado);
  });

  it.each(["0", "11", "-1", "2.5", "abc", "1e1"])(
    "rechaza %j con un Error [ERROR] que nombra PASADAS_MAX_DIA",
    (texto) => {
      let error: unknown;
      try {
        parsearMaxPasadas(texto);
      } catch (caught) {
        error = caught;
      }
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message.startsWith("[ERROR] ")).toBe(true);
      expect((error as Error).message).toContain("PASADAS_MAX_DIA");
    },
  );
});

describe("siguienteEjecucion", () => {
  it("en invierno (UTC+1) las 08:00 de Madrid son las 07:00 UTC", () => {
    const resultado = siguienteEjecucion(new Date("2026-01-15T05:00:00Z"), HORAS);

    expect(resultado).toBeInstanceOf(Date);
    expect(resultado).toEqual(new Date("2026-01-15T07:00:00Z"));
  });

  it("en un instante exacto de ejecucion devuelve la siguiente hora, no esa misma", () => {
    const resultado = siguienteEjecucion(new Date("2026-01-15T07:00:00Z"), HORAS);

    expect(resultado).toEqual(new Date("2026-01-15T19:00:00Z"));
  });

  it("tras la ultima hora del dia pasa al dia siguiente", () => {
    const resultado = siguienteEjecucion(new Date("2026-01-15T19:30:00Z"), HORAS);

    expect(resultado).toEqual(new Date("2026-01-16T07:00:00Z"));
  });

  it("en verano (UTC+2) las 08:00 de Madrid son las 06:00 UTC", () => {
    const resultado = siguienteEjecucion(new Date("2026-07-15T05:00:00Z"), HORAS);

    expect(resultado).toEqual(new Date("2026-07-15T06:00:00Z"));
  });

  it("cruza el cambio de hora de primavera (29-mar-2026) usando UTC+2", () => {
    const resultado = siguienteEjecucion(new Date("2026-03-28T20:00:00Z"), HORAS);

    expect(resultado).toEqual(new Date("2026-03-29T06:00:00Z"));
  });

  it("cruza el cambio de hora de otono (25-oct-2026) volviendo a UTC+1", () => {
    const resultado = siguienteEjecucion(new Date("2026-10-24T20:00:00Z"), HORAS);

    expect(resultado).toEqual(new Date("2026-10-25T07:00:00Z"));
  });

  it("usa Europe/Madrid cuando no se indica zona", () => {
    const ahora = new Date("2026-01-15T05:00:00Z");

    expect(ZONA_POR_DEFECTO).toBe("Europe/Madrid");
    expect(siguienteEjecucion(ahora, HORAS)).toEqual(
      siguienteEjecucion(ahora, HORAS, "Europe/Madrid"),
    );
  });

  it("respeta la zona indicada", () => {
    const resultado = siguienteEjecucion(new Date("2026-01-15T05:00:00Z"), ["08:00"], "UTC");

    expect(resultado).toEqual(new Date("2026-01-15T08:00:00Z"));
  });
});


describe("inicioDelDia", () => {
  it("en invierno las 00:00 de Madrid son las 23:00 UTC del dia anterior", () => {
    expect(inicioDelDia(new Date("2026-12-18T10:00:00Z"), "Europe/Madrid")).toEqual(
      new Date("2026-12-17T23:00:00Z"),
    );
  });

  it("en verano a las 23:30 locales devuelve las 00:00 locales de ese mismo dia (UTC+2)", () => {
    expect(inicioDelDia(new Date("2026-07-01T21:30:00Z"), "Europe/Madrid")).toEqual(
      new Date("2026-06-30T22:00:00Z"),
    );
  });

  it("pasada la medianoche local usa el dia natural nuevo, no el dia UTC", () => {
    expect(inicioDelDia(new Date("2026-07-01T22:30:00Z"), "Europe/Madrid")).toEqual(
      new Date("2026-07-01T22:00:00Z"),
    );
  });

  it("usa Europe/Madrid cuando no se indica zona", () => {
    const ahora = new Date("2026-12-18T10:00:00Z");

    expect(inicioDelDia(ahora)).toEqual(inicioDelDia(ahora, "Europe/Madrid"));
  });

  it("respeta la zona indicada", () => {
    expect(inicioDelDia(new Date("2026-12-18T10:00:00Z"), "UTC")).toEqual(
      new Date("2026-12-18T00:00:00Z"),
    );
  });
});

describe("iniciarPlanificador", () => {
  it("programa un unico temporizador hasta la primera hora de la lista", () => {
    const reloj = relojFalso("2026-01-15T05:00:00Z");
    const temporizador = temporizadorFalso();

    iniciarPlanificador({
      ejecutar: vi.fn(async () => {}),
      ahora: reloj.ahora,
      temporizador,
    });

    expect(temporizador.set).toHaveBeenCalledTimes(1);
    expect(temporizador.programaciones[0]?.ms).toBe(2 * HORA_MS);
  });

  it("usa las horas y la zona indicadas en las opciones", () => {
    const reloj = relojFalso("2026-01-15T05:00:00Z");
    const temporizador = temporizadorFalso();

    const planificador = iniciarPlanificador({
      horas: ["12:00"],
      zona: "UTC",
      ejecutar: vi.fn(async () => {}),
      ahora: reloj.ahora,
      temporizador,
    });

    expect(temporizador.programaciones[0]?.ms).toBe(7 * HORA_MS);
    expect(planificador.proximaEjecucion()).toEqual(new Date("2026-01-15T12:00:00Z"));
  });

  it("proximaEjecucion devuelve el instante del temporizador pendiente", () => {
    const reloj = relojFalso("2026-01-15T05:00:00Z");
    const temporizador = temporizadorFalso();

    const planificador = iniciarPlanificador({
      ejecutar: vi.fn(async () => {}),
      ahora: reloj.ahora,
      temporizador,
    });

    expect(planificador.proximaEjecucion()).toEqual(new Date("2026-01-15T07:00:00Z"));
  });

  it("al dispararse llama a ejecutar y reprograma la siguiente pasada", async () => {
    const reloj = relojFalso("2026-01-15T05:00:00Z");
    const temporizador = temporizadorFalso();
    const ejecutar = vi.fn(async () => {});

    const planificador = iniciarPlanificador({ ejecutar, ahora: reloj.ahora, temporizador });

    reloj.fijar("2026-01-15T07:00:00Z");
    ultimaProgramacion(temporizador).fn();
    await vaciarCola();

    expect(ejecutar).toHaveBeenCalledTimes(1);
    expect(temporizador.set).toHaveBeenCalledTimes(2);
    expect(ultimaProgramacion(temporizador).ms).toBe(12 * HORA_MS);
    expect(planificador.proximaEjecucion()).toEqual(new Date("2026-01-15T19:00:00Z"));
  });

  it("si ejecutar rechaza llama a onError y no se detiene", async () => {
    const reloj = relojFalso("2026-01-15T05:00:00Z");
    const temporizador = temporizadorFalso();
    const error = new Error("fallo de red");
    const onError = vi.fn();
    const ejecutar = vi.fn(async () => {
      throw error;
    });

    iniciarPlanificador({ ejecutar, ahora: reloj.ahora, temporizador, onError });

    reloj.fijar("2026-01-15T07:00:00Z");
    ultimaProgramacion(temporizador).fn();
    await vaciarCola();

    expect(onError).toHaveBeenCalledWith(error);
    expect(temporizador.set).toHaveBeenCalledTimes(2);
    expect(temporizador.clear).not.toHaveBeenCalled();

    reloj.fijar("2026-01-15T19:00:00Z");
    ultimaProgramacion(temporizador).fn();
    await vaciarCola();

    expect(ejecutar).toHaveBeenCalledTimes(2);
  });

  it("omite un disparo si la pasada anterior sigue en curso", async () => {
    const reloj = relojFalso("2026-01-15T05:00:00Z");
    const temporizador = temporizadorFalso();
    let terminar!: () => void;
    const enCurso = new Promise<void>((resolver) => {
      terminar = resolver;
    });
    const ejecutar = vi
      .fn<() => Promise<void>>()
      .mockReturnValueOnce(enCurso)
      .mockResolvedValue(undefined);

    iniciarPlanificador({ ejecutar, ahora: reloj.ahora, temporizador });

    reloj.fijar("2026-01-15T07:00:00Z");
    temporizador.programaciones[0]?.fn();
    expect(ejecutar).toHaveBeenCalledTimes(1);

    reloj.fijar("2026-01-15T19:00:00Z");
    ultimaProgramacion(temporizador).fn();
    expect(ejecutar).toHaveBeenCalledTimes(1);

    terminar();
    await vaciarCola();

    reloj.fijar("2026-01-16T07:00:00Z");
    ultimaProgramacion(temporizador).fn();
    await vaciarCola();

    expect(ejecutar).toHaveBeenCalledTimes(2);
  });

  it("detener llama a clear con el manejador pendiente y no reprograma", () => {
    const reloj = relojFalso("2026-01-15T05:00:00Z");
    const temporizador = temporizadorFalso();

    const planificador = iniciarPlanificador({
      ejecutar: vi.fn(async () => {}),
      ahora: reloj.ahora,
      temporizador,
    });

    planificador.detener();

    expect(temporizador.clear).toHaveBeenCalledTimes(1);
    expect(temporizador.clear).toHaveBeenCalledWith(temporizador.programaciones[0]?.manejador);
    expect(temporizador.set).toHaveBeenCalledTimes(1);
  });
});
