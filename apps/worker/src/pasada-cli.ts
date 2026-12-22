import { pathToFileURL } from "node:url";
import { describirError, sanearDetalle } from "./incidencias/paquete.js";
import { secretosDeEntorno } from "./incidencias/sanear.js";

// Secretos del entorno, el token del bot recortado y el del config del bot si no estan vacios.
function secretosDePasada(env: NodeJS.ProcessEnv, tokenBot?: string): string[] {
  const extra = [env.TELEGRAM_BOT_TOKEN?.trim(), tokenBot?.trim()];
  return [...secretosDeEntorno(env), ...extra.filter((valor): valor is string => !!valor)];
}

// Pasada a demanda: una sola pasada fuera de horario, respetando el cupo diario.
// Sin siembra ni descubrimiento. Uso: npm run pasada -w @job-radar/worker
export async function pasadaADemanda(env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const url = env.DATABASE_URL;
  if (!url) {
    console.error("[ERROR] DATABASE_URL no definida");
    process.exitCode = 1;
    return;
  }

  // Carga dinamica para no cargar @job-radar/db al importar este modulo.
  const { contarEjecucionesDesde, createDb, crearRepositorioPasada, listarOfertasNuevasDesde } =
    await import("@job-radar/db");
  const { leerConfigBot } = await import("./bot/config.js");
  const { conectores } = await import("./conectores.js");
  const { lanzarPasadaConCupo } = await import("./pasada-a-demanda.js");
  const { prepararPuntuacion } = await import("./preparar-puntuacion.js");
  const { conPuedeCandidatar, enviarResumenDiario } = await import("./resumen-diario.js");
  const { ejecutarPasada } = await import("./run.js");
  const { parsearMaxPasadas, ZONA_POR_DEFECTO } = await import("./scheduler.js");

  // Fuera del try: una configuracion invalida lanza su [ERROR] sin abrir la conexion.
  const maximoPasadas = parsearMaxPasadas(env.PASADAS_MAX_DIA);
  const configBot = leerConfigBot(env);
  const { db, pool } = createDb(url);
  try {
    const puntuacion = await prepararPuntuacion(env, db);
    const repositorio = crearRepositorioPasada(db);
    await lanzarPasadaConCupo({
      contarEjecucionesDesde: (desde) => contarEjecucionesDesde(db, desde),
      ahora: () => new Date(),
      maximo: maximoPasadas,
      zona: ZONA_POR_DEFECTO,
      ejecutar: async () => {
        const inicio = new Date();
        await ejecutarPasada({
          repositorio,
          conectores,
          sleep: (ms) => new Promise((resolver) => setTimeout(resolver, ms)),
          ahora: () => new Date(),
          ...(puntuacion ? { puntuacion } : {}),
        });
        if (configBot) {
          await enviarResumenDiario(
            {
              configBot,
              // Este proceso no atiende los botones: el envio de candidaturas queda inactivo.
              listarOfertasNuevasDesde: async (desde) =>
                conPuedeCandidatar(
                  await listarOfertasNuevasDesde(db, desde),
                  false,
                  async () => null,
                ),
            },
            inicio,
          );
        }
      },
    });
  } catch (error: unknown) {
    const secretos = secretosDePasada(env, configBot?.token);
    console.error(`[ERROR] Fallo en la pasada a demanda: ${describirError(error, secretos)}`);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    await pasadaADemanda();
  } catch (error: unknown) {
    const secretos = secretosDePasada(process.env);
    const mensaje = error instanceof Error ? error.message : String(error);
    console.error(
      mensaje.startsWith("[ERROR]")
        ? sanearDetalle(mensaje, secretos)
        : `[ERROR] ${describirError(error, secretos)}`,
    );
    process.exit(1);
  }
}
