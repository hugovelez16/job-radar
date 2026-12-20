import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";
import { cargarPerfil, type Perfil } from "../src/scoring/perfil.js";
import { evaluarFiltroDuro, sueldoAnualEurDeDatos } from "../src/scoring/reglas.js";
import { datosDe, datosVacios } from "./helpers/extraccion.js";

const RUTA_PERFIL_REAL = fileURLToPath(
  new URL("../../../config/perfil.yaml", import.meta.url),
);
const perfilReal = cargarPerfil(RUTA_PERFIL_REAL);

// Minimo orientativo del perfil real: 20000 EUR al ano.
const MINIMO_ORIENTATIVO = perfilReal.sueldo.minimo_orientativo;

describe("sueldoAnualEurDeDatos", () => {
  it("convierte un rango anual en EUR tal cual", () => {
    expect(
      sueldoAnualEurDeDatos(
        datosDe({ sueldo_min: 26000, sueldo_max: 30000, sueldo_moneda: "EUR", sueldo_periodo: "ano" }),
        perfilReal,
      ),
    ).toEqual({ minimo: 26000, maximo: 30000 });
  });

  it("multiplica por 12 un importe mensual", () => {
    expect(
      sueldoAnualEurDeDatos(
        datosDe({ sueldo_min: 2000, sueldo_max: 2500, sueldo_moneda: "EUR", sueldo_periodo: "mes" }),
        perfilReal,
      ),
    ).toEqual({ minimo: 24000, maximo: 30000 });
  });

  it("usa el mismo valor para minimo y maximo si solo viene uno", () => {
    expect(
      sueldoAnualEurDeDatos(
        datosDe({ sueldo_max: 30000, sueldo_moneda: "EUR", sueldo_periodo: "ano" }),
        perfilReal,
      ),
    ).toEqual({ minimo: 30000, maximo: 30000 });
  });

  it("convierte USD con el tipo de cambio del baremo", () => {
    const tipo = perfilReal.baremo.sueldo.tipos_de_cambio.USD;

    expect(
      sueldoAnualEurDeDatos(
        datosDe({ sueldo_min: 60000, sueldo_max: 80000, sueldo_moneda: "USD", sueldo_periodo: "ano" }),
        perfilReal,
      ),
    ).toEqual({ minimo: 60000 * tipo, maximo: 80000 * tipo });
  });

  it.each(["dia", "hora"])("un periodo %s devuelve null", (periodo) => {
    expect(
      sueldoAnualEurDeDatos(
        datosDe({ sueldo_min: 100, sueldo_max: 120, sueldo_moneda: "EUR", sueldo_periodo: periodo as "dia" }),
        perfilReal,
      ),
    ).toBeNull();
  });

  it("sin cifras devuelve null", () => {
    expect(sueldoAnualEurDeDatos(datosVacios(), perfilReal)).toBeNull();
  });

  it("sin moneda devuelve null", () => {
    expect(
      sueldoAnualEurDeDatos(datosDe({ sueldo_min: 26000, sueldo_max: 30000, sueldo_periodo: "ano" }), perfilReal),
    ).toBeNull();
  });

  it("una moneda sin tipo de cambio en el perfil devuelve null", () => {
    expect(
      sueldoAnualEurDeDatos(
        datosDe({ sueldo_min: 10000, sueldo_max: 12000, sueldo_moneda: "JPY", sueldo_periodo: "ano" }),
        perfilReal,
      ),
    ).toBeNull();
  });
});

describe("evaluarFiltroDuro, ubicacion", () => {
  it("Getafe clasificada como espana pasa sin motivos", () => {
    expect(evaluarFiltroDuro(datosDe({ zona_ubicacion: "espana", modalidad: "presencial" }), perfilReal)).toEqual({
      decision: "pasar",
      motivos: [],
    });
  });

  it("fuera_de_europa descarta con motivo de ubicacion", () => {
    const resultado = evaluarFiltroDuro(datosDe({ zona_ubicacion: "fuera_de_europa" }), perfilReal);

    expect(resultado.decision).toBe("descartar");
    expect(resultado.motivos.some((motivo) => motivo.startsWith("ubicacion:"))).toBe(true);
  });

  it("remoto_fuera_de_europa descarta con motivo de ubicacion", () => {
    const resultado = evaluarFiltroDuro(datosDe({ zona_ubicacion: "remoto_fuera_de_europa" }), perfilReal);

    expect(resultado.decision).toBe("descartar");
    expect(resultado.motivos.some((motivo) => motivo.startsWith("ubicacion:"))).toBe(true);
  });

  it("una zona que no esta en perfil.ubicacion.aceptadas descarta", () => {
    const perfil: Perfil = structuredClone(perfilReal);
    perfil.ubicacion.aceptadas = ["granada", "andalucia"];

    const resultado = evaluarFiltroDuro(datosDe({ zona_ubicacion: "espana" }), perfil);

    expect(resultado.decision).toBe("descartar");
    expect(resultado.motivos.some((motivo) => motivo.startsWith("ubicacion:"))).toBe(true);
  });

  it("zona null pasa con senal debil de ubicacion sin zona", () => {
    expect(evaluarFiltroDuro(datosDe({ zona_ubicacion: null }), perfilReal)).toEqual({
      decision: "pasar",
      motivos: ["senal_debil: ubicacion sin zona"],
    });
  });

  it("la modalidad null no cambia la decision de zona", () => {
    const conModalidadNula = evaluarFiltroDuro(
      datosDe({ zona_ubicacion: "granada", modalidad: null }),
      perfilReal,
    );
    const conPresencial = evaluarFiltroDuro(
      datosDe({ zona_ubicacion: "granada", modalidad: "presencial" }),
      perfilReal,
    );

    expect(conModalidadNula).toEqual(conPresencial);
    expect(conModalidadNula.decision).toBe("pasar");
  });
});

describe("evaluarFiltroDuro, sueldo", () => {
  it("espana con maximo anual por debajo del minimo orientativo descarta", () => {
    const resultado = evaluarFiltroDuro(
      datosDe({
        zona_ubicacion: "espana",
        sueldo_min: 12000,
        sueldo_max: 18000,
        sueldo_moneda: "EUR",
        sueldo_periodo: "ano",
      }),
      perfilReal,
    );

    expect(resultado.decision).toBe("descartar");
    expect(resultado.motivos.some((motivo) => motivo.startsWith("sueldo:"))).toBe(true);
  });

  it("andalucia y europa tambien descartan por sueldo bajo", () => {
    for (const zona of ["andalucia", "europa"] as const) {
      const resultado = evaluarFiltroDuro(
        datosDe({ zona_ubicacion: zona, sueldo_min: 12000, sueldo_max: 18000, sueldo_moneda: "EUR", sueldo_periodo: "ano" }),
        perfilReal,
      );

      expect(resultado.decision, zona).toBe("descartar");
    }
  });

  it("un maximo igual al minimo orientativo no descarta", () => {
    const resultado = evaluarFiltroDuro(
      datosDe({
        zona_ubicacion: "espana",
        sueldo_min: 15000,
        sueldo_max: MINIMO_ORIENTATIVO,
        sueldo_moneda: "EUR",
        sueldo_periodo: "ano",
      }),
      perfilReal,
    );

    expect(resultado.decision).toBe("pasar");
  });

  it("en zona remoto_europa un sueldo bajo no descarta", () => {
    const resultado = evaluarFiltroDuro(
      datosDe({
        zona_ubicacion: "remoto_europa",
        sueldo_min: 12000,
        sueldo_max: 18000,
        sueldo_moneda: "EUR",
        sueldo_periodo: "ano",
      }),
      perfilReal,
    );

    expect(resultado.decision).toBe("pasar");
  });

  it("un sueldo mensual se multiplica por 12 antes de comparar: 1000-1200 EUR/mes descarta en espana", () => {
    const resultado = evaluarFiltroDuro(
      datosDe({ zona_ubicacion: "espana", sueldo_min: 1000, sueldo_max: 1200, sueldo_moneda: "EUR", sueldo_periodo: "mes" }),
      perfilReal,
    );

    expect(resultado.decision).toBe("descartar");
    expect(resultado.motivos.some((motivo) => motivo.startsWith("sueldo:"))).toBe(true);
  });

  it("2000-2500 EUR/mes (24000-30000 anuales) pasa en espana", () => {
    const resultado = evaluarFiltroDuro(
      datosDe({ zona_ubicacion: "espana", sueldo_min: 2000, sueldo_max: 2500, sueldo_moneda: "EUR", sueldo_periodo: "mes" }),
      perfilReal,
    );

    expect(resultado.decision).toBe("pasar");
  });

  it("USD con tipo de cambio: 15000-20000 USD/ano (18400 EUR de maximo) descarta en espana", () => {
    const resultado = evaluarFiltroDuro(
      datosDe({ zona_ubicacion: "espana", sueldo_min: 15000, sueldo_max: 20000, sueldo_moneda: "USD", sueldo_periodo: "ano" }),
      perfilReal,
    );

    expect(resultado.decision).toBe("descartar");
  });

  it("USD con tipo de cambio: 25000-30000 USD/ano (27600 EUR de maximo) pasa en espana", () => {
    const resultado = evaluarFiltroDuro(
      datosDe({ zona_ubicacion: "espana", sueldo_min: 25000, sueldo_max: 30000, sueldo_moneda: "USD", sueldo_periodo: "ano" }),
      perfilReal,
    );

    expect(resultado.decision).toBe("pasar");
  });

  it("un sueldo por dia o por hora no descarta aunque el importe sea bajo", () => {
    const porDia = evaluarFiltroDuro(
      datosDe({ zona_ubicacion: "espana", sueldo_min: 50, sueldo_max: 60, sueldo_moneda: "EUR", sueldo_periodo: "dia" }),
      perfilReal,
    );
    const porHora = evaluarFiltroDuro(
      datosDe({ zona_ubicacion: "espana", sueldo_min: 5, sueldo_max: 6, sueldo_moneda: "EUR", sueldo_periodo: "hora" }),
      perfilReal,
    );

    expect(porDia.decision).toBe("pasar");
    expect(porHora.decision).toBe("pasar");
  });

  it("sin sueldo extraido no descarta por sueldo", () => {
    expect(evaluarFiltroDuro(datosDe({ zona_ubicacion: "espana" }), perfilReal).decision).toBe("pasar");
  });
});

describe("evaluarFiltroDuro, experiencia", () => {
  it("mas anos que aviso_sobre_anos es senal debil y no descarta", () => {
    const aviso = perfilReal.experiencia_pedida.aviso_sobre_anos;
    const resultado = evaluarFiltroDuro(
      datosDe({ zona_ubicacion: "granada", experiencia_anos_min: aviso + 2 }),
      perfilReal,
    );

    expect(resultado.decision).toBe("pasar");
    expect(resultado.motivos.some((motivo) => motivo.startsWith("senal_debil:"))).toBe(true);
  });

  it("los anos dentro del aviso no generan motivos", () => {
    const resultado = evaluarFiltroDuro(
      datosDe({ zona_ubicacion: "granada", experiencia_anos_min: 2 }),
      perfilReal,
    );

    expect(resultado).toEqual({ decision: "pasar", motivos: [] });
  });
});

describe("evaluarFiltroDuro, pureza", () => {
  it("devuelve el mismo resultado en dos llamadas y no modifica datos ni perfil", () => {
    const datos = datosDe({
      zona_ubicacion: "espana",
      sueldo_min: 12000,
      sueldo_max: 18000,
      sueldo_moneda: "EUR",
      sueldo_periodo: "ano",
    });
    const datosAntes = structuredClone(datos);
    const perfilAntes = structuredClone(perfilReal);

    const primera = evaluarFiltroDuro(datos, perfilReal);
    const segunda = evaluarFiltroDuro(datos, perfilReal);

    expect(segunda).toEqual(primera);
    expect(datos).toEqual(datosAntes);
    expect(perfilReal).toEqual(perfilAntes);
  });
});
