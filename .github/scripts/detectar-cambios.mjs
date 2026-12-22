// Clasifica los ficheros modificados en flags de ambito y deriva las
// salidas que usan los jobs de CI (.github/workflows/ci.yml).
//
// Uso por CLI: git diff --name-only ... | node detectar-cambios.mjs [--todo]
// Imprime clave=valor por linea y, si existe GITHUB_OUTPUT, las anade a ese fichero.

import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

// Normaliza una ruta: quita espacios y el prefijo './' inicial.
function normalizar(ruta) {
  let r = ruta.trim();
  while (r.startsWith('./')) r = r.slice(2);
  return r;
}

// Devuelve true si la ruta cumple el patron glob simple usado aqui:
// 'x/**' cubre cualquier ruta bajo x/, '*.ext' cubre cualquier ruta que acabe en .ext.
function coincide(ruta, patron) {
  if (patron.endsWith('/**')) return ruta.startsWith(patron.slice(0, -2));
  if (patron.startsWith('*.')) return ruta.endsWith(patron.slice(1));
  return ruta === patron;
}

// Comprueba la regla 2 de docker-compose*.yml solo en la raiz.
function esComposeRaiz(ruta) {
  return !ruta.includes('/') && /^docker-compose.*\.yml$/.test(ruta);
}

// Primera regla que encaja gana.
function clasificarFichero(ruta) {
  const f = { docs: false, hooks: false, web: false, worker: false, db: false, raiz: false, deploy: false, infra: false };

  // (1) Hooks y tests de hooks/CI.
  if (['.claude/**', '.githooks/**', 'tests/hooks/**', 'tests/ci/**'].some((p) => coincide(ruta, p))) {
    f.hooks = true;
    return f;
  }

  // (2) Infra y despliegue.
  if (['.github/workflows/**', '.github/scripts/**'].some((p) => coincide(ruta, p)) || esComposeRaiz(ruta)) {
    f.infra = true;
    f.hooks = true;
    return f;
  }
  if (coincide(ruta, 'deploy/**')) {
    f.deploy = true;
    f.infra = true;
    f.hooks = true;
    return f;
  }

  // (3) Workspaces.
  if (coincide(ruta, 'apps/web/**')) {
    f.web = true;
    return f;
  }
  if (coincide(ruta, 'apps/worker/**')) {
    f.worker = true;
    return f;
  }
  if (coincide(ruta, 'packages/db/**')) {
    f.db = true;
    return f;
  }

  // (4) Ficheros de la raiz con reglas propias.
  if (['package.json', 'package-lock.json', 'tsconfig.base.json', 'eslint.config.js'].includes(ruta)) {
    f.raiz = true;
    return f;
  }

  // (4b) Scripts del repo: hooks y raiz, porque el agente de incidencias los ejecuta en la maquina de desarrollo.
  if (coincide(ruta, 'scripts/**')) {
    f.hooks = true;
    f.raiz = true;
    return f;
  }

  // (5) Documentacion.
  if (
    coincide(ruta, '*.md') ||
    coincide(ruta, 'docs/**') ||
    ruta === 'LICENSE' ||
    coincide(ruta, '.github/ISSUE_TEMPLATE/**') ||
    ruta === '.github/pull_request_template.md'
  ) {
    f.docs = true;
    return f;
  }

  // (6) Cualquier otro fichero se trata como raiz.
  f.raiz = true;
  return f;
}

// Clasifica una lista de rutas. Devuelve flags booleanos combinados.
export function clasificar(ficheros) {
  const total = { docs: false, hooks: false, web: false, worker: false, db: false, raiz: false, deploy: false, infra: false };
  for (const bruta of ficheros) {
    const ruta = normalizar(bruta);
    if (ruta === '') continue;
    const f = clasificarFichero(ruta);
    for (const k of Object.keys(total)) total[k] = total[k] || f[k];
  }
  return total;
}

// Deriva los flags de QA, build y webhook a partir de los flags de clasificar.
export function derivar(f) {
  const full = f.raiz || f.infra;
  const qa_web = f.web || f.db || full;
  const qa_worker = f.worker || f.db || full;
  const qa_db = f.db || full;
  const qa = qa_web || qa_worker || qa_db;
  return {
    hooks_job: f.hooks,
    qa,
    qa_web,
    qa_worker,
    qa_db,
    build_web: f.web || f.db || f.raiz,
    build_worker: f.worker || f.db || f.raiz,
    webhook: f.deploy,
  };
}

// Devuelve todos los flags de clasificar a true.
export function todo() {
  return { docs: true, hooks: true, web: true, worker: true, db: true, raiz: true, deploy: true, infra: true };
}

// Devuelve el objeto plano de salidas con valores 'true' o 'false'.
export function salidas(ficheros, { todo: forzarTodo = false } = {}) {
  const flags = forzarTodo ? todo() : clasificar(ficheros);
  const todasLasSalidas = { ...flags, ...derivar(flags) };
  return Object.fromEntries(Object.entries(todasLasSalidas).map(([k, v]) => [k, v ? 'true' : 'false']));
}

// Ejecucion directa por CLI.
const esEjecucionDirecta = process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (esEjecucionDirecta) {
  const forzarTodo = process.argv.includes('--todo');
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const entrada = Buffer.concat(chunks).toString('utf8');
  const ficheros = entrada.split(/\r?\n/);
  const out = salidas(ficheros, { todo: forzarTodo });
  const lineas = Object.entries(out).map(([k, v]) => `${k}=${v}`);
  for (const l of lineas) process.stdout.write(`${l}\n`);
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `${lineas.join('\n')}\n`);
  }
}
