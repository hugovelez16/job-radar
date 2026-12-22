// Configuracion del agente de incidencias (ADR-0007). Valida el entorno a mano.
// Nunca registra valores de tokens: solo nombres de variables.
import { homedir } from 'node:os';
import { join } from 'node:path';

const HORA_MS = 60 * 60 * 1000;

// Topes numericos: defecto y maximo. Por encima del maximo se recorta con [WARNING].
const TOPES = {
  INCIDENCIAS_MAX_LLAMADAS_DIA: { clave: 'maxLlamadasDia', defecto: 5, maximo: 10 },
  INCIDENCIAS_MAX_ARREGLOS_DIA: { clave: 'maxArreglosDia', defecto: 2, maximo: 3 },
  INCIDENCIAS_MAX_INTENTOS_CAUSA: { clave: 'maxIntentosCausa', defecto: 2, maximo: 3 },
  INCIDENCIAS_MAX_TURNOS: { clave: 'maxTurnos', defecto: 25, maximo: 40 },
  INCIDENCIAS_TIMEOUT_MS: { clave: 'timeoutMs', defecto: 600000, maximo: 1200000 },
  INCIDENCIAS_MAX_COSTE_MES_USD: { clave: 'maxCosteMesUsd', defecto: 30, maximo: 60 },
  INCIDENCIAS_VENTANA_OBSERVACION_H: { clave: 'ventanaObservacionH', defecto: 24, maximo: 72 },
};

const SOLO_DIGITOS = /^\d+$/;
const LONGITUD_MINIMA_TOKEN_API = 32;
const LOGIN_GITHUB = /^[A-Za-z0-9-]{1,39}$/;

// Lee un entero no negativo. Devuelve { valor } o { error } (sin el valor en el mensaje).
function leerEntero(env, nombre, spec) {
  const bruto = env[nombre];
  if (bruto === undefined) return { valor: spec.defecto, recortado: false };
  if (!SOLO_DIGITOS.test(bruto)) return { error: true };
  const numero = Number(bruto);
  if (numero > spec.maximo) return { valor: spec.maximo, recortado: true };
  return { valor: numero, recortado: false };
}

function apiUrlValida(texto) {
  if (typeof texto !== 'string' || texto === '') return false;
  let url;
  try {
    url = new URL(texto);
  } catch {
    return false;
  }
  if (url.protocol === 'https:') return true;
  return url.protocol === 'http:' && url.hostname === 'localhost';
}

// Devuelve la configuracion completa. Si algo no es valido, activo es false y se registra [ERROR].
export function leerConfig(env, log) {
  let activo = env.INCIDENCIAS_ACTIVO === '1';
  const valores = {};

  for (const [nombre, spec] of Object.entries(TOPES)) {
    const r = leerEntero(env, nombre, spec);
    if (r.error) {
      log(`[ERROR] ${nombre} no es un entero valido; el agente queda desactivado`);
      activo = false;
      valores[spec.clave] = spec.defecto;
      continue;
    }
    if (r.recortado) {
      log(`[WARNING] ${nombre} supera el maximo ${spec.maximo}; se usa ${spec.maximo}`);
    }
    valores[spec.clave] = r.valor;
  }

  if (!apiUrlValida(env.INCIDENCIAS_API_URL)) {
    log('[ERROR] INCIDENCIAS_API_URL no es una URL https valida (o http://localhost)');
    activo = false;
  }
  if (typeof env.INCIDENCIAS_API_TOKEN !== 'string' || env.INCIDENCIAS_API_TOKEN.length < LONGITUD_MINIMA_TOKEN_API) {
    log('[ERROR] INCIDENCIAS_API_TOKEN falta o es demasiado corto');
    activo = false;
  }
  if (typeof env.INCIDENCIAS_CLAUDE_TOKEN !== 'string' || env.INCIDENCIAS_CLAUDE_TOKEN === '') {
    log('[ERROR] INCIDENCIAS_CLAUDE_TOKEN no esta configurado');
    activo = false;
  }

  // Login de la identidad dedicada del agente: si esta, solo se consideran PR de ese autor.
  let autor = null;
  if (env.INCIDENCIAS_AUTOR !== undefined && env.INCIDENCIAS_AUTOR !== '') {
    if (LOGIN_GITHUB.test(env.INCIDENCIAS_AUTOR)) {
      autor = env.INCIDENCIAS_AUTOR;
    } else {
      log('[ERROR] INCIDENCIAS_AUTOR no es un login de GitHub valido');
      activo = false;
    }
  }

  const baseDir = env.INCIDENCIAS_DIR || join(homedir(), '.local', 'share', 'job-radar-incidencias');
  const repoDir = env.INCIDENCIAS_REPO_DIR || join(baseDir, 'repo');

  return {
    activo,
    apiUrl: env.INCIDENCIAS_API_URL ?? '',
    apiToken: env.INCIDENCIAS_API_TOKEN ?? '',
    claudeToken: env.INCIDENCIAS_CLAUDE_TOKEN ?? '',
    modelo: env.INCIDENCIAS_MODELO || 'sonnet',
    autor,
    maxLlamadasDia: valores.maxLlamadasDia,
    maxArreglosDia: valores.maxArreglosDia,
    maxIntentosCausa: valores.maxIntentosCausa,
    maxTurnos: valores.maxTurnos,
    timeoutMs: valores.timeoutMs,
    maxCosteMesUsd: valores.maxCosteMesUsd,
    ventanaObservacionMs: valores.ventanaObservacionH * HORA_MS,
    repoDir,
    baseDir,
  };
}
