import type { DatosExtraidos } from "./extraccion.js";

// Comparacion de la extraccion con el conjunto de referencia (ADR-0008, seccion 6).

export interface DiferenciaReferencia {
  campo: string;
  esperado: unknown;
  obtenido: unknown;
}

// Campos objetivos que se comparan por igualdad. Las citas, los requisitos y la ubicacion
// normalizada varian entre ejecuciones y no se comparan.
const CAMPOS_ESCALARES = [
  "zona_ubicacion",
  "modalidad",
  "sueldo_min",
  "sueldo_max",
  "sueldo_moneda",
  "sueldo_periodo",
  "experiencia_anos_min",
  "experiencia_anos_max",
  "nivel_puesto",
  "contrato",
] as const;

// Idiomas como conjunto ordenado de idioma y obligatoriedad; el nivel no cuenta.
function clavesIdiomas(datos: DatosExtraidos): string[] {
  return datos.idiomas_exigidos
    .map((i) => `${i.idioma}:${i.obligatorio ? "obligatorio" : "deseable"}`)
    .sort();
}

export function compararConReferencia(
  esperado: DatosExtraidos,
  obtenido: DatosExtraidos,
): DiferenciaReferencia[] {
  const diferencias: DiferenciaReferencia[] = [];
  for (const campo of CAMPOS_ESCALARES) {
    if (esperado[campo] !== obtenido[campo]) {
      diferencias.push({ campo, esperado: esperado[campo], obtenido: obtenido[campo] });
    }
  }
  const idiomasEsperados = clavesIdiomas(esperado);
  const idiomasObtenidos = clavesIdiomas(obtenido);
  if (idiomasEsperados.join("|") !== idiomasObtenidos.join("|")) {
    diferencias.push({
      campo: "idiomas_exigidos",
      esperado: idiomasEsperados,
      obtenido: idiomasObtenidos,
    });
  }
  return diferencias;
}
