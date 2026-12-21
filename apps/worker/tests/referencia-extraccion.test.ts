// Conjunto de referencia de calidad de la extraccion (ADR-0008, seccion 6; issue #163, pieza 2).
//
// Las ofertas de tests/referencia/ofertas-referencia.json son sinteticas y anonimizadas. Cada una
// lleva los datos extraidos esperados, la valoracion, el filtro duro y la puntuacion que da el
// baremo con el perfil real. Este fichero hace dos cosas:
//
//   1. Comprobaciones deterministas (siempre se ejecutan, sin red ni modelo): esquema, citas de
//      evidencia, filtro duro, puntuacion del baremo, anonimizacion y cobertura de los casos.
//   2. Referencia viva (se salta por defecto): llama a `claude -p` con cada oferta y compara los
//      campos objetivos con lo esperado. Se ejecuta al cambiar prompt, esquema o modelo con:
//
//        REFERENCIA_VIVA=1 CLAUDE_CODE_OAUTH_TOKEN=... npm test -w @job-radar/worker -- referencia-extraccion
//
//      Consume 20 llamadas del tope diario (una por oferta).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { OfertaNormalizada } from "../src/connectors/types.js";
import { calcularPuntuacion } from "../src/scoring/baremo.js";
import { leerConfigClaude, puntuarOferta, TopeDiario } from "../src/scoring/claude.js";
import {
  datosExtraidosSchema,
  salidaExtraccionSchema,
  verificarEvidencias,
  VERSION_EXTRACCION,
  type DatosExtraidos,
} from "../src/scoring/extraccion.js";
import { cargarPerfil } from "../src/scoring/perfil.js";
import type { JuicioOferta } from "../src/scoring/prompt.js";
import { compararConReferencia } from "../src/scoring/referencia.js";
import { evaluarFiltroDuro } from "../src/scoring/reglas.js";
import { datosDe } from "./helpers/extraccion.js";

interface OfertaReferencia {
  id: string;
  caso: string;
  oferta: OfertaNormalizada;
  esperado: {
    datos_extraidos: DatosExtraidos;
    valoracion: JuicioOferta;
    filtro_duro: "pasar" | "descartar";
    puntuacion: number;
  };
}

interface ConjuntoReferencia {
  version_extraccion: number;
  ofertas: OfertaReferencia[];
}

const RUTA_PERFIL_REAL = fileURLToPath(new URL("../../../config/perfil.yaml", import.meta.url));
const RUTA_REFERENCIA = fileURLToPath(new URL("./referencia/ofertas-referencia.json", import.meta.url));

const perfilReal = cargarPerfil(RUTA_PERFIL_REAL);
const conjunto = JSON.parse(readFileSync(RUTA_REFERENCIA, "utf8")) as ConjuntoReferencia;
const ofertas = conjunto.ofertas;

const TOTAL_OFERTAS = 20;
const MOTIVOS_RELLENO = ["Motivo de referencia"];

// Todas las cadenas de un valor JSON, con su ruta, para revisar la anonimizacion.
function cadenasDe(valor: unknown, ruta = ""): { ruta: string; texto: string }[] {
  if (typeof valor === "string") {
    return [{ ruta, texto: valor }];
  }
  if (Array.isArray(valor)) {
    return valor.flatMap((elemento, indice) => cadenasDe(elemento, `${ruta}[${indice}]`));
  }
  if (valor !== null && typeof valor === "object") {
    return Object.entries(valor).flatMap(([clave, hijo]) =>
      cadenasDe(hijo, ruta === "" ? clave : `${ruta}.${clave}`),
    );
  }
  return [];
}

const PATRON_CORREO = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/;
// Telefonos con separadores (612 345 678, +34 612 345 678, 91-123-45-67) o 9 digitos seguidos.
const PATRON_TELEFONO = /(?:\+\d{1,3}[\s.-]?)?(?:\d{2,3}[\s.-]){2,}\d{2,4}|\+\d[\d\s]{8,}|\b\d{9,}\b/;
const PATRON_URL = /https?:\/\/[^\s"']+/gi;
const PATRON_DOMINIO =
  /\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|io|es|eu|dev|app|co|uk|de|fr|info|biz|cloud|tech)\b/i;

describe("conjunto de referencia: forma global", () => {
  it(`tiene exactamente ${TOTAL_OFERTAS} ofertas`, () => {
    expect(ofertas).toHaveLength(TOTAL_OFERTAS);
  });

  it("los ids son unicos y los identificadores externos no se repiten", () => {
    const ids = ofertas.map((o) => o.id);
    expect(new Set(ids).size).toBe(ids.length);
    const externos = ofertas.map((o) => `${o.oferta.ats}/${o.oferta.slug}/${o.oferta.idExterno}`);
    expect(new Set(externos).size).toBe(externos.length);
  });

  it("la version del conjunto coincide con VERSION_EXTRACCION", () => {
    expect(
      conjunto.version_extraccion,
      "revisa el conjunto de referencia: ha cambiado el prompt o el esquema",
    ).toBe(VERSION_EXTRACCION);
  });

  it("los textos tienen entre 400 y 1200 caracteres", () => {
    for (const { id, oferta } of ofertas) {
      expect(oferta.texto.length, `longitud del texto de ${id}`).toBeGreaterThanOrEqual(400);
      expect(oferta.texto.length, `longitud del texto de ${id}`).toBeLessThanOrEqual(1200);
    }
  });
});

describe("conjunto de referencia: cobertura de casos obligatorios", () => {
  const datos = (): { id: string; d: DatosExtraidos; oferta: OfertaNormalizada }[] =>
    ofertas.map((o) => ({ id: o.id, d: o.esperado.datos_extraidos, oferta: o.oferta }));

  function alMenosUna(descripcion: string, predicado: (e: { id: string; d: DatosExtraidos; oferta: OfertaNormalizada }) => boolean): void {
    it(descripcion, () => {
      expect(datos().some(predicado), `ninguna oferta cubre: ${descripcion}`).toBe(true);
    });
  }

  alMenosUna("Getafe (#162): zona espana con Getafe en titulo o ubicacion", ({ d, oferta }) =>
    d.zona_ubicacion === "espana" && /getafe/i.test(`${oferta.titulo} ${oferta.ubicacion}`),
  );
  alMenosUna("Granada presencial", ({ d }) => d.zona_ubicacion === "granada" && d.modalidad === "presencial");
  alMenosUna("remoto Espana", ({ d }) => d.zona_ubicacion === "remoto_espana");
  alMenosUna("remoto Europa", ({ d }) => d.zona_ubicacion === "remoto_europa");
  alMenosUna("remoto global", ({ d }) => d.zona_ubicacion === "remoto_global");
  alMenosUna("remoto limitado a EE. UU. (remoto_fuera_de_europa)", ({ d }) => d.zona_ubicacion === "remoto_fuera_de_europa");
  alMenosUna("presencial fuera de Europa", ({ d }) => d.zona_ubicacion === "fuera_de_europa");
  alMenosUna("sueldo en prosa: sin campo de sueldo y con cifras extraidas del texto", ({ d, oferta }) =>
    oferta.sueldo === undefined &&
    d.sueldo_min !== null &&
    d.sueldo_max !== null &&
    d.evidencias.sueldo !== null &&
    /mil euros/i.test(oferta.texto),
  );
  alMenosUna("sueldo por hora", ({ d }) => d.sueldo_periodo === "hora");
  alMenosUna("sueldo por dia", ({ d }) => d.sueldo_periodo === "dia");
  alMenosUna("sueldo ausente (todo null)", ({ d }) =>
    d.sueldo_min === null && d.sueldo_max === null && d.sueldo_moneda === null && d.sueldo_periodo === null,
  );
  alMenosUna("rango de experiencia (3-5 anos)", ({ d }) => d.experiencia_anos_min === 3 && d.experiencia_anos_max === 5);
  alMenosUna("experiencia solo minima", ({ d }) => d.experiencia_anos_min !== null && d.experiencia_anos_max === null);
  alMenosUna("ninguna experiencia (null)", ({ d }) => d.experiencia_anos_min === null && d.experiencia_anos_max === null);
  alMenosUna("aleman obligatorio", ({ d }) => d.idiomas_exigidos.some((i) => i.idioma === "de" && i.obligatorio));
  alMenosUna("ingles obligatorio y espanol deseable", ({ d }) =>
    d.idiomas_exigidos.some((i) => i.idioma === "en" && i.obligatorio) &&
    d.idiomas_exigidos.some((i) => i.idioma === "es" && !i.obligatorio),
  );
  alMenosUna("contrato temporal con opcion a indefinido", ({ d }) => d.contrato === "temporal_con_opcion_a_indefinido");
  alMenosUna("freelance", ({ d }) => d.contrato === "freelance");
  alMenosUna("nivel direccion_tecnica", ({ d }) => d.nivel_puesto === "direccion_tecnica");
  alMenosUna("nivel junior", ({ d }) => d.nivel_puesto === "junior");
  alMenosUna("oferta sin datos: zona, modalidad, sueldo y contrato null y nivel desconocido", ({ d }) =>
    d.zona_ubicacion === null &&
    d.modalidad === null &&
    d.sueldo_min === null &&
    d.sueldo_max === null &&
    d.contrato === null &&
    d.nivel_puesto === "desconocido" &&
    d.idiomas_exigidos.length === 0,
  );
  it("hay ofertas descartadas y ofertas que pasan el filtro duro", () => {
    const decisiones = new Set(ofertas.map((o) => o.esperado.filtro_duro));
    expect(decisiones.has("descartar")).toBe(true);
    expect(decisiones.has("pasar")).toBe(true);
  });
});

describe.each(ofertas)("referencia $id: $caso", (caso) => {
  const { id, oferta, esperado } = caso;

  it("(1) los datos esperados cumplen datosExtraidosSchema y salidaExtraccionSchema", () => {
    const datos = datosExtraidosSchema.safeParse(esperado.datos_extraidos);
    expect(datos.success, JSON.stringify(datos.error?.issues)).toBe(true);

    const salida = salidaExtraccionSchema.safeParse({
      datos_extraidos: esperado.datos_extraidos,
      valoracion: { ...esperado.valoracion, motivos: MOTIVOS_RELLENO },
    });
    expect(salida.success, JSON.stringify(salida.error?.issues)).toBe(true);
  });

  it("(2) las evidencias son citas literales de la oferta", () => {
    expect(verificarEvidencias(esperado.datos_extraidos, oferta)).toEqual([]);
  });

  it("(3) el filtro duro coincide con la decision esperada", () => {
    expect(evaluarFiltroDuro(esperado.datos_extraidos, perfilReal).decision).toBe(esperado.filtro_duro);
  });

  it("(4) el baremo da la puntuacion esperada", () => {
    const resultado = calcularPuntuacion(oferta, perfilReal, esperado.datos_extraidos, esperado.valoracion);
    expect(resultado.puntuacion, `regresion del baremo en ${id}`).toBe(esperado.puntuacion);
  });

  it("(5) no contiene correos, telefonos ni dominios distintos de example.invalid", () => {
    const cadenas = cadenasDe({ id, caso: caso.caso, oferta, esperado });
    for (const { ruta, texto } of cadenas) {
      expect(PATRON_CORREO.test(texto), `correo en ${id} ${ruta}`).toBe(false);
      expect(PATRON_TELEFONO.test(texto), `telefono en ${id} ${ruta}`).toBe(false);
      for (const url of texto.match(PATRON_URL) ?? []) {
        expect(
          /^https?:\/\/(?:[a-z0-9-]+\.)*example\.invalid(?:[/?#]|$)/i.test(url),
          `dominio ajeno en ${id} ${ruta}`,
        ).toBe(true);
      }
      expect(PATRON_DOMINIO.test(texto), `dominio ajeno en ${id} ${ruta}`).toBe(false);
    }
    expect(oferta.url, `url de ${id}`).toMatch(/^https:\/\/empleo\.example\.invalid\/[\w-]+$/);
  });
});

describe("compararConReferencia", () => {
  const base = (): DatosExtraidos =>
    datosDe({
      zona_ubicacion: "espana",
      ubicacion_normalizada: "Getafe, Madrid, Espana",
      modalidad: "hibrido",
      sueldo_min: 32000,
      sueldo_max: 38000,
      sueldo_moneda: "EUR",
      sueldo_periodo: "ano",
      experiencia_anos_min: 3,
      experiencia_anos_max: 5,
      nivel_puesto: "medio",
      idiomas_exigidos: [
        { idioma: "en", nivel: "avanzado", obligatorio: true },
        { idioma: "es", nivel: null, obligatorio: false },
      ],
      contrato: "indefinido",
    });

  it("datos iguales no dan diferencias", () => {
    expect(compararConReferencia(base(), base())).toEqual([]);
  });

  it("un campo distinto da una sola diferencia con ese campo, lo esperado y lo obtenido", () => {
    const obtenido = { ...base(), nivel_puesto: "senior" as const };
    expect(compararConReferencia(base(), obtenido)).toEqual([
      { campo: "nivel_puesto", esperado: "medio", obtenido: "senior" },
    ]);
  });

  it("detecta la diferencia de un campo nulo frente a un valor", () => {
    const obtenido = { ...base(), sueldo_periodo: null };
    expect(compararConReferencia(base(), obtenido)).toEqual([
      { campo: "sueldo_periodo", esperado: "ano", obtenido: null },
    ]);
  });

  it("varios campos distintos dan una diferencia por campo", () => {
    const obtenido = { ...base(), zona_ubicacion: "europa" as const, contrato: null, sueldo_max: 40000 };
    const campos = compararConReferencia(base(), obtenido)
      .map((d) => d.campo)
      .sort();
    expect(campos).toEqual(["contrato", "sueldo_max", "zona_ubicacion"]);
  });

  it("los idiomas en distinto orden no dan diferencias", () => {
    const obtenido = { ...base(), idiomas_exigidos: [...base().idiomas_exigidos].reverse() };
    expect(compararConReferencia(base(), obtenido)).toEqual([]);
  });

  it("los idiomas distintos dan una diferencia en idiomas_exigidos", () => {
    const obtenido = {
      ...base(),
      idiomas_exigidos: [{ idioma: "en", nivel: "avanzado" as const, obligatorio: false }],
    };
    const diferencias = compararConReferencia(base(), obtenido);
    expect(diferencias).toHaveLength(1);
    expect(diferencias[0]?.campo).toBe("idiomas_exigidos");
  });

  it("el nivel de idioma no cuenta: solo idioma y obligatorio", () => {
    const obtenido = {
      ...base(),
      idiomas_exigidos: [
        { idioma: "en", nivel: "nativo" as const, obligatorio: true },
        { idioma: "es", nivel: "basico" as const, obligatorio: false },
      ],
    };
    expect(compararConReferencia(base(), obtenido)).toEqual([]);
  });

  it("evidencias, requisitos y ubicacion_normalizada no se comparan", () => {
    const obtenido: DatosExtraidos = {
      ...base(),
      ubicacion_normalizada: "Madrid",
      requisitos_obligatorios: ["otro requisito"],
      requisitos_deseables: ["otro deseable"],
      evidencias: {
        ubicacion: "otra cita",
        modalidad: "otra cita",
        sueldo: "otra cita",
        experiencia: "otra cita",
        nivel_puesto: "otra cita",
        idiomas: "otra cita",
        contrato: "otra cita",
        requisitos: "otra cita",
      },
    };
    expect(compararConReferencia(base(), obtenido)).toEqual([]);
  });
});

interface DiferenciaViva {
  id: string;
  campo: string;
  esperado: unknown;
  obtenido: unknown;
}

describe.skipIf(!process.env.REFERENCIA_VIVA)("referencia viva contra claude -p", () => {
  it(
    "los campos objetivos extraidos coinciden con la referencia",
    async () => {
      const config = leerConfigClaude(process.env);
      const tope = new TopeDiario(TOTAL_OFERTAS);
      const diferencias: DiferenciaViva[] = [];

      for (const { id, oferta, esperado } of ofertas) {
        const resultado = await puntuarOferta(oferta, perfilReal, { config, tope });
        if (resultado.estado !== "puntuada") {
          diferencias.push({
            id,
            campo: "estado",
            esperado: "puntuada",
            obtenido: `${resultado.estado}: ${resultado.razon}`,
          });
          continue;
        }
        for (const diferencia of compararConReferencia(esperado.datos_extraidos, resultado.datosExtraidos)) {
          diferencias.push({ id, ...diferencia });
        }
      }

      const informe = diferencias
        .map((d) => `${d.id} | ${d.campo} | esperado=${JSON.stringify(d.esperado)} | obtenido=${JSON.stringify(d.obtenido)}`)
        .join("\n");
      expect(diferencias, `diferencias con la referencia:\n${informe}`).toEqual([]);
    },
    // Techo de tiempo por oferta (el maximo de CLAUDE_TIMEOUT_MS) para las 20 llamadas en serie.
    TOTAL_OFERTAS * 600_000,
  );
});
