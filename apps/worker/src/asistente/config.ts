import type { ConfigAsistente } from "./tipos.js";

// Configuracion del asistente (ADR-0006, punto 7). Todo valor por encima del limite codificado se
// recorta con un aviso; un valor no valido desactiva el asistente con un error. Nunca lanza.

const MIN_BYTES_SECRETO = 32;
const RESERVA_MINIMA = 5;

export interface ResultadoConfigAsistente {
  config: ConfigAsistente | null;
  avisos: string[];
  errores: string[];
}

// Lee un entero positivo. Devuelve null (y anota el error) si no lo es.
function leerEntero(
  env: NodeJS.ProcessEnv,
  nombre: string,
  defecto: number,
  errores: string[],
  minimo = 1,
): number | null {
  const valor = env[nombre];
  if (valor === undefined || valor === "") {
    return defecto;
  }
  const numero = Number(valor);
  if (!/^\d+$/.test(valor) || !Number.isSafeInteger(numero) || numero < minimo) {
    errores.push(`[ERROR] ${nombre} debe ser un entero mayor o igual que ${String(minimo)}`);
    return null;
  }
  return numero;
}

function conLimite(
  env: NodeJS.ProcessEnv,
  nombre: string,
  defecto: number,
  limite: number,
  avisos: string[],
  errores: string[],
): number | null {
  const numero = leerEntero(env, nombre, defecto, errores);
  if (numero === null) {
    return null;
  }
  if (numero > limite) {
    avisos.push(`[WARNING] ${nombre} supera el limite y se recorta a ${String(limite)}`);
    return limite;
  }
  return numero;
}

export function leerConfigAsistente(env: NodeJS.ProcessEnv): ResultadoConfigAsistente {
  if (env.ASISTENTE_ACTIVO !== "1") {
    return { config: null, avisos: [], errores: [] };
  }

  const avisos: string[] = [];
  const errores: string[] = [];

  const secreto = env.ASISTENTE_SECRETO_INTERNO;
  if (secreto === undefined || Buffer.byteLength(secreto, "utf8") < MIN_BYTES_SECRETO) {
    errores.push(
      `[ERROR] ASISTENTE_SECRETO_INTERNO falta o tiene menos de ${String(MIN_BYTES_SECRETO)} bytes; el asistente no se activa`,
    );
  }

  const maxMensajesSesion = conLimite(env, "ASISTENTE_MAX_MENSAJES_SESION", 15, 30, avisos, errores);
  const maxMensajesDia = conLimite(env, "ASISTENTE_MAX_MENSAJES_DIA", 20, 60, avisos, errores);
  const maxTurnos = conLimite(env, "ASISTENTE_MAX_TURNOS", 8, 12, avisos, errores);
  const timeoutMs = conLimite(env, "ASISTENTE_TIMEOUT_MS", 120000, 300000, avisos, errores);

  let reservaPuntuacion = leerEntero(env, "ASISTENTE_RESERVA_PUNTUACION", 10, errores, 0);
  if (reservaPuntuacion !== null && reservaPuntuacion < RESERVA_MINIMA) {
    avisos.push(
      `[WARNING] ASISTENTE_RESERVA_PUNTUACION esta por debajo del minimo y se sube a ${String(RESERVA_MINIMA)}`,
    );
    reservaPuntuacion = RESERVA_MINIMA;
  }

  const puerto = leerEntero(env, "ASISTENTE_PUERTO", 8081, errores);
  if (puerto !== null && puerto > 65535) {
    errores.push("[ERROR] ASISTENTE_PUERTO debe estar entre 1 y 65535");
  }

  if (
    errores.length > 0 ||
    secreto === undefined ||
    maxMensajesSesion === null ||
    maxMensajesDia === null ||
    maxTurnos === null ||
    timeoutMs === null ||
    reservaPuntuacion === null ||
    puerto === null
  ) {
    return { config: null, avisos, errores };
  }

  return {
    config: {
      activo: true,
      secreto,
      puerto,
      maxMensajesSesion,
      maxMensajesDia,
      reservaPuntuacion,
      maxTurnos,
      timeoutMs,
      modelo: env.ASISTENTE_MODELO || "sonnet",
      ejecutable: env.CLAUDE_EJECUTABLE || "claude",
    },
    avisos,
    errores,
  };
}
