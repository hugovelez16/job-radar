import { registrarConsumo, type Db, type FinalidadConsumo } from "@job-radar/db";
import type { DependenciasPuntuacion } from "./run.js";
import { crearTopeDiario } from "./scoring/tope.js";
import { entornoMinimo, leerConfigClaude } from "./scoring/claude.js";
import type { ConsumoLlamada } from "./scoring/consumo.js";
import { cribarOfertas, leerConfigCribado } from "./scoring/cribado.js";
import { cargarPerfil } from "./scoring/perfil.js";
import { describirError } from "./incidencias/paquete.js";
import { secretosDeEntorno } from "./incidencias/sanear.js";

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
    const tope = await crearTopeDiario({
      db,
      maximo: config.maxLlamadasDia,
      maximoTokens: config.maxTokensDia,
      ahora,
    });
    const configCribado = leerConfigCribado(env);
    // El consumo se persiste con su finalidad; solo lleva cifras, nunca texto.
    const opciones = {
      config,
      tope,
      entorno: entornoMinimo(env),
      registrarConsumo: (finalidad: FinalidadConsumo, consumo: ConsumoLlamada) =>
        registrarConsumo(db, { finalidad, ...consumo }),
    };
    return {
      perfil,
      opciones,
      cribar: (entradas, control) => cribarOfertas(entradas, opciones, configCribado, control),
    };
  } catch (error) {
    console.warn(`[WARNING] Puntuacion desactivada: ${describirError(error, secretosDeEntorno(env))}`);
    return null;
  }
}
