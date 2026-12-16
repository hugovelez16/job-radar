import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Contrato: .github/scripts/elegir-script.sh
// Entrada: EVENT_NAME, BASE_SHA, SCRIPT (ruta relativa en el repo), DESTINO (ruta absoluta).
// Salida: stdout = ruta del script a ejecutar; mensajes en stderr.

const SCRIPT_SH = fileURLToPath(new URL('../../.github/scripts/elegir-script.sh', import.meta.url));
const SCRIPT = '.github/scripts/x.mjs';
const CEROS = '0'.repeat(40);

const temporales = [];
after(() => {
  for (const d of temporales) rmSync(d, { recursive: true, force: true });
});

function temporal(prefijo) {
  const d = mkdtempSync(join(tmpdir(), prefijo));
  temporales.push(d);
  return d;
}

function git(cwd, args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} fallo: ${r.stderr}`);
  return r.stdout;
}

function crearRepo() {
  const repo = temporal('elegir-script-repo-');
  git(repo, ['init', '-q']);
  git(repo, ['config', 'user.name', 'pruebas']);
  git(repo, ['config', 'user.email', 'pruebas@example.invalid']);
  git(repo, ['config', 'commit.gpgsign', 'false']);
  return repo;
}

function commit(repo, ficheros, mensaje) {
  for (const [ruta, contenido] of Object.entries(ficheros)) {
    const abs = join(repo, ruta);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, contenido);
  }
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-q', '-m', mensaje]);
  return git(repo, ['rev-parse', 'HEAD']).trim();
}

function rutaGitReal() {
  return spawnSync('bash', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
}

// Stub de git: falla en "git show" y delega el resto al git real.
function crearStubGitShowFalla() {
  const dir = temporal('elegir-script-stub-');
  const ruta = join(dir, 'git');
  writeFileSync(
    ruta,
    ['#!/usr/bin/env bash', 'if [ "$1" = "show" ]; then exit 1; fi', 'exec "$GIT_REAL" "$@"', ''].join('\n'),
  );
  chmodSync(ruta, 0o755);
  return dir;
}

function ejecutar({ repo, event, base = '', script = SCRIPT, destino, pathExtra }) {
  return spawnSync('bash', [SCRIPT_SH], {
    cwd: repo,
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: pathExtra ? `${pathExtra}:${process.env.PATH}` : process.env.PATH,
      GIT_REAL: rutaGitReal(),
      EVENT_NAME: event,
      BASE_SHA: base,
      SCRIPT: script,
      DESTINO: destino,
    },
  });
}

function destinoNuevo() {
  return join(temporal('elegir-script-destino-'), 'base.mjs');
}

describe('elegir-script: workflow_dispatch', () => {
  it('devuelve el script del propio checkout', () => {
    const repo = crearRepo();
    commit(repo, { [SCRIPT]: 'pr' }, 'inicial');
    const r = ejecutar({ repo, event: 'workflow_dispatch', destino: destinoNuevo() });
    assert.equal(r.status, 0);
    assert.equal(r.stdout.trim(), SCRIPT);
  });
});

describe('elegir-script: pull_request con el script en la base', () => {
  it('devuelve DESTINO con el contenido de la base, no el del PR', () => {
    const repo = crearRepo();
    const base = commit(repo, { [SCRIPT]: 'contenido-base' }, 'base');
    commit(repo, { [SCRIPT]: 'contenido-pr' }, 'cambio del PR');
    const destino = destinoNuevo();
    const r = ejecutar({ repo, event: 'pull_request', base, destino });
    assert.equal(r.status, 0);
    assert.equal(r.stdout.trim(), destino);
    assert.equal(readFileSync(destino, 'utf8'), 'contenido-base');
  });
});

describe('elegir-script: pull_request con el script ausente en la base', () => {
  it('devuelve SCRIPT e informa con [INFO]', () => {
    const repo = crearRepo();
    const base = commit(repo, { 'otro.txt': '1' }, 'base');
    commit(repo, { [SCRIPT]: 'nuevo-en-pr' }, 'script nuevo en el PR');
    const r = ejecutar({ repo, event: 'pull_request', base, destino: destinoNuevo() });
    assert.equal(r.status, 0);
    assert.equal(r.stdout.trim(), SCRIPT);
    assert.ok(r.stderr.includes('[INFO]'), `stderr sin [INFO]: ${r.stderr}`);
  });
});

describe('elegir-script: errores de BASE_SHA', () => {
  it('pull_request con BASE_SHA vacia falla con [ERROR]', () => {
    const repo = crearRepo();
    commit(repo, { [SCRIPT]: 'pr' }, 'inicial');
    const r = ejecutar({ repo, event: 'pull_request', base: '', destino: destinoNuevo() });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /\[ERROR\]/);
  });

  it('pull_request con BASE_SHA inexistente falla con [ERROR]', () => {
    const repo = crearRepo();
    commit(repo, { [SCRIPT]: 'pr' }, 'inicial');
    const r = ejecutar({ repo, event: 'pull_request', base: CEROS, destino: destinoNuevo() });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /\[ERROR\]/);
  });
});

describe('elegir-script: git show falla', () => {
  it('pull_request con la base que contiene SCRIPT pero git show falla: [ERROR] sin ruta en stdout', () => {
    const repo = crearRepo();
    const base = commit(repo, { [SCRIPT]: 'contenido-base' }, 'base');
    commit(repo, { [SCRIPT]: 'contenido-pr' }, 'cambio del PR');
    const stub = crearStubGitShowFalla();
    const r = ejecutar({ repo, event: 'pull_request', base, destino: destinoNuevo(), pathExtra: stub });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /\[ERROR\]/);
    assert.notEqual(r.stdout.trim(), SCRIPT);
  });
});
