import type { Db } from "@job-radar/db";
import type { DependenciasPuntuacion } from "./run.js";
import { crearTopeDiario } from "./scoring/tope.js";
import { entornoMinimo, leerConfigClaude } from "./scoring/claude.js";
import { cribarOfertas, leerConfigCribado } from "./scoring/cribado.js";
import { cargarPerfil } from "./scoring/perfil.js";

function mensajeDe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// Dependencias de la puntuacion con claude -p. Null si no hay token, la configuracion
// no es valida o la base de datos no responde al contar las puntuaciones del dia.
export async function prepararPuntuacion(
  env: NodeJS.ProcessEnv,
  db: Db,
  ahora: () => Date = () => new Date(),
): Promise<DependenciasPuntuacion | null> {
  // Fuera del try: cualquier fallo al cargar el perfil (invalido o no legible) aborta el arranque.
  const perfil = cargarPerfil(env.JOB_RADAR_PERFIL ?? "config/perfil.yaml");

  if (!env.CLAUDE_CODE_OAUTH_TOKEN) {
    console.warn("[WARNING] Puntuacion desactivada (sin CLAUDE_CODE_OAUTH_TOKEN)");
    return null;
  }

  try {
    const config = leerConfigClaude(env);
    // Tope partido de las puntuaciones ya persistidas hoy (dia UTC).
    const tope = await crearTopeDiario({ db, maximo: config.maxLlamadasDia, ahora });
    const configCribado = leerConfigCribado(env);
    const opciones = { config, tope, entorno: entornoMinimo(env) };
    return {
      perfil,
      opciones,
      cribar: (entradas) => cribarOfertas(entradas, opciones, configCribado),
    };
  } catch (error) {
    console.warn(`[WARNING] Puntuacion desactivada: ${mensajeDe(error)}`);
    return null;
  }
}
