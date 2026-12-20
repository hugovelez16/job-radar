// Version desplegada, tomada de las variables que el Dockerfile fija en el build.
// BUILD_SHA y BUILD_FECHA llegan vacias o ausentes fuera de la imagen (desarrollo local).

export interface VersionDesplegada {
  sha: string;
  fecha: string | null;
}

// Acepta process.env y objetos parciales; solo se leen BUILD_SHA y BUILD_FECHA.
export type EntornoVersion = Record<string, string | undefined>;

const SHA_CORTO = 7;
const SIN_SHA = "desarrollo";

function fechaValida(valor: string | undefined): string | null {
  const fecha = valor?.trim() ?? "";
  if (fecha === "" || Number.isNaN(new Date(fecha).getTime())) {
    return null;
  }
  return fecha;
}

export function obtenerVersion(entorno: EntornoVersion): VersionDesplegada {
  const sha = entorno.BUILD_SHA?.trim() ?? "";
  if (sha === "") {
    return { sha: SIN_SHA, fecha: null };
  }
  return { sha: sha.slice(0, SHA_CORTO), fecha: fechaValida(entorno.BUILD_FECHA) };
}
