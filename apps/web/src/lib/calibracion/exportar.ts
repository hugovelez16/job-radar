import type { DesglosePuntuacion, OfertaCalibracion } from "@job-radar/db";
import { ORDEN_ESTADOS } from "./calcular";

const TITULO_DOCUMENTO = "# Decisiones de calibracion";

// Una linea de texto libre: sin saltos ni espacios repetidos.
function colapsar(texto: string): string {
  return texto.replace(/\s+/g, " ").trim();
}

// Solo nombres y puntos del desglose; el campo detalle nunca sale.
function textoDesglose(desglose: DesglosePuntuacion | null): string {
  if (desglose === null) {
    return "sin desglose";
  }
  const partes = [
    ...desglose.variables.map((variable) => `${colapsar(variable.variable)} ${variable.puntos}`),
    ...desglose.penalizaciones.map((penalizacion) => `${colapsar(penalizacion.variable)} ${penalizacion.puntos}`),
  ];
  return partes.join(", ");
}

function lineasOferta(oferta: OfertaCalibracion): string[] {
  const lineas = [
    "",
    `### ${colapsar(oferta.titulo)} (${colapsar(oferta.empresa)})`,
    `- Puntuacion: ${oferta.puntuacion}`,
    `- Desglose: ${textoDesglose(oferta.desglose)}`,
  ];
  if (oferta.nota !== null) {
    lineas.push("- Nota:");
    for (const linea of oferta.nota.split(/\r?\n/)) {
      lineas.push(linea === "" ? "  >" : `  > ${linea}`);
    }
  }
  return lineas;
}

// Markdown de las decisiones calibrables, agrupadas por estado. No incluye texto de la oferta ni detalle del desglose.
export function generarMarkdownCalibracion(decisiones: readonly OfertaCalibracion[]): string {
  const lineas = [TITULO_DOCUMENTO];
  for (const estado of ORDEN_ESTADOS) {
    const delEstado = decisiones.filter((oferta) => oferta.estado === estado);
    if (delEstado.length === 0) {
      continue;
    }
    lineas.push("", `## ${estado}`);
    for (const oferta of delEstado) {
      lineas.push(...lineasOferta(oferta));
    }
  }
  return lineas.join("\n");
}
