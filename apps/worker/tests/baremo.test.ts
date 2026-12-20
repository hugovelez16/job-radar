import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";
import type { OfertaNormalizada } from "../src/connectors/types.js";
import { calcularPuntuacion } from "../src/scoring/baremo.js";
import type { DatosExtraidos } from "../src/scoring/extraccion.js";
import { cargarPerfil, type Perfil } from "../src/scoring/perfil.js";
import type { JuicioOferta } from "../src/scoring/prompt.js";
import { datosDe, juicioDe } from "./helpers/extraccion.js";

const RUTA_PERFIL_REAL = fileURLToPath(
  new URL("../../../config/perfil.yaml", import.meta.url),
);
const perfilReal = cargarPerfil(RUTA_PERFIL_REAL);

// Sin palabras clave de ambitos, sin anos y sin sueldo.
const TEXTO_NEUTRO =
  "Equipo de plataforma que mantiene clusters de Kubernetes y modulos de Terraform. Pipelines de CI/CD.";

// Base de los casos: remoto en Espana, contrato indefinido. El resto de datos llega nulo.
function datos(overrides: Partial<DatosExtraidos> = {}): DatosExtraidos {
  return datosDe({
    zona_ubicacion: "remoto_espana",
    modalidad: "remoto",
    contrato: "indefinido",
    ...overrides,
  });
}

function oferta(overrides: Partial<OfertaNormalizada> = {}): OfertaNormalizada {
  return {
    ats: "greenhouse",
    slug: "acme-ejemplo",
    idExterno: "7d1e4b2a-0c3f-4e8a-9b6d-2f5a1c9e0002",
    titulo: "Platform Engineer",
    texto: TEXTO_NEUTRO,
    ubicacion: "Remote - Spain",
    url: "https://boards.greenhouse.io/acme-ejemplo/jobs/0002",
    ...overrides,
  };
}

function juicio(overrides: Partial<JuicioOferta> = {}): JuicioOferta {
  return juicioDe(overrides);
}

// Entrada del desglose de una variable; falla si no existe.
function variable(resultado: ReturnType<typeof calcularPuntuacion>, nombre: string) {
  const entrada = resultado.desglose.variables.find((v) => v.variable === nombre);
  if (entrada === undefined) {
    throw new Error(`[ERROR] Falta la variable ${nombre} en el desglose`);
  }
  return entrada;
}

describe("calcularPuntuacion", () => {
  describe("variables del desglose", () => {
    it("devuelve las ocho variables en el orden fijo del baremo", () => {
      const resultado = calcularPuntuacion(oferta(), perfilReal, datos(), juicio());

      expect(resultado.desglose.variables.map((v) => v.variable)).toEqual([
        "puesto",
        "aprendizaje",
        "ubicacion",
        "ambitos",
        "sueldo",
        "tipo_empresa",
        "contrato",
        "experiencia",
      ]);
    });

    it("puesto: usa el factor del juicio y el peso de la prioridad aprender", () => {
      const resultado = calcularPuntuacion(oferta(), perfilReal, datos(), juicio({ puesto: "aceptable" }));

      expect(variable(resultado, "puesto")).toEqual({
        variable: "puesto",
        peso: 25,
        factor: 0.6,
        puntos: 15,
        detalle: "aceptable",
      });
    });

    it("aprendizaje: medio vale 0,5 del peso 20", () => {
      const resultado = calcularPuntuacion(oferta(), perfilReal, datos(), juicio({ aprendizaje: "medio" }));

      expect(variable(resultado, "aprendizaje")).toEqual({
        variable: "aprendizaje",
        peso: 20,
        factor: 0.5,
        puntos: 10,
        detalle: "medio",
      });
    });

    it("ubicacion: zona espana (Getafe o Madrid) usa factores.ubicacion.espana, no desconocida", () => {
      const resultado = calcularPuntuacion(
        oferta({ ubicacion: "Getafe, Madrid, Spain" }),
        perfilReal,
        datos({ zona_ubicacion: "espana", modalidad: "presencial" }),
        juicio(),
      );

      expect(variable(resultado, "ubicacion")).toEqual({
        variable: "ubicacion",
        peso: 20,
        factor: 0.5,
        puntos: 10,
        detalle: "espana",
      });
    });

    it("ubicacion: zona granada vale 1 del peso 20", () => {
      const resultado = calcularPuntuacion(
        oferta(),
        perfilReal,
        datos({ zona_ubicacion: "granada", modalidad: "hibrido" }),
        juicio(),
      );

      expect(variable(resultado, "ubicacion")).toEqual({
        variable: "ubicacion",
        peso: 20,
        factor: 1,
        puntos: 20,
        detalle: "granada",
      });
    });

    it("ubicacion: remoto_global sin region vale 0,6", () => {
      const resultado = calcularPuntuacion(
        oferta(),
        perfilReal,
        datos({ zona_ubicacion: "remoto_global" }),
        juicio(),
      );

      expect(variable(resultado, "ubicacion")).toEqual({
        variable: "ubicacion",
        peso: 20,
        factor: 0.6,
        puntos: 12,
        detalle: "remoto_global",
      });
    });

    it("ubicacion: remoto_fuera_de_europa puntua 0", () => {
      const resultado = calcularPuntuacion(
        oferta(),
        perfilReal,
        datos({ zona_ubicacion: "remoto_fuera_de_europa" }),
        juicio(),
      );

      expect(variable(resultado, "ubicacion")).toEqual({
        variable: "ubicacion",
        peso: 20,
        factor: 0,
        puntos: 0,
        detalle: "remoto_fuera_de_europa",
      });
    });

    it("ubicacion: fuera_de_europa puntua 0", () => {
      const resultado = calcularPuntuacion(
        oferta(),
        perfilReal,
        datos({ zona_ubicacion: "fuera_de_europa", modalidad: "presencial" }),
        juicio(),
      );

      expect(variable(resultado, "ubicacion")).toMatchObject({ factor: 0, puntos: 0, detalle: "fuera_de_europa" });
    });

    it("ubicacion: sin zona (null) cuenta como desconocida", () => {
      const resultado = calcularPuntuacion(oferta(), perfilReal, datos({ zona_ubicacion: null }), juicio());

      expect(variable(resultado, "ubicacion")).toMatchObject({
        variable: "ubicacion",
        peso: 20,
        factor: perfilReal.baremo.factores.ubicacion.desconocida,
        detalle: "desconocida",
      });
    });

    it("ambitos: ninguno cuando el texto no tiene palabras clave", () => {
      const resultado = calcularPuntuacion(oferta(), perfilReal, datos(), juicio());

      expect(variable(resultado, "ambitos")).toEqual({
        variable: "ambitos",
        peso: 10,
        factor: 0,
        puntos: 0,
        detalle: "ninguno",
      });
    });

    it("ambitos: uno cuando solo un ambito aparece aunque tenga varias palabras", () => {
      const resultado = calcularPuntuacion(
        oferta({ texto: "Administracion de firewalls y VPN. " + TEXTO_NEUTRO }),
        perfilReal,
        datos(),
        juicio(),
      );

      expect(variable(resultado, "ambitos")).toEqual({
        variable: "ambitos",
        peso: 10,
        factor: 0.7,
        puntos: 7,
        detalle: "Redes y ciberseguridad",
      });
    });

    it("ambitos: dos o mas cuando aparecen dos ambitos distintos", () => {
      const resultado = calcularPuntuacion(
        oferta({ texto: "Despliegues en AWS con firewalls. " + TEXTO_NEUTRO }),
        perfilReal,
        datos(),
        juicio(),
      );

      expect(variable(resultado, "ambitos")).toEqual({
        variable: "ambitos",
        peso: 10,
        factor: 1,
        puntos: 10,
        detalle: "AWS y cloud, Redes y ciberseguridad",
      });
    });

    it("sueldo: punto medio lineal entre el minimo orientativo y el objetivo", () => {
      const resultado = calcularPuntuacion(
        oferta(),
        perfilReal,
        datos({ sueldo_min: 26000, sueldo_max: 30000, sueldo_moneda: "EUR", sueldo_periodo: "ano" }),
        juicio(),
      );

      expect(variable(resultado, "sueldo")).toEqual({
        variable: "sueldo",
        peso: 10,
        factor: 0.53,
        puntos: 5.33,
        detalle: "medio 28000 EUR",
      });
    });

    it("sueldo: por debajo del minimo orientativo vale 0", () => {
      const resultado = calcularPuntuacion(
        oferta(),
        perfilReal,
        datos({ sueldo_min: 10000, sueldo_max: 15000, sueldo_moneda: "EUR", sueldo_periodo: "ano" }),
        juicio(),
      );

      expect(variable(resultado, "sueldo")).toEqual({
        variable: "sueldo",
        peso: 10,
        factor: 0,
        puntos: 0,
        detalle: "medio 12500 EUR",
      });
    });

    it("sueldo: por encima del objetivo se queda en 1", () => {
      const resultado = calcularPuntuacion(
        oferta(),
        perfilReal,
        datos({ sueldo_min: 60000, sueldo_max: 80000, sueldo_moneda: "USD", sueldo_periodo: "ano" }),
        juicio(),
      );

      expect(variable(resultado, "sueldo")).toEqual({
        variable: "sueldo",
        peso: 10,
        factor: 1,
        puntos: 10,
        detalle: "medio 64400 EUR",
      });
    });

    it("sueldo: sin dato (todos los campos null) vale el factor sin_dato (0,5)", () => {
      const resultado = calcularPuntuacion(oferta(), perfilReal, datos(), juicio());

      expect(variable(resultado, "sueldo")).toEqual({
        variable: "sueldo",
        peso: 10,
        factor: 0.5,
        puntos: 5,
        detalle: "sin dato",
      });
    });

    it("sueldo: una moneda sin tipo de cambio cuenta como sin dato", () => {
      const resultado = calcularPuntuacion(
        oferta(),
        perfilReal,
        datos({ sueldo_min: 10000, sueldo_max: 12000, sueldo_moneda: "JPY", sueldo_periodo: "ano" }),
        juicio(),
      );

      expect(variable(resultado, "sueldo")).toEqual({
        variable: "sueldo",
        peso: 10,
        factor: 0.5,
        puntos: 5,
        detalle: "sin dato",
      });
    });

    it("sueldo: un importe mensual se multiplica por 12 antes de comparar", () => {
      const resultado = calcularPuntuacion(
        oferta(),
        perfilReal,
        datos({ sueldo_min: 2500, sueldo_max: 2700, sueldo_moneda: "EUR", sueldo_periodo: "mes" }),
        juicio(),
      );

      // Punto medio anual 31200 EUR: (31200 - 20000) / (35000 - 20000) = 0,7467.
      expect(variable(resultado, "sueldo")).toEqual({
        variable: "sueldo",
        peso: 10,
        factor: 0.75,
        puntos: 7.47,
        detalle: "medio 31200 EUR",
      });
    });

    it("sueldo: un periodo por dia o por hora no se convierte y cuenta como sin dato", () => {
      const porDia = calcularPuntuacion(
        oferta(),
        perfilReal,
        datos({ sueldo_min: 100, sueldo_max: 120, sueldo_moneda: "EUR", sueldo_periodo: "dia" }),
        juicio(),
      );
      const porHora = calcularPuntuacion(
        oferta(),
        perfilReal,
        datos({ sueldo_min: 15, sueldo_max: 20, sueldo_moneda: "EUR", sueldo_periodo: "hora" }),
        juicio(),
      );

      expect(variable(porDia, "sueldo")).toMatchObject({ factor: 0.5, detalle: "sin dato" });
      expect(variable(porHora, "sueldo")).toMatchObject({ factor: 0.5, detalle: "sin dato" });
    });

    it("tipo_empresa: otra vale 0,3 del peso 5", () => {
      const resultado = calcularPuntuacion(oferta(), perfilReal, datos(), juicio({ tipo_empresa: "otra" }));

      expect(variable(resultado, "tipo_empresa")).toEqual({
        variable: "tipo_empresa",
        peso: 5,
        factor: 0.3,
        puntos: 1.5,
        detalle: "otra",
      });
    });

    it("contrato: temporal con opcion a indefinido vale 0,8 del peso 5", () => {
      const resultado = calcularPuntuacion(
        oferta(),
        perfilReal,
        datos({ contrato: "temporal_con_opcion_a_indefinido" }),
        juicio(),
      );

      expect(variable(resultado, "contrato")).toEqual({
        variable: "contrato",
        peso: 5,
        factor: 0.8,
        puntos: 4,
        detalle: "temporal_con_opcion_a_indefinido",
      });
    });

    it("contrato: null cuenta como desconocido", () => {
      const resultado = calcularPuntuacion(oferta(), perfilReal, datos({ contrato: null }), juicio());

      expect(variable(resultado, "contrato")).toMatchObject({
        factor: perfilReal.baremo.factores.contrato.desconocido,
        detalle: "desconocido",
      });
    });

    it("experiencia: 2 anos pedidos quedan dentro del aviso y valen 1", () => {
      const resultado = calcularPuntuacion(
        oferta({ texto: "2 anos de experiencia con Terraform. " + TEXTO_NEUTRO }),
        perfilReal,
        datos({ experiencia_anos_min: 2, experiencia_anos_max: 2 }),
        juicio(),
      );

      expect(variable(resultado, "experiencia")).toEqual({
        variable: "experiencia",
        peso: 5,
        factor: 1,
        puntos: 5,
        detalle: "2 anos",
      });
    });

    it("experiencia: con rango usa el minimo (2-5 anos da 2 anos)", () => {
      const resultado = calcularPuntuacion(
        oferta(),
        perfilReal,
        datos({ experiencia_anos_min: 2, experiencia_anos_max: 5 }),
        juicio(),
      );

      expect(variable(resultado, "experiencia")).toEqual({
        variable: "experiencia",
        peso: 5,
        factor: 1,
        puntos: 5,
        detalle: "2 anos",
      });
    });

    it("experiencia: 5 anos pedidos restan 0,25 por cada ano sobre el aviso (0,5)", () => {
      const resultado = calcularPuntuacion(
        oferta(),
        perfilReal,
        datos({ experiencia_anos_min: 5, experiencia_anos_max: null }),
        juicio(),
      );

      expect(variable(resultado, "experiencia")).toEqual({
        variable: "experiencia",
        peso: 5,
        factor: 0.5,
        puntos: 2.5,
        detalle: "5 anos",
      });
    });

    it("experiencia: 7 o mas anos pedidos llegan a 0", () => {
      const resultado = calcularPuntuacion(
        oferta(),
        perfilReal,
        datos({ experiencia_anos_min: 8, experiencia_anos_max: null }),
        juicio(),
      );

      expect(variable(resultado, "experiencia")).toEqual({
        variable: "experiencia",
        peso: 5,
        factor: 0,
        puntos: 0,
        detalle: "8 anos",
      });
    });

    it("experiencia: sin anos (null) vale 1 y detalle no indica", () => {
      const resultado = calcularPuntuacion(oferta(), perfilReal, datos(), juicio());

      expect(variable(resultado, "experiencia")).toEqual({
        variable: "experiencia",
        peso: 5,
        factor: 1,
        puntos: 5,
        detalle: "no indica",
      });
    });
  });

  describe("penalizaciones", () => {
    it("aleman obligatorio resta la penalizacion de idioma no compatible con detalle no_compatible", () => {
      const resultado = calcularPuntuacion(
        oferta(),
        perfilReal,
        datos({ idiomas_exigidos: [{ idioma: "de", nivel: "avanzado", obligatorio: true }] }),
        juicio(),
      );

      expect(resultado.desglose.penalizaciones).toEqual([
        { variable: "idioma_no_compatible", puntos: 60, detalle: "no_compatible" },
      ]);
    });

    it("aleman no obligatorio no penaliza", () => {
      const resultado = calcularPuntuacion(
        oferta(),
        perfilReal,
        datos({ idiomas_exigidos: [{ idioma: "de", nivel: "basico", obligatorio: false }] }),
        juicio(),
      );

      expect(resultado.desglose.penalizaciones).toEqual([]);
    });

    it("espanol e ingles obligatorios no penalizan", () => {
      const resultado = calcularPuntuacion(
        oferta(),
        perfilReal,
        datos({
          idiomas_exigidos: [
            { idioma: "es", nivel: "nativo", obligatorio: true },
            { idioma: "en", nivel: "avanzado", obligatorio: true },
          ],
        }),
        juicio(),
      );

      expect(resultado.desglose.penalizaciones).toEqual([]);
    });

    it("resta la penalizacion de region no compatible", () => {
      const resultado = calcularPuntuacion(
        oferta(),
        perfilReal,
        datos(),
        juicio({ region_contratacion: "no_compatible" }),
      );

      expect(resultado.desglose.penalizaciones).toEqual([
        { variable: "region_no_compatible", puntos: 60, detalle: "no_compatible" },
      ]);
    });

    it("aplica el huso no compatible en remoto", () => {
      const resultado = calcularPuntuacion(
        oferta(),
        perfilReal,
        datos({ zona_ubicacion: "remoto_global", modalidad: "remoto" }),
        juicio({ huso_horario: "no_compatible" }),
      );

      expect(resultado.desglose.penalizaciones).toEqual([
        { variable: "huso_no_compatible", puntos: 20, detalle: "no_compatible" },
      ]);
    });

    it("no aplica el huso no compatible en presencial", () => {
      const resultado = calcularPuntuacion(
        oferta(),
        perfilReal,
        datos({ zona_ubicacion: "espana", modalidad: "presencial" }),
        juicio({ huso_horario: "no_compatible" }),
      );

      expect(resultado.desglose.penalizaciones).toEqual([]);
    });

    it("no aplica el huso no compatible si la modalidad es null", () => {
      const resultado = calcularPuntuacion(
        oferta(),
        perfilReal,
        datos({ modalidad: null }),
        juicio({ huso_horario: "no_compatible" }),
      );

      expect(resultado.desglose.penalizaciones).toEqual([]);
    });

    it("sin incompatibilidades no hay penalizaciones", () => {
      const resultado = calcularPuntuacion(oferta(), perfilReal, datos(), juicio());

      expect(resultado.desglose.penalizaciones).toEqual([]);
    });
  });

  describe("cotas del total", () => {
    it("una oferta con todo al minimo y penalizaciones queda en 0 y no baja de 0", () => {
      const resultado = calcularPuntuacion(
        oferta(),
        perfilReal,
        datos({
          zona_ubicacion: "fuera_de_europa",
          modalidad: "presencial",
          sueldo_min: 10000,
          sueldo_max: 12000,
          sueldo_moneda: "EUR",
          sueldo_periodo: "ano",
          contrato: "freelance",
          idiomas_exigidos: [{ idioma: "de", nivel: "nativo", obligatorio: true }],
        }),
        juicio({
          puesto: "fuera",
          aprendizaje: "bajo",
          tipo_empresa: "otra",
          region_contratacion: "no_compatible",
          huso_horario: "compatible",
        }),
      );

      expect(resultado.puntuacion).toBe(0);
      expect(resultado.desglose.total).toBe(0);
    });

    it("el total no pasa de 100 aunque la suma de puntos lo supere", () => {
      // Perfil fuera de la validacion a proposito: un factor de 5 hace que la suma supere 100.
      const perfilForzado: Perfil = structuredClone(perfilReal);
      perfilForzado.baremo.factores.ubicacion.granada = 5;

      const resultado = calcularPuntuacion(
        oferta(),
        perfilForzado,
        datos({ zona_ubicacion: "granada", modalidad: "presencial" }),
        juicio(),
      );

      expect(resultado.puntuacion).toBe(100);
      expect(resultado.desglose.total).toBe(100);
    });

    it("una oferta con todos los factores al maximo y sin penalizaciones da 100", () => {
      const resultado = calcularPuntuacion(
        oferta({ texto: "Despliegues en AWS con firewalls. 2 anos de experiencia. " + TEXTO_NEUTRO }),
        perfilReal,
        datos({
          zona_ubicacion: "granada",
          modalidad: "presencial",
          sueldo_min: 35000,
          sueldo_max: 40000,
          sueldo_moneda: "EUR",
          sueldo_periodo: "ano",
          experiencia_anos_min: 2,
        }),
        juicio(),
      );

      expect(resultado.puntuacion).toBe(100);
    });
  });

  describe("ejemplos del analisis (docs/producto/baremo-de-puntuacion.md)", () => {
    it("ejemplo 1, cloud engineer junior hibrido en Granada: 95", () => {
      const resultado = calcularPuntuacion(
        oferta({
          titulo: "Cloud Engineer Junior",
          texto: "Trabajaras con AWS y redes. Pedimos 2 anos de experiencia. " + TEXTO_NEUTRO,
        }),
        perfilReal,
        datos({
          zona_ubicacion: "granada",
          modalidad: "hibrido",
          sueldo_min: 26000,
          sueldo_max: 30000,
          sueldo_moneda: "EUR",
          sueldo_periodo: "ano",
          experiencia_anos_min: 2,
        }),
        juicio(),
      );

      expect(resultado.puntuacion).toBe(95);
      expect(resultado.desglose.total).toBe(95);
      expect(variable(resultado, "sueldo")).toMatchObject({ factor: 0.53, puntos: 5.33 });
      expect(variable(resultado, "ambitos").detalle).toBe("AWS y cloud, Redes y ciberseguridad");
    });

    it("ejemplo 2, network engineer presencial en Madrid sin sueldo: 62", () => {
      const resultado = calcularPuntuacion(
        oferta({
          titulo: "Network Engineer",
          texto: "Administracion de redes y firewalls. " + TEXTO_NEUTRO,
        }),
        perfilReal,
        datos({ zona_ubicacion: "espana", modalidad: "presencial" }),
        juicio({ puesto: "aceptable", aprendizaje: "medio", tipo_empresa: "preferida" }),
      );

      expect(resultado.puntuacion).toBe(62);
      expect(resultado.desglose.total).toBe(62);
      expect(variable(resultado, "sueldo").detalle).toBe("sin dato");
    });

    it("ejemplo 3, SRE remoto worldwide en USD con huso incompatible: 41", () => {
      const resultado = calcularPuntuacion(
        oferta({
          titulo: "Site Reliability Engineer",
          texto: "Startup. Trabajo con AWS. Pedimos 5 anos de experiencia. Solapamiento con el horario del Pacifico. " + TEXTO_NEUTRO,
        }),
        perfilReal,
        datos({
          zona_ubicacion: "remoto_global",
          modalidad: "remoto",
          sueldo_min: 60000,
          sueldo_max: 80000,
          sueldo_moneda: "USD",
          sueldo_periodo: "ano",
          contrato: "freelance",
          experiencia_anos_min: 5,
        }),
        juicio({
          puesto: "aceptable",
          aprendizaje: "medio",
          tipo_empresa: "posible",
          huso_horario: "no_compatible",
        }),
      );

      expect(resultado.puntuacion).toBe(41);
      expect(resultado.desglose.total).toBe(41);
      expect(resultado.desglose.penalizaciones).toEqual([
        { variable: "huso_no_compatible", puntos: 20, detalle: "no_compatible" },
      ]);
      expect(variable(resultado, "ubicacion")).toMatchObject({ factor: 0.6, puntos: 12 });
      expect(variable(resultado, "experiencia")).toMatchObject({ factor: 0.5, puntos: 2.5 });
    });

    it("ejemplo 4, platform engineer remoto en Alemania con aleman obligatorio: 15", () => {
      const resultado = calcularPuntuacion(
        oferta({
          titulo: "Platform Engineer",
          texto: "Equipo de cloud. Exigimos aleman C1.",
        }),
        perfilReal,
        datos({
          zona_ubicacion: "remoto_europa",
          modalidad: "remoto",
          contrato: null,
          idiomas_exigidos: [{ idioma: "de", nivel: "intermedio", obligatorio: true }],
        }),
        juicio({
          aprendizaje: "medio",
          tipo_empresa: "desconocida",
        }),
      );

      expect(resultado.puntuacion).toBe(15);
      expect(resultado.desglose.total).toBe(15);
      expect(variable(resultado, "ubicacion")).toMatchObject({ factor: 0.85, puntos: 17 });
      expect(resultado.desglose.penalizaciones).toEqual([
        { variable: "idioma_no_compatible", puntos: 60, detalle: "no_compatible" },
      ]);
    });
  });

  describe("desglose", () => {
    it("registra la version, la prioridad y el total", () => {
      const resultado = calcularPuntuacion(oferta(), perfilReal, datos(), juicio());

      expect(resultado.desglose).toMatchObject({
        version: 1,
        prioridad: "aprender",
        total: resultado.puntuacion,
      });
    });

    it("usa el juego de pesos de la prioridad sueldo", () => {
      const perfilSueldo: Perfil = { ...perfilReal, prioridad_principal: "sueldo" };

      const resultado = calcularPuntuacion(
        oferta(),
        perfilSueldo,
        datos({ sueldo_min: 26000, sueldo_max: 30000, sueldo_moneda: "EUR", sueldo_periodo: "ano" }),
        juicio(),
      );

      expect(resultado.desglose.prioridad).toBe("sueldo");
      expect(variable(resultado, "sueldo")).toMatchObject({ peso: 30, factor: 0.53, puntos: 16 });
      expect(variable(resultado, "puesto").peso).toBe(20);
    });
  });

  describe("idempotencia y entradas", () => {
    it("dos llamadas con la misma entrada dan el mismo resultado", () => {
      const o = oferta({ ubicacion: "Madrid" });
      const d = datos({ zona_ubicacion: "espana", modalidad: "presencial", sueldo_min: 26000, sueldo_max: 30000, sueldo_moneda: "EUR", sueldo_periodo: "ano" });
      const j = juicio({ aprendizaje: "medio" });

      const primera = calcularPuntuacion(o, perfilReal, d, j);
      const segunda = calcularPuntuacion(o, perfilReal, d, j);

      expect(segunda).toEqual(primera);
    });

    it("no modifica la oferta, el perfil, los datos ni la valoracion", () => {
      const o = oferta({
        titulo: "Cloud Engineer",
        texto: "AWS y firewalls. 3 anos de experiencia. " + TEXTO_NEUTRO,
      });
      const d = datos({
        zona_ubicacion: "espana",
        modalidad: "presencial",
        sueldo_min: 30000,
        sueldo_max: 40000,
        sueldo_moneda: "EUR",
        sueldo_periodo: "ano",
        experiencia_anos_min: 3,
        idiomas_exigidos: [{ idioma: "de", nivel: "avanzado", obligatorio: true }],
      });
      const j = juicio({ huso_horario: "no_compatible" });
      const ofertaAntes = structuredClone(o);
      const perfilAntes = structuredClone(perfilReal);
      const datosAntes = structuredClone(d);
      const juicioAntes = structuredClone(j);

      calcularPuntuacion(o, perfilReal, d, j);

      expect(o).toEqual(ofertaAntes);
      expect(perfilReal).toEqual(perfilAntes);
      expect(d).toEqual(datosAntes);
      expect(j).toEqual(juicioAntes);
    });
  });
});
