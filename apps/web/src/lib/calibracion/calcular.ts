import type { OfertaCalibracion } from "@job-radar/db";

// Una oferta descartada con puntuacion igual o superior a este umbral es una discrepancia.
export const UMBRAL_PUNTUACION_ALTA = 70;
// Una oferta positiva con puntuacion igual o inferior a este umbral es una discrepancia.
export const UMBRAL_PUNTUACION_BAJA = 40;
// Minimo de ofertas en cada grupo para que las medias sean orientativas.
export const MINIMO_POR_GRUPO = 10;

export interface MediaGrupo {
  puntos: number;
  factor: number;
}

export interface VariableCalibracion {
  variable: string;
  // Medias solo con las ofertas del grupo cuyo desglose incluye la variable; null si no hay ninguna.
  positivas: MediaGrupo | null;
  descartadas: MediaGrupo | null;
  // Positivas menos descartadas; null si la variable falta en alguno de los dos grupos.
  diferenciaPuntos: number | null;
  diferenciaFactor: number | null;
}

export interface NotasPorEstado {
  estado: OfertaCalibracion["estado"];
  // Solo ofertas con nota, en el orden de entrada.
  ofertas: OfertaCalibracion[];
}

export interface Calibracion {
  totalPositivas: number;
  totalDescartadas: number;
  // Positivas mas descartadas.
  totalDecisiones: number;
  // Decisiones con nota no vacia.
  conNota: number;
  // Solo estados con al menos una oferta con nota, en orden fijo.
  notasPorEstado: NotasPorEstado[];
  // Todas las decisiones calibrables, con o sin nota, en el orden de entrada.
  decisiones: OfertaCalibracion[];
  // Ofertas de ambos grupos sin desglose; no entran en las medias.
  sinDesglose: number;
  pocosDatos: boolean;
  // Ordenadas por diferencia absoluta de puntos descendente; las null al final.
  variables: VariableCalibracion[];
  discrepancias: OfertaCalibracion[];
}

type Grupo = "positivas" | "descartadas";

export const ORDEN_ESTADOS: readonly OfertaCalibracion["estado"][] = [
  "interesa",
  "aplicada",
  "entrevista",
  "descartada",
];

interface Acumulador {
  puntos: number;
  factor: number;
  cuenta: number;
}

const ESTADOS_POSITIVOS: ReadonlySet<OfertaCalibracion["estado"]> = new Set([
  "interesa",
  "aplicada",
  "entrevista",
]);

function grupoDe(oferta: OfertaCalibracion): Grupo | null {
  if (oferta.estado === "descartada") {
    return "descartadas";
  }
  return ESTADOS_POSITIVOS.has(oferta.estado) ? "positivas" : null;
}

function acumulador(): Acumulador {
  return { puntos: 0, factor: 0, cuenta: 0 };
}

function media(acumulado: Acumulador | undefined): MediaGrupo | null {
  if (!acumulado || acumulado.cuenta === 0) {
    return null;
  }
  return {
    puntos: acumulado.puntos / acumulado.cuenta,
    factor: acumulado.factor / acumulado.cuenta,
  };
}

function diferencia(positivas: number | undefined, descartadas: number | undefined): number | null {
  if (positivas === undefined || descartadas === undefined) {
    return null;
  }
  return positivas - descartadas;
}

function ordenarVariables(a: VariableCalibracion, b: VariableCalibracion): number {
  const absA = a.diferenciaPuntos === null ? -Infinity : Math.abs(a.diferenciaPuntos);
  const absB = b.diferenciaPuntos === null ? -Infinity : Math.abs(b.diferenciaPuntos);
  if (absA !== absB) {
    return absB - absA;
  }
  return a.variable.localeCompare(b.variable);
}

// Funcion pura: cruza la puntuacion y el desglose de cada oferta con el estado que puso el propietario.
export function calcularCalibracion(ofertas: readonly OfertaCalibracion[]): Calibracion {
  let totalPositivas = 0;
  let totalDescartadas = 0;
  let sinDesglose = 0;
  const acumulados = new Map<string, Record<Grupo, Acumulador>>();
  const discrepancias: OfertaCalibracion[] = [];
  const decisiones: OfertaCalibracion[] = [];

  for (const oferta of ofertas) {
    const grupo = grupoDe(oferta);
    if (grupo === null) {
      continue;
    }
    decisiones.push(oferta);
    if (grupo === "positivas") {
      totalPositivas += 1;
    } else {
      totalDescartadas += 1;
    }

    const desglose = oferta.desglose;
    if (desglose === null) {
      sinDesglose += 1;
    } else {
      for (const variable of desglose.variables) {
        let porGrupo = acumulados.get(variable.variable);
        if (!porGrupo) {
          porGrupo = { positivas: acumulador(), descartadas: acumulador() };
          acumulados.set(variable.variable, porGrupo);
        }
        const destino = porGrupo[grupo];
        destino.puntos += variable.puntos;
        destino.factor += variable.factor;
        destino.cuenta += 1;
      }
    }

    const discrepante =
      (grupo === "descartadas" && oferta.puntuacion >= UMBRAL_PUNTUACION_ALTA) ||
      (grupo === "positivas" && oferta.puntuacion <= UMBRAL_PUNTUACION_BAJA);
    if (discrepante) {
      discrepancias.push(oferta);
    }
  }

  const variables: VariableCalibracion[] = [...acumulados.entries()].map(([variable, porGrupo]) => {
    const positivas = media(porGrupo.positivas);
    const descartadas = media(porGrupo.descartadas);
    return {
      variable,
      positivas,
      descartadas,
      diferenciaPuntos: diferencia(positivas?.puntos, descartadas?.puntos),
      diferenciaFactor: diferencia(positivas?.factor, descartadas?.factor),
    };
  });
  variables.sort(ordenarVariables);

  const conNotaTexto = decisiones.filter((oferta) => oferta.nota !== null);
  const notasPorEstado: NotasPorEstado[] = [];
  for (const estado of ORDEN_ESTADOS) {
    const conNotaDelEstado = conNotaTexto.filter((oferta) => oferta.estado === estado);
    if (conNotaDelEstado.length > 0) {
      notasPorEstado.push({ estado, ofertas: conNotaDelEstado });
    }
  }

  return {
    totalPositivas,
    totalDescartadas,
    totalDecisiones: totalPositivas + totalDescartadas,
    conNota: conNotaTexto.length,
    notasPorEstado,
    decisiones,
    sinDesglose,
    pocosDatos: totalPositivas < MINIMO_POR_GRUPO || totalDescartadas < MINIMO_POR_GRUPO,
    variables,
    discrepancias,
  };
}
