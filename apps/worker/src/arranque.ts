import { createDb, crearRepositorioPasada } from "@job-radar/db";
import { conectores } from "./conectores.js";
import { ejecutarPasada } from "./run.js";
import { iniciarPlanificador, parsearHoras, ZONA_POR_DEFECTO } from "./scheduler.js";

function esperar(ms: number): Promise<void> {
  return new Promise((resolver) => setTimeout(resolver, ms));
}

function mensajeDe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Arranca el worker: planifica las pasadas segun JOB_RADAR_HORAS y se detiene
 * limpiamente con SIGTERM o SIGINT. No ejecuta ninguna pasada al arrancar.
 */
export async function arrancar(env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const url = env.DATABASE_URL;
  if (!url) {
    throw new Error("[ERROR] DATABASE_URL no definida");
  }

  const horas = parsearHoras(env.JOB_RADAR_HORAS);
  const { db, pool } = createDb(url);
  // Un error en un cliente inactivo del pool no debe tumbar el proceso.
  pool.on("error", (error: Error) => {
    console.error(`[ERROR] Error en el pool de base de datos: ${error.message}`);
  });
  const repositorio = crearRepositorioPasada(db);

  const planificador = iniciarPlanificador({
    horas,
    zona: ZONA_POR_DEFECTO,
    ejecutar: async () => {
      await ejecutarPasada({ repositorio, conectores, sleep: esperar, ahora: () => new Date() });
    },
    onError: (error) => {
      console.error(`[ERROR] Fallo en la pasada programada: ${mensajeDe(error)}`);
    },
  });

  console.log(
    `[INFO] Worker arrancado. Horas: ${horas.join(", ")} (${ZONA_POR_DEFECTO}). Proxima pasada: ${planificador.proximaEjecucion().toISOString()}`,
  );

  let cerrando = false;
  const apagar = (senal: NodeJS.Signals): void => {
    if (cerrando) {
      return;
    }
    cerrando = true;
    console.log(`[INFO] Senal ${senal} recibida: deteniendo el worker`);
    planificador.detener();
    pool
      .end()
      .catch((error: unknown) => {
        console.error(`[ERROR] No se pudo cerrar el pool de base de datos: ${mensajeDe(error)}`);
        process.exitCode = 1;
      })
      .finally(() => {
        process.exit();
      });
  };

  process.once("SIGTERM", apagar);
  process.once("SIGINT", apagar);
}
