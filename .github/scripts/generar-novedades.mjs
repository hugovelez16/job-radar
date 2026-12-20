// Genera las novedades por version a partir del historial de CHANGELOG.md.
//
// Cada commit de la rama principal (--first-parent) que cambia CHANGELOG.md es
// una version. Sus entradas son las del bloque `## [Unreleased]` que no estaban
// en el mismo bloque del primer padre (solo cuenta el texto, no la seccion).
//
// Uso: node .github/scripts/generar-novedades.mjs [--repo <ruta>] [--ref <ref>] [--salida <fichero>]
// Sin --salida escribe novedades.json en el directorio actual.

import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const FICHERO = 'CHANGELOG.md';

// Ejecuta git con argumentos en array (sin shell) y devuelve su salida.
function git(repo, args) {
  return execFileSync('git', args, {
    cwd: repo,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 64 * 1024 * 1024,
  });
}

// Devuelve el contenido de CHANGELOG.md en un commit, o cadena vacia si no existe.
function leerChangelog(repo, rev) {
  const existe = git(repo, ['ls-tree', '--name-only', rev, '--', FICHERO]).trim() !== '';
  return existe ? git(repo, ['show', `${rev}:${FICHERO}`]) : '';
}

// Extrae las secciones y entradas del bloque Unreleased. Una linea con sangria
// tras una entrada continua su texto con un espacio; una linea vacia la cierra.
export function parsearUnreleased(texto) {
  const secciones = [];
  let dentro = false;
  let seccion = null;
  let entrada = null;

  for (const linea of texto.split(/\r?\n/)) {
    if (/^## /.test(linea)) {
      if (dentro) break;
      dentro = /^## \[Unreleased\]/.test(linea);
      seccion = null;
      entrada = null;
      continue;
    }
    if (!dentro) continue;

    const cabecera = /^### (.+?)\s*$/.exec(linea);
    if (cabecera) {
      seccion = { tipo: cabecera[1], entradas: [] };
      secciones.push(seccion);
      entrada = null;
      continue;
    }
    if (/^\s*$/.test(linea)) {
      entrada = null;
      continue;
    }
    const item = /^- (.+?)\s*$/.exec(linea);
    if (item) {
      entrada = seccion ? { texto: item[1] } : null;
      if (entrada) seccion.entradas.push(entrada);
      continue;
    }
    if (entrada && /^\s+\S/.test(linea)) {
      entrada.texto += ` ${linea.trim()}`;
    }
  }
  return secciones;
}

export async function generarNovedades({ repo = process.cwd(), ref = 'HEAD' } = {}) {
  const listado = git(repo, ['log', '--first-parent', '--format=%H%x09%cI%x09%P', '--end-of-options', ref, '--', FICHERO]);
  const commits = listado
    .split('\n')
    .filter((linea) => linea.length > 0)
    .map((linea) => {
      const [hash, fecha, padres = ''] = linea.split('\t');
      return { hash, fecha, padre: padres.split(' ')[0] || null };
    });

  const versiones = [];
  for (const commit of commits) {
    const previas = new Set(
      commit.padre
        ? parsearUnreleased(leerChangelog(repo, commit.padre)).flatMap((s) => s.entradas.map((e) => e.texto))
        : [],
    );
    const secciones = parsearUnreleased(leerChangelog(repo, commit.hash))
      .map((s) => ({
        tipo: s.tipo,
        entradas: s.entradas.filter((e) => !previas.has(e.texto)).map((e) => ({ texto: e.texto })),
      }))
      .filter((s) => s.entradas.length > 0);

    if (secciones.length > 0) {
      versiones.push({
        sha: commit.hash.slice(0, 7),
        fecha: new Date(commit.fecha).toISOString(),
        secciones,
      });
    }
  }
  return { versiones };
}

async function principal(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      repo: { type: 'string' },
      ref: { type: 'string' },
      salida: { type: 'string' },
    },
  });
  const novedades = await generarNovedades({
    repo: resolve(values.repo ?? process.cwd()),
    ref: values.ref ?? 'HEAD',
  });
  writeFileSync(resolve(values.salida ?? 'novedades.json'), `${JSON.stringify(novedades, null, 2)}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  principal(process.argv.slice(2)).catch((err) => {
    const detalle = err.stderr ? String(err.stderr).trim() : err.message;
    console.error(`[ERROR] ${detalle}`);
    process.exitCode = 1;
  });
}
