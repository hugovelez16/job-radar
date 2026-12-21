// Registra la incidencia de una migracion fallida. packages/db no depende del worker: el modulo
// se carga en ejecucion porque el migrador corre en la imagen del worker. Si falta, avisa con
// [WARNING] y no rechaza, para no ocultar el fallo de la migracion.

// Desde src/ y desde dist/ la ruta es la misma: packages/db -> raiz del repo.
export const MODULO_INCIDENCIA_MIGRACION = new URL(
  "../../../apps/worker/dist/incidencias/migracion.js",
  import.meta.url,
).href;

interface ModuloIncidenciaMigracion {
  registrarIncidenciaMigracion: (env: NodeJS.ProcessEnv, error: unknown) => Promise<void>;
}

export interface OpcionesRegistroMigracionFallida {
  cargar?: () => Promise<unknown>;
  log?: (mensaje: string) => void;
}

// Solo el nombre del error, limitado a caracteres seguros: el mensaje puede llevar secretos.
function nombreDe(error: unknown): string {
  const nombre = error instanceof Error ? error.name : "";
  return nombre.replace(/[^A-Za-z0-9_]/g, "").slice(0, 60) || "desconocido";
}

export async function registrarMigracionFallida(
  env: NodeJS.ProcessEnv,
  error: unknown,
  opciones: OpcionesRegistroMigracionFallida = {},
): Promise<void> {
  const log = opciones.log ?? ((mensaje: string) => console.error(mensaje));
  const cargar = opciones.cargar ?? (() => import(MODULO_INCIDENCIA_MIGRACION));
  try {
    const modulo = (await cargar()) as Partial<ModuloIncidenciaMigracion> | null | undefined;
    if (typeof modulo?.registrarIncidenciaMigracion !== "function") {
      throw new Error("el modulo no exporta registrarIncidenciaMigracion");
    }
    await modulo.registrarIncidenciaMigracion(env, error);
  } catch (fallo) {
    try {
      log(`[WARNING] No se pudo registrar la incidencia de migracion (${nombreDe(fallo)})`);
    } catch {
      // Sin canal de log no queda donde anotarlo; no se rechaza por ello.
    }
  }
}
