import type { DesglosePuntuacion } from "@job-radar/db";
import type { OfertaNormalizada } from "../connectors/types.js";
import type { Perfil, VariableBaremo } from "./perfil.js";
import type { DatosExtraidos } from "./extraccion.js";
import type { JuicioOferta } from "./prompt.js";
import { sueldoAnualEurDeDatos } from "./reglas.js";
import { contienePalabra, normalizarTexto } from "./texto.js";

export interface ResultadoBaremo {
  puntuacion: number;
  desglose: DesglosePuntuacion;
}

type VariableDesglose = DesglosePuntuacion["variables"][number];
type PenalizacionDesglose = DesglosePuntuacion["penalizaciones"][number];

interface VariableCalculada {
  variable: VariableBaremo;
  peso: number;
  factor: number;
  detalle: string;
}

interface PenalizacionCalculada {
  clave: keyof Perfil["baremo"]["penalizaciones"];
  aplica: boolean;
}

function redondear2(valor: number): number {
  return Math.round(valor * 100) / 100;
}

function acotar01(valor: number): number {
  return Math.min(1, Math.max(0, valor));
}

function factorAmbitos(oferta: OfertaNormalizada, perfil: Perfil): { factor: number; detalle: string } {
  const texto = normalizarTexto(`${oferta.titulo} ${oferta.texto}`);
  const encontrados = perfil.ambitos_que_suben_puntuacion.filter((ambito) =>
    ambito.palabras_clave.some((palabra) => contienePalabra(texto, normalizarTexto(palabra))),
  );
  const factores = perfil.baremo.factores.ambitos;
  if (encontrados.length === 0) {
    return { factor: factores.ninguno, detalle: "ninguno" };
  }
  if (encontrados.length === 1) {
    return { factor: factores.uno, detalle: encontrados[0]?.nombre ?? "" };
  }
  return {
    factor: factores.dos_o_mas,
    detalle: encontrados.map((ambito) => ambito.nombre).join(", "),
  };
}

function factorSueldo(datos: DatosExtraidos, perfil: Perfil): { factor: number; detalle: string } {
  const sueldo = sueldoAnualEurDeDatos(datos, perfil);
  if (sueldo === null) {
    return { factor: perfil.baremo.sueldo.sin_dato, detalle: "sin dato" };
  }
  const medio = (sueldo.minimo + sueldo.maximo) / 2;
  const minimo = perfil.sueldo.minimo_orientativo;
  const objetivo = perfil.baremo.sueldo.objetivo;
  return {
    factor: acotar01((medio - minimo) / (objetivo - minimo)),
    detalle: `medio ${Math.round(medio)} ${perfil.sueldo.moneda}`,
  };
}

function factorExperiencia(datos: DatosExtraidos, perfil: Perfil): { factor: number; detalle: string } {
  const anos = datos.experiencia_anos_min ?? 0;
  const aviso = perfil.experiencia_pedida.aviso_sobre_anos;
  const resta = perfil.baremo.experiencia.resta_por_ano;
  return {
    factor: anos <= aviso ? 1 : Math.max(0, 1 - resta * (anos - aviso)),
    detalle: anos === 0 ? "no indica" : `${anos} anos`,
  };
}

// Idiomas que el candidato maneja: un idioma obligatorio distinto penaliza.
const IDIOMAS_COMPATIBLES = ["es", "en"];

// Puntuacion determinista a partir de los datos extraidos y la valoracion del modelo.
// La oferta solo aporta titulo y texto para los ambitos. Pura: no lee hora, red ni entorno,
// y no modifica oferta, perfil, datos ni valoracion.
export function calcularPuntuacion(
  oferta: OfertaNormalizada,
  perfil: Perfil,
  datos: DatosExtraidos,
  juicio: JuicioOferta,
): ResultadoBaremo {
  const prioridad = perfil.prioridad_principal;
  const pesos = perfil.baremo.pesos[prioridad];
  if (pesos === undefined) {
    throw new Error(`Falta el juego de pesos para la prioridad ${prioridad}`);
  }
  const factores = perfil.baremo.factores;

  const zona = datos.zona_ubicacion ?? "desconocida";
  const factorUbicacion =
    zona === "fuera_de_europa" || zona === "remoto_fuera_de_europa" ? 0 : factores.ubicacion[zona];
  const contrato = datos.contrato ?? "desconocido";
  const ambitos = factorAmbitos(oferta, perfil);
  const sueldo = factorSueldo(datos, perfil);
  const experiencia = factorExperiencia(datos, perfil);

  const variables: VariableCalculada[] = [
    { variable: "puesto", peso: pesos.puesto, factor: factores.puesto[juicio.puesto], detalle: juicio.puesto },
    {
      variable: "aprendizaje",
      peso: pesos.aprendizaje,
      factor: factores.aprendizaje[juicio.aprendizaje],
      detalle: juicio.aprendizaje,
    },
    { variable: "ubicacion", peso: pesos.ubicacion, factor: factorUbicacion, detalle: zona },
    { variable: "ambitos", peso: pesos.ambitos, factor: ambitos.factor, detalle: ambitos.detalle },
    { variable: "sueldo", peso: pesos.sueldo, factor: sueldo.factor, detalle: sueldo.detalle },
    {
      variable: "tipo_empresa",
      peso: pesos.tipo_empresa,
      factor: factores.tipo_empresa[juicio.tipo_empresa],
      detalle: juicio.tipo_empresa,
    },
    {
      variable: "contrato",
      peso: pesos.contrato,
      factor: factores.contrato[contrato],
      detalle: contrato,
    },
    {
      variable: "experiencia",
      peso: pesos.experiencia,
      factor: experiencia.factor,
      detalle: experiencia.detalle,
    },
  ];

  const penalizacionesCalculadas: PenalizacionCalculada[] = [
    {
      clave: "idioma_no_compatible",
      aplica: datos.idiomas_exigidos.some(
        (idioma) => idioma.obligatorio && !IDIOMAS_COMPATIBLES.includes(idioma.idioma),
      ),
    },
    { clave: "region_no_compatible", aplica: juicio.region_contratacion === "no_compatible" },
    {
      clave: "huso_no_compatible",
      aplica: juicio.huso_horario === "no_compatible" && datos.modalidad === "remoto",
    },
  ];
  const penalizaciones: PenalizacionDesglose[] = penalizacionesCalculadas
    .filter((penalizacion) => penalizacion.aplica)
    .map((penalizacion) => ({
      variable: penalizacion.clave,
      puntos: perfil.baremo.penalizaciones[penalizacion.clave],
      detalle: "no_compatible",
    }));

  const sumaPuntos = variables.reduce((total, v) => total + v.peso * v.factor, 0);
  const sumaPenalizaciones = penalizaciones.reduce((total, p) => total + p.puntos, 0);
  const total = Math.min(100, Math.max(0, Math.round(sumaPuntos - sumaPenalizaciones)));

  const desgloseVariables: VariableDesglose[] = variables.map((v) => ({
    variable: v.variable,
    peso: v.peso,
    factor: redondear2(v.factor),
    puntos: redondear2(v.peso * v.factor),
    detalle: v.detalle,
  }));

  return {
    puntuacion: total,
    desglose: {
      version: 1,
      prioridad,
      variables: desgloseVariables,
      penalizaciones,
      total,
    },
  };
}
