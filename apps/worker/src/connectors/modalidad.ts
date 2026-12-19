import { detectarModalidad } from "@job-radar/db";

const ETIQUETAS = {
  remoto: { sufijo: "remoto", suelta: "Remoto" },
  hibrido: { sufijo: "hibrido", suelta: "Hibrido" },
  presencial: { sufijo: "presencial", suelta: "Presencial" },
} as const;

/**
 * Incorpora al texto de la ubicacion la modalidad estructurada del ATS cuando la
 * ubicacion no la expresa ya. La modalidad no se guarda aparte en la base de datos.
 */
export function ubicacionConModalidad(ubicacion: string, modalidadAts: string | undefined): string {
  const delAts = detectarModalidad({ modalidadAts });
  if (delAts === "desconocida" || detectarModalidad({ ubicacion }) !== "desconocida") {
    return ubicacion;
  }
  const etiqueta = ETIQUETAS[delAts];
  return ubicacion.trim() === "" ? etiqueta.suelta : `${ubicacion} (${etiqueta.sufijo})`;
}
