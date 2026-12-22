import { pathToFileURL } from "node:url";
import { MAX_LOTE_REEXTRACCION } from "./reextraccion.js";
import { describirError, sanearDetalle } from "./incidencias/paquete.js";
import { secretosDeEntorno } from "./incidencias/sanear.js";

// Convierte los argumentos de linea de comandos en ids de oferta. Lanza si no hay ids, si alguno
// no es un entero positivo, si se repiten o si superan el maximo del lote.
export function parsearIdsReextraccion(args: string[]): number[] {
  if (args.length === 0) {
    throw new Error("[ERROR] Indica al menos un id de oferta");
  }
  if (args.length > MAX_LOTE_REEXTRACCION) {
    throw new Error(`[ERROR] Maximo ${MAX_LOTE_REEXTRACCION} ofertas por lote, recibidas ${args.length}`);
  }
  const ids = args.map((arg) => {
    if (!/^[1-9][0-9]*$/.test(arg)) {
      throw new Error("[ERROR] Id de oferta no valido");
    }
    return Number(arg);
  });
  if (new Set(ids).size !== ids.length) {
    throw new Error("[ERROR] Hay ids de oferta repetidos");
  }
  return ids;
}

// Reextraccion a demanda de ofertas ya guardadas, sin peticiones a los portales.
// Uso: npm run reextraer -w @job-radar/worker -- <id> [<id>...]
export async function reextraerADemanda(
  args: string[],
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  const secretos = secretosDeEntorno(env);
  let ids: number[];
  try {
    ids = parsearIdsReextraccion(args);
  } catch (error: unknown) {
    const mensaje = error instanceof Error ? error.message : String(error);
    console.error(sanearDetalle(mensaje, secretos));
    process.exitCode = 1;
    return;
  }

  const url = env.DATABASE_URL;
  if (!url) {
    console.error("[ERROR] DATABASE_URL no definida");
    process.exitCode = 1;
    return;
  }

  // Carga dinamica para no cargar @job-radar/db al importar este modulo.
  const { createDb, crearRepositorioPasada, obtenerOfertaReextraible } = await import("@job-radar/db");
  const { prepararPuntuacion } = await import("./preparar-puntuacion.js");
  const { reextraerLote } = await import("./reextraccion.js");

  const { db, pool } = createDb(url);
  try {
    const puntuacion = await prepararPuntuacion(env, db);
    if (puntuacion === null) {
      console.error("[ERROR] Sin CLAUDE_CODE_OAUTH_TOKEN o con configuracion de Claude invalida");
      process.exitCode = 1;
      return;
    }

    const resultados = await reextraerLote(ids, {
      obtenerOferta: (id) => obtenerOfertaReextraible(db, id),
      repositorio: crearRepositorioPasada(db),
      puntuacion,
    });

    for (const resultado of resultados) {
      if (resultado.estado === "reextraida") {
        console.info(
          `[INFO] Oferta ${resultado.ofertaId}: reextraida (version ${resultado.version}, modelo ${resultado.modelo}, descartada ${resultado.descartada ? "si" : "no"})`,
        );
      } else if (resultado.estado === "no_encontrada") {
        console.warn(`[WARNING] Oferta ${resultado.ofertaId}: no encontrada`);
        process.exitCode = 1;
      } else {
        console.warn(
          `[WARNING] Oferta ${resultado.ofertaId}: sin reextraer (${resultado.razon}): ${sanearDetalle(resultado.detalle, secretos)}`,
        );
        process.exitCode = 1;
      }
    }
  } catch (error: unknown) {
    console.error(`[ERROR] Fallo en la reextraccion: ${describirError(error, secretos)}`);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  await reextraerADemanda(process.argv.slice(2));
}
