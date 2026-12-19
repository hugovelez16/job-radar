import type { DesglosePuntuacion } from "@job-radar/db";
import type { OfertaNormalizada } from "../connectors/types.js";
import type { Perfil, VariableBaremo } from "./perfil.js";
import type { JuicioOferta } from "./prompt.js";
import { anosExperienciaPedidos, parsearSueldoAnualEur } from "./reglas.js";
import { contienePalabra, normalizarTexto } from "./texto.js";
import { clasificarUbicacion } from "./ubicacion.js";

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

function factorSueldo(oferta: OfertaNormalizada, perfil: Perfil): { factor: number; detalle: string } {
  const sueldo = parsearSueldoAnualEur(oferta.sueldo, perfil);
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

function factorExperiencia(oferta: OfertaNormalizada, perfil: Perfil): { factor: number; detalle: string } {
  const anos = anosExperienciaPedidos(oferta);
  const aviso = perfil.experiencia_pedida.aviso_sobre_anos;
  const resta = perfil.baremo.experiencia.resta_por_ano;
  return {
    factor: anos <= aviso ? 1 : Math.max(0, 1 - resta * (anos - aviso)),
    detalle: anos === 0 ? "no indica" : `${anos} anos`,
  };
}

// Puntuacion determinista a partir del juicio del modelo y de los datos de la oferta.
// Pura: no lee hora, red ni entorno, y no modifica oferta, perfil ni juicio.
export function calcularPuntuacion(
  oferta: OfertaNormalizada,
  perfil: Perfil,
  juicio: JuicioOferta,
): ResultadoBaremo {
  const prioridad = perfil.prioridad_principal;
  const pesos = perfil.baremo.pesos[prioridad];
  if (pesos === undefined) {
    throw new Error(`Falta el juego de pesos para la prioridad ${prioridad}`);
  }
  const factores = perfil.baremo.factores;

  const ubicacion = clasificarUbicacion(oferta.ubicacion, perfil);
  const factorUbicacion =
    ubicacion.nivel === "fuera_de_europa" || ubicacion.nivel === "remoto_fuera_de_europa"
      ? 0
      : factores.ubicacion[ubicacion.nivel];
  const ambitos = factorAmbitos(oferta, perfil);
  const sueldo = factorSueldo(oferta, perfil);
  const experiencia = factorExperiencia(oferta, perfil);

  const variables: VariableCalculada[] = [
    { variable: "puesto", peso: pesos.puesto, factor: factores.puesto[juicio.puesto], detalle: juicio.puesto },
    {
      variable: "aprendizaje",
      peso: pesos.aprendizaje,
      factor: factores.aprendizaje[juicio.aprendizaje],
      detalle: juicio.aprendizaje,
    },
    { variable: "ubicacion", peso: pesos.ubicacion, factor: factorUbicacion, detalle: ubicacion.nivel },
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
      factor: factores.contrato[juicio.contrato],
      detalle: juicio.contrato,
    },
    {
      variable: "experiencia",
      peso: pesos.experiencia,
      factor: experiencia.factor,
      detalle: experiencia.detalle,
    },
  ];

  const penalizacionesCalculadas: PenalizacionCalculada[] = [
    { clave: "idioma_no_compatible", aplica: juicio.idioma === "no_compatible" },
    { clave: "region_no_compatible", aplica: juicio.region_contratacion === "no_compatible" },
    {
      clave: "huso_no_compatible",
      aplica: juicio.huso_horario === "no_compatible" && ubicacion.modalidad === "remoto",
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
