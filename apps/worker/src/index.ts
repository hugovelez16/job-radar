import { pathToFileURL } from "node:url";
import { describirError } from "./incidencias/paquete.js";
import { sanearTexto, secretosDeEntorno } from "./incidencias/sanear.js";

export const nombre = "worker";

const MARCA_CONSULTA = "Failed query";

// Linea de consola para un fallo de arranque. Un mensaje que ya lleva "[ERROR] " se conserva,
// salvo que cite una consulta fallida: entonces solo se muestra la descripcion del error.
export function mensajeDeArranque(error: unknown, secretos: readonly string[]): string {
  if (
    error instanceof Error &&
    error.message.startsWith("[ERROR] ") &&
    !error.message.includes(MARCA_CONSULTA)
  ) {
    return sanearTexto(error.message, secretos);
  }
  return `[ERROR] ${describirError(error, secretos)}`;
}

// Solo arranca el worker cuando este fichero es el punto de entrada (node dist/index.js).
// La importacion dinamica evita cargar @job-radar/db al importar este modulo desde los tests.
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    const { arrancar } = await import("./arranque.js");
    await arrancar();
  } catch (error: unknown) {
    console.error(mensajeDeArranque(error, secretosDeEntorno(process.env)));
    process.exit(1);
  }
}
