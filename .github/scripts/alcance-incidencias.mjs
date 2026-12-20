// Comprueba el alcance de los PR abiertos por la identidad del agente de
// incidencias (ADR-0007): solo puede tocar rutas de codigo, tests y docs de
// operaciones, y cada revisor (code-reviewer y security-reviewer) debe tener
// como ultimo veredicto APTO sobre el commit actual del PR.
//
// Uso por CLI (workflow alcance-incidencias.yml): node alcance-incidencias.mjs
// Variables de entorno: GITHUB_TOKEN, GITHUB_REPOSITORY, PR_NUMBER,
// INCIDENCIAS_AUTOR y, opcional, GITHUB_API_URL.
// Imprime lineas con prefijo [INFO], [ERROR] u OK y termina con codigo 1 ante
// cualquier fallo. Nunca imprime el token ni cuerpos de respuestas HTTP.

import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const REVISORES = ['code-reviewer', 'security-reviewer'];
const API_POR_DEFECTO = 'https://api.github.com';
const VERSION_API = '2022-11-28';
const USER_AGENT = 'job-radar-alcance-incidencias';
const TIEMPO_MAX_MS = 15000;
const POR_PAGINA = 100;
const MAX_PAGINAS = 30;

const RE_CODIGO = /^(apps|packages)\/[^/]+\/src\//;
const RE_TESTS_APP = /^apps\/[^/]+\/tests?\//;
const RE_FICHERO_TEST = /^(apps|packages)\/[^/]+\/.+\.test\.(ts|tsx|js|jsx|mjs|cjs|mts|cts)$/;
const RE_DOCS = /^docs\/operaciones\/.+/;
const RE_REPOSITORIO = /^[A-Za-z0-9_-][A-Za-z0-9_.-]*\/[A-Za-z0-9_-][A-Za-z0-9_.-]*$/;
const RE_PR = /^[1-9][0-9]*$/;
// Una linea completa por revisor, sin espacios al inicio, SHA en minusculas.
const RE_VEREDICTO = /^\[(code-reviewer|security-reviewer)\] VEREDICTO: (NO APTO|APTO) ([0-9a-f]{7,40})$/gm;

class ErrorApi extends Error {}

const normalizar = (valor) => String(valor ?? '').trim().toLowerCase();

function hayControl(texto) {
  return [...texto].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127);
}

// Decide si una ruta del PR esta dentro del alcance de incidencias.
// Falla cerrado: cualquier ruta dudosa (absoluta, con '..', ocultas, etc.) no cuenta.
export function rutaPermitida(ruta) {
  if (typeof ruta !== 'string') return false;
  let r = ruta.trim();
  while (r.startsWith('./')) r = r.slice(2);
  if (r === '' || r.startsWith('/') || r.includes('\\') || hayControl(r)) return false;
  const segmentos = r.split('/');
  if (segmentos.some((s) => s === '' || s.startsWith('.') || s === 'node_modules')) return false;

  if (r === 'CHANGELOG.md') return true;
  if (RE_DOCS.test(r)) return true;
  return RE_CODIGO.test(r) || RE_TESTS_APP.test(r) || RE_FICHERO_TEST.test(r);
}

// Revisa filename y previous_filename de cada fichero del PR (renombrados incluidos).
export function evaluarRutas(ficheros) {
  const prohibidas = [];
  const revisar = (ruta) => {
    const texto = String(ruta);
    if (!rutaPermitida(ruta) && !prohibidas.includes(texto)) prohibidas.push(texto);
  };
  for (const fichero of ficheros) {
    revisar(fichero.filename);
    if (fichero.previous_filename != null) revisar(fichero.previous_filename);
  }
  return { prohibidas };
}

// Ultimo veredicto por revisor, solo para lineas que apuntan al commit del PR.
// Un sha abreviado vale si es prefijo del commit (minimo 7 caracteres).
export function evaluarVeredictos(comentarios, headSha) {
  const head = normalizar(headSha);
  const ultimo = new Map();
  for (const comentario of comentarios) {
    const cuerpo = String(comentario?.body ?? '').replace(/\r\n/g, '\n');
    for (const [, revisor, veredicto, sha] of cuerpo.matchAll(RE_VEREDICTO)) {
      if (head.startsWith(sha)) ultimo.set(revisor, veredicto);
    }
  }
  const faltan = REVISORES.filter((revisor) => ultimo.get(revisor) !== 'APTO');
  return { ok: faltan.length === 0, faltan };
}

// Evaluacion pura. Sin autor de incidencias configurado, o con otro autor, no aplica.
export function evaluar({ autor, autorIncidencias, ficheros, comentarios, headSha }) {
  const autorEsperado = normalizar(autorIncidencias);
  if (autorEsperado === '' || normalizar(autor) !== autorEsperado) {
    return {
      aplica: false,
      ok: true,
      motivos: ['[INFO] El PR no es del agente de incidencias: el check no aplica.'],
    };
  }

  const motivos = [];
  for (const ruta of evaluarRutas(ficheros).prohibidas) {
    motivos.push(`[ERROR] Ruta fuera del alcance de incidencias: ${JSON.stringify(ruta)}`);
  }
  for (const revisor of evaluarVeredictos(comentarios, headSha).faltan) {
    motivos.push(`[ERROR] Falta VEREDICTO: APTO de ${revisor} sobre el commit ${headSha}`);
  }
  const ok = motivos.length === 0;
  if (ok) motivos.push('OK: rutas y veredictos cumplen el alcance de incidencias.');
  return { aplica: true, ok, motivos };
}

// Consulta la API de GitHub y devuelve { codigo, lineas }. No lanza excepciones.
export async function ejecutar({ env, fetchFn = fetch }) {
  const error = (texto) => ({ codigo: 1, lineas: [`[ERROR] ${texto}`] });
  try {
    const token = String(env.GITHUB_TOKEN ?? '').trim();
    const repo = String(env.GITHUB_REPOSITORY ?? '').trim();
    const numero = String(env.PR_NUMBER ?? '').trim();
    if (token === '') return error('GITHUB_TOKEN no definido.');
    if (!RE_REPOSITORIO.test(repo)) return error('GITHUB_REPOSITORY no valido.');
    if (!RE_PR.test(numero)) return error('PR_NUMBER no valido.');

    const autorEsperado = String(env.INCIDENCIAS_AUTOR ?? '').trim();
    if (autorEsperado === '') {
      return { codigo: 0, lineas: ['[INFO] INCIDENCIAS_AUTOR no configurado: el check no aplica.'] };
    }

    const base = (String(env.GITHUB_API_URL ?? '').trim() || API_POR_DEFECTO).replace(/\/+$/, '');
    const cabeceras = {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': USER_AGENT,
      'X-GitHub-Api-Version': VERSION_API,
    };

    const pedir = async (ruta, query = {}) => {
      const url = new URL(`${base}${ruta}`);
      for (const [clave, valor] of Object.entries(query)) url.searchParams.set(clave, String(valor));
      const res = await fetchFn(url.toString(), {
        headers: cabeceras,
        signal: AbortSignal.timeout(TIEMPO_MAX_MS),
        redirect: 'error',
      });
      if (!res.ok) throw new ErrorApi(`La API de GitHub respondio ${res.status} en ${ruta}.`);
      return res.json();
    };

    const listar = async (ruta) => {
      const todos = [];
      for (let pagina = 1; pagina <= MAX_PAGINAS; pagina++) {
        const lote = await pedir(ruta, { per_page: POR_PAGINA, page: pagina });
        if (!Array.isArray(lote)) throw new ErrorApi(`Respuesta no valida de ${ruta}.`);
        todos.push(...lote);
        if (lote.length < POR_PAGINA) return todos;
      }
      throw new ErrorApi(`Demasiadas paginas en ${ruta}.`);
    };

    const rutaPR = `/repos/${repo}/pulls/${numero}`;
    const pr = await pedir(rutaPR);
    const autorPR = normalizar(pr?.user?.login);
    if (autorPR !== normalizar(autorEsperado)) {
      return { codigo: 0, lineas: ['[INFO] El PR no es del agente de incidencias: el check no aplica.'] };
    }
    if (typeof pr?.head?.sha !== 'string') throw new ErrorApi('La respuesta del PR no trae el commit.');

    const ficheros = await listar(`${rutaPR}/files`);
    if (!Number.isInteger(pr.changed_files) || pr.changed_files !== ficheros.length) {
      return error('El listado de ficheros del PR no coincide con changed_files; se falla cerrado.');
    }
    const comentarios = await listar(`/repos/${repo}/issues/${numero}/comments`);

    const r = evaluar({
      autor: pr.user.login,
      autorIncidencias: autorEsperado,
      ficheros,
      comentarios,
      headSha: pr.head.sha,
    });
    return { codigo: r.ok ? 0 : 1, lineas: r.motivos };
  } catch (e) {
    if (e instanceof ErrorApi) return error(e.message);
    return error('Error inesperado al consultar la API de GitHub; se falla cerrado.');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { codigo, lineas } = await ejecutar({ env: process.env, fetchFn: fetch });
  for (const linea of lineas) {
    if (linea.startsWith('[ERROR]')) console.error(linea);
    else console.log(linea);
  }
  process.exitCode = codigo;
}
