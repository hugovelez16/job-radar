// Estado local del agente en <baseDir>/estado.json (0600, escritura atomica) y lock de ejecucion.
// Si el fichero existe y no es JSON valido se lanza: no se reinician contadores (falla cerrado).
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const SECCIONES = ['llamadas', 'arreglos', 'coste', 'intentos', 'incidencias'];

export function estadoInicial() {
  return { llamadas: {}, arreglos: {}, coste: {}, intentos: {}, incidencias: {} };
}

// Lee el estado. Si no existe devuelve el inicial; si existe y no es valido, lanza.
export async function cargarEstado(ruta) {
  let texto;
  try {
    texto = await readFile(ruta, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return estadoInicial();
    throw error;
  }
  const datos = JSON.parse(texto);
  if (typeof datos !== 'object' || datos === null || Array.isArray(datos)) {
    throw new Error('estado.json no tiene la forma esperada');
  }
  const estado = estadoInicial();
  for (const seccion of SECCIONES) {
    if (typeof datos[seccion] === 'object' && datos[seccion] !== null && !Array.isArray(datos[seccion])) {
      estado[seccion] = datos[seccion];
    }
  }
  return estado;
}

// Escribe a un temporal con permisos 0600 y lo renombra: nunca queda un fichero a medias.
export async function guardarEstado(ruta, estado) {
  const temporal = `${ruta}.tmp`;
  await rm(temporal, { force: true });
  await writeFile(temporal, `${JSON.stringify(estado, null, 2)}\n`, { mode: 0o600 });
  await rename(temporal, ruta);
}

// Las funciones siguientes modifican el objeto de estado recibido y devuelven el valor nuevo.

export function sumarDiario(estado, seccion, dia, delta = 1) {
  const mapa = estado[seccion];
  mapa[dia] = (mapa[dia] ?? 0) + delta;
  return mapa[dia];
}

export function sumarCoste(estado, mes, usd) {
  estado.coste[mes] = (estado.coste[mes] ?? 0) + usd;
  return estado.coste[mes];
}

export function sumarIntento(estado, clave) {
  estado.intentos[clave] = (estado.intentos[clave] ?? 0) + 1;
  return estado.intentos[clave];
}

// Registro local de una incidencia. Lo crea si no existe.
export function registroIncidencia(estado, id) {
  const clave = String(id);
  if (!estado.incidencias[clave]) {
    estado.incidencias[clave] = {
      arreglable: false,
      issueNumero: null,
      lanzadaEn: null,
      fusionadoEn: null,
      prDescartado: null,
      worktree: null,
    };
  }
  return estado.incidencias[clave];
}

function pidVivo(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

// Lock con flag wx y el pid dentro. Si el pid ya no vive, el lock se sustituye.
// Devuelve la funcion que lo libera.
export async function adquirirLock(baseDir) {
  const ruta = join(baseDir, 'lock');
  try {
    await writeFile(ruta, String(process.pid), { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const pidPrevio = Number(await readFile(ruta, 'utf8'));
    if (pidVivo(pidPrevio)) throw new Error('ya hay una ejecucion del agente en marcha', { cause: error });
    await rm(ruta, { force: true });
    await writeFile(ruta, String(process.pid), { flag: 'wx', mode: 0o600 });
  }
  return async () => {
    await rm(ruta, { force: true });
  };
}
