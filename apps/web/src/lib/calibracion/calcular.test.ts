import type { DesglosePuntuacion, OfertaCalibracion } from "@job-radar/db";
import { describe, expect, it } from "vitest";
import {
  calcularCalibracion,
  MINIMO_POR_GRUPO,
  UMBRAL_PUNTUACION_ALTA,
  UMBRAL_PUNTUACION_BAJA,
} from "./calcular";

type Estado = OfertaCalibracion["estado"];
type VariableFijada = { variable: string; puntos: number; factor: number };

let siguienteId = 1;

function desgloseCon(variables: VariableFijada[] | null): DesglosePuntuacion | null {
  if (variables === null) {
    return null;
  }
  return {
    version: 1,
    prioridad: "alta",
    variables: variables.map(({ variable, puntos, factor }) => ({
      variable,
      peso: 10,
      factor,
      puntos,
      detalle: "",
    })),
    penalizaciones: [],
    total: variables.reduce((suma, v) => suma + v.puntos, 0),
  };
}

function oferta(
  estado: Estado,
  puntuacion: number,
  variables: VariableFijada[] | null = [],
  id: number = siguienteId++,
): OfertaCalibracion {
  return {
    id,
    titulo: `Oferta ${id}`,
    empresa: "Acme",
    puntuacion,
    desglose: desgloseCon(variables),
    estado,
    estadoActualizadoEn: new Date("2026-01-20T10:00:00Z"),
    nota: null,
  };
}

function conNota(oferta: OfertaCalibracion, nota: string): OfertaCalibracion {
  return { ...oferta, nota };
}

function repetir(cantidad: number, crear: (indice: number) => OfertaCalibracion): OfertaCalibracion[] {
  return Array.from({ length: cantidad }, (_, indice) => crear(indice));
}

describe("constantes de calibracion", () => {
  it("fija los umbrales 70 y 40 y el minimo de 10 por grupo", () => {
    expect(UMBRAL_PUNTUACION_ALTA).toBe(70);
    expect(UMBRAL_PUNTUACION_BAJA).toBe(40);
    expect(MINIMO_POR_GRUPO).toBe(10);
  });
});

describe("calcularCalibracion", () => {
  it("con cero ofertas devuelve totales a cero, sin variables ni discrepancias y con pocos datos", () => {
    expect(calcularCalibracion([])).toEqual({
      totalPositivas: 0,
      totalDescartadas: 0,
      totalDecisiones: 0,
      conNota: 0,
      notasPorEstado: [],
      decisiones: [],
      sinDesglose: 0,
      pocosDatos: true,
      variables: [],
      discrepancias: [],
    });
  });

  it("cuenta como positivas interesa, aplicada y entrevista, y como descartadas las descartadas", () => {
    const ofertas = [
      oferta("interesa", 60),
      oferta("interesa", 61),
      oferta("aplicada", 62),
      oferta("entrevista", 63),
      oferta("descartada", 20),
      oferta("descartada", 21),
      oferta("descartada", 22),
    ];

    const calibracion = calcularCalibracion(ofertas);

    expect(calibracion.totalPositivas).toBe(4);
    expect(calibracion.totalDescartadas).toBe(3);
  });

  it("cuenta las ofertas sin desglose en los totales y en sinDesglose, pero no en las medias", () => {
    const ofertas = [
      oferta("interesa", 60, [{ variable: "tecnologia", puntos: 30, factor: 0.6 }]),
      oferta("interesa", 65, null),
      oferta("descartada", 10, [{ variable: "tecnologia", puntos: 10, factor: 0.2 }]),
      oferta("descartada", 12, null),
    ];

    const calibracion = calcularCalibracion(ofertas);
    const tecnologia = calibracion.variables.find((v) => v.variable === "tecnologia");

    expect(calibracion.totalPositivas).toBe(2);
    expect(calibracion.totalDescartadas).toBe(2);
    expect(calibracion.sinDesglose).toBe(2);
    expect(tecnologia?.positivas).toEqual({ puntos: 30, factor: 0.6 });
    expect(tecnologia?.descartadas).toEqual({ puntos: 10, factor: 0.2 });
    expect(tecnologia?.diferenciaPuntos).toBe(20);
  });

  it("calcula la media de puntos y factor por grupo y la diferencia positivas menos descartadas", () => {
    const ofertas = [
      oferta("interesa", 80, [{ variable: "sueldo", puntos: 30, factor: 0.6 }]),
      oferta("aplicada", 75, [{ variable: "sueldo", puntos: 20, factor: 0.4 }]),
      oferta("descartada", 20, [{ variable: "sueldo", puntos: 10, factor: 0.2 }]),
    ];

    const [sueldo] = calcularCalibracion(ofertas).variables;

    expect(sueldo?.variable).toBe("sueldo");
    expect(sueldo?.positivas?.puntos).toBeCloseTo(25);
    expect(sueldo?.positivas?.factor).toBeCloseTo(0.5);
    expect(sueldo?.descartadas?.puntos).toBeCloseTo(10);
    expect(sueldo?.descartadas?.factor).toBeCloseTo(0.2);
    expect(sueldo?.diferenciaPuntos).toBeCloseTo(15);
    expect(sueldo?.diferenciaFactor).toBeCloseTo(0.3);
  });

  it("promedia una variable solo con las ofertas del grupo cuyo desglose la incluye", () => {
    const ofertas = [
      oferta("interesa", 80, [{ variable: "tecnologia", puntos: 30, factor: 1 }]),
      oferta("interesa", 78, [{ variable: "otra", puntos: 5, factor: 0.5 }]),
      oferta("descartada", 10, [{ variable: "tecnologia", puntos: 10, factor: 0.2 }]),
      oferta("descartada", 15, [{ variable: "tecnologia", puntos: 20, factor: 0.4 }]),
    ];

    const tecnologia = calcularCalibracion(ofertas).variables.find((v) => v.variable === "tecnologia");

    expect(tecnologia?.positivas?.puntos).toBe(30);
    expect(tecnologia?.positivas?.factor).toBe(1);
    expect(tecnologia?.descartadas?.puntos).toBe(15);
    expect(tecnologia?.descartadas?.factor).toBeCloseTo(0.3);
    expect(tecnologia?.diferenciaPuntos).toBe(15);
  });

  it("deja la diferencia en null y el grupo sin datos en null si la variable solo aparece en un grupo", () => {
    const ofertas = [
      oferta("interesa", 80, [{ variable: "remoto", puntos: 12, factor: 0.8 }]),
      oferta("descartada", 10, [{ variable: "tecnologia", puntos: 10, factor: 0.2 }]),
    ];

    const variables = calcularCalibracion(ofertas).variables;
    const remoto = variables.find((v) => v.variable === "remoto");

    expect(remoto?.positivas).toEqual({ puntos: 12, factor: 0.8 });
    expect(remoto?.descartadas).toBeNull();
    expect(remoto?.diferenciaPuntos).toBeNull();
    expect(remoto?.diferenciaFactor).toBeNull();
  });

  it("ordena las variables por diferencia absoluta de puntos descendente y deja las null al final", () => {
    const ofertas = [
      oferta("interesa", 80, [
        { variable: "a", puntos: 10, factor: 0.5 },
        { variable: "b", puntos: 5, factor: 0.5 },
        { variable: "d", puntos: 30, factor: 0.5 },
        { variable: "c", puntos: 20, factor: 0.5 },
      ]),
      oferta("descartada", 10, [
        { variable: "a", puntos: 5, factor: 0.5 },
        { variable: "b", puntos: 25, factor: 0.5 },
        { variable: "d", puntos: 18, factor: 0.5 },
      ]),
    ];

    const orden = calcularCalibracion(ofertas).variables.map((v) => v.variable);

    expect(orden).toEqual(["b", "d", "a", "c"]);
  });

  it("incluye en discrepancias las descartadas con puntuacion >= 70, con los limites exactos", () => {
    const en70 = oferta("descartada", 70);
    const en69 = oferta("descartada", 69);
    const en100 = oferta("descartada", 100);

    const { discrepancias } = calcularCalibracion([en70, en69, en100]);
    const ids = discrepancias.map((o) => o.id);

    expect(ids).toContain(en70.id);
    expect(ids).toContain(en100.id);
    expect(ids).not.toContain(en69.id);
  });

  it("incluye en discrepancias las positivas con puntuacion <= 40, con los limites exactos", () => {
    const en40 = oferta("interesa", 40);
    const en41 = oferta("aplicada", 41);
    const en0 = oferta("entrevista", 0);

    const { discrepancias } = calcularCalibracion([en40, en41, en0]);
    const ids = discrepancias.map((o) => o.id);

    expect(ids).toContain(en40.id);
    expect(ids).toContain(en0.id);
    expect(ids).not.toContain(en41.id);
  });

  it("no incluye en discrepancias las ofertas que coinciden con su grupo", () => {
    const positivaAlta = oferta("interesa", 85);
    const descartadaBaja = oferta("descartada", 25);
    const descartadaEnZonaGris = oferta("descartada", 55);

    const { discrepancias } = calcularCalibracion([positivaAlta, descartadaBaja, descartadaEnZonaGris]);

    expect(discrepancias).toEqual([]);
  });

  it("incluye en discrepancias ofertas sin desglose cuando cumplen el umbral", () => {
    const descartadaSinDesglose = oferta("descartada", 90, null);

    const { discrepancias } = calcularCalibracion([descartadaSinDesglose]);

    expect(discrepancias.map((o) => o.id)).toEqual([descartadaSinDesglose.id]);
  });

  it("marca pocosDatos si hay menos de 10 positivas o menos de 10 descartadas", () => {
    const positivas9 = repetir(9, () => oferta("interesa", 60));
    const descartadas10 = repetir(10, () => oferta("descartada", 20));
    expect(calcularCalibracion([...positivas9, ...descartadas10]).pocosDatos).toBe(true);

    const positivas10 = repetir(10, () => oferta("interesa", 60));
    const descartadas9 = repetir(9, () => oferta("descartada", 20));
    expect(calcularCalibracion([...positivas10, ...descartadas9]).pocosDatos).toBe(true);
  });

  it("no marca pocosDatos con exactamente 10 positivas y 10 descartadas", () => {
    const ofertas = [
      ...repetir(10, () => oferta("aplicada", 60)),
      ...repetir(10, () => oferta("descartada", 20)),
    ];

    expect(calcularCalibracion(ofertas).pocosDatos).toBe(false);
  });

  it("totalDecisiones suma positivas y descartadas", () => {
    const ofertas = [
      oferta("interesa", 60),
      oferta("aplicada", 61),
      oferta("entrevista", 62),
      oferta("descartada", 20),
      oferta("descartada", 21, null),
    ];

    const calibracion = calcularCalibracion(ofertas);

    expect(calibracion.totalDecisiones).toBe(5);
    expect(calibracion.totalDecisiones).toBe(calibracion.totalPositivas + calibracion.totalDescartadas);
  });

  it("conNota cuenta las decisiones con nota de ambos grupos y no las que tienen nota null", () => {
    const ofertas = [
      conNota(oferta("interesa", 60), "Encaje alto"),
      oferta("aplicada", 61),
      conNota(oferta("descartada", 20), "Sueldo bajo"),
      oferta("entrevista", 62),
    ];

    const calibracion = calcularCalibracion(ofertas);

    expect(calibracion.conNota).toBe(2);
    expect(calibracion.totalDecisiones).toBe(4);
  });

  it("decisiones contiene todas las calibrables, con o sin nota y con o sin desglose, en el orden de entrada", () => {
    const interesa = oferta("interesa", 60, null);
    const descartada = conNota(oferta("descartada", 20), "Descartada por viaje");
    const entrevista = conNota(oferta("entrevista", 75), "Pidio segunda ronda");

    const calibracion = calcularCalibracion([entrevista, interesa, descartada]);

    expect(calibracion.decisiones).toEqual([entrevista, interesa, descartada]);
  });

  it("notasPorEstado sigue el orden interesa, aplicada, entrevista, descartada y solo incluye grupos con notas", () => {
    const ofertas = [
      conNota(oferta("descartada", 20), "Descartada A"),
      conNota(oferta("entrevista", 70), "Entrevista A"),
      oferta("aplicada", 65),
      conNota(oferta("interesa", 60), "Interesa A"),
    ];

    const calibracion = calcularCalibracion(ofertas);

    expect(calibracion.notasPorEstado.map((grupo) => grupo.estado)).toEqual([
      "interesa",
      "entrevista",
      "descartada",
    ]);
  });

  it("notasPorEstado omite el grupo de un estado sin ofertas con nota", () => {
    const ofertas = [
      oferta("interesa", 60),
      conNota(oferta("aplicada", 61), "Aplicada con nota"),
      oferta("entrevista", 62),
    ];

    const calibracion = calcularCalibracion(ofertas);

    expect(calibracion.notasPorEstado).toEqual([
      { estado: "aplicada", ofertas: [ofertas[1]] },
    ]);
  });

  it("notasPorEstado solo incluye ofertas con nota, manteniendo el orden de entrada dentro del grupo", () => {
    const sinNota = oferta("interesa", 60);
    const primera = conNota(oferta("interesa", 61), "Primera");
    const segunda = conNota(oferta("interesa", 62), "Segunda");
    const ofertas = [primera, sinNota, segunda];

    const calibracion = calcularCalibracion(ofertas);

    expect(calibracion.notasPorEstado).toEqual([{ estado: "interesa", ofertas: [primera, segunda] }]);
  });

  it("notasPorEstado esta vacio cuando ninguna decision tiene nota", () => {
    const calibracion = calcularCalibracion([oferta("interesa", 60), oferta("descartada", 20)]);

    expect(calibracion.notasPorEstado).toEqual([]);
    expect(calibracion.conNota).toBe(0);
  });
});
