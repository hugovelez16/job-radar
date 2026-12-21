// Incidencia de un fallo al aplicar las migraciones (ADR-0007). Lo llama el migrador de packages/db
// desde la imagen del worker. Nunca rechaza: si el registro falla, lo anota con [WARNING].
import { createDb, registrarIncidencia } from "@job-radar/db";
import { crearAvisadorConIncidencias, type DatosRegistroIncidencia } from "./emisor.js";
import { sanearTexto, secretosDeEntorno } from "./sanear.js";

const DETALLE_MIGRACION = "Fallo al aplicar las migraciones de la base de datos";

// Tiempos maximos de la conexion de registro: el migrador no debe quedarse colgado.
const OPCIONES_CONEXION_MIGRACION = {
  connectionTimeoutMillis: 10_000,
  query_timeout: 10_000,
  statement_timeout: 10_000,
};

export interface OpcionesRegistroMigracion {
  registrar?: (datos: DatosRegistroIncidencia) => Promise<unknown>;
  log?: (mensaje: string) => void;
  ahora?: () => Date;
}

// Registro por defecto: abre una conexion propia, registra y la cierra.
async function registrarEnBaseDeDatos(
  env: NodeJS.ProcessEnv,
  datos: DatosRegistroIncidencia,
): Promise<void> {
  const url = env.DATABASE_URL;
  if (!url) {
    throw new Error("DATABASE_URL no esta definida");
  }
  const { db, pool } = createDb(url, OPCIONES_CONEXION_MIGRACION);
  try {
    await registrarIncidencia(db, datos);
  } finally {
    await pool.end();
  }
}

// Solo el nombre del error, saneado: el mensaje puede llevar secretos o rutas.
function nombreSeguro(error: unknown, secretos: readonly string[]): string {
  const nombre = error instanceof Error ? error.name : "desconocido";
  return sanearTexto(nombre, secretos) || "desconocido";
}

export async function registrarIncidenciaMigracion(
  env: NodeJS.ProcessEnv,
  error: unknown,
  opciones: OpcionesRegistroMigracion = {},
): Promise<void> {
  const log = opciones.log ?? ((mensaje: string) => console.error(mensaje));
  const secretos = secretosDeEntorno(env);
  const anotar = (mensaje: string): void => {
    try {
      log(mensaje);
    } catch {
      // Sin canal de log no queda donde anotarlo; no se rechaza por ello.
    }
  };
  const avisoFallido = (fallo: unknown): void =>
    anotar(
      `[WARNING] No se pudo registrar la incidencia de migracion (${nombreSeguro(fallo, secretos)})`,
    );

  // El emisor no ve el rechazo del registro: se anota aqui con [WARNING] y el emisor no emite [ERROR].
  const registrar = async (datos: DatosRegistroIncidencia): Promise<void> => {
    try {
      const registro = opciones.registrar ?? ((d) => registrarEnBaseDeDatos(env, d));
      await registro(datos);
    } catch (fallo) {
      avisoFallido(fallo);
    }
  };

  try {
    const emisor = crearAvisadorConIncidencias({
      avisador: null,
      registrar,
      secretos,
      shaImagen: env.BUILD_SHA ?? null,
      ahora: opciones.ahora ?? (() => new Date()),
      log: { error: anotar },
    });
    await emisor.fallo("migracion", DETALLE_MIGRACION, { error });
  } catch (fallo) {
    avisoFallido(fallo);
  }
}
