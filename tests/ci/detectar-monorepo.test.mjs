import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Contrato: .github/scripts/detectar-monorepo.sh
// Entrada: EVENT_NAME, BASE_SHA, HEAD_SHA. Se ejecuta con cwd = raiz del repo.
// Salida: stdout = una linea "app=true" o "app=false"; mensajes en stderr ([INFO], [ERROR]).

const SCRIPT_SH = fileURLToPath(new URL('../../.github/scripts/detectar-monorepo.sh', import.meta.url));
const PACKAGE = 'package.json';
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
  const repo = temporal('detectar-monorepo-repo-');
  git(repo, ['init', '-q']);
  git(repo, ['config', 'user.name', 'pruebas']);
  git(repo, ['config', 'user.email', 'pruebas@example.invalid']);
  git(repo, ['config', 'commit.gpgsign', 'false']);
  return repo;
}

// Escribe ficheros, borra los indicados y crea un commit con el estado resultante.
function commit(repo, { escribir = {}, borrar = [] } = {}, mensaje = 'cambio') {
  for (const [ruta, contenido] of Object.entries(escribir)) {
    const abs = join(repo, ruta);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, contenido);
  }
  for (const ruta of borrar) unlinkSync(join(repo, ruta));
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-q', '-m', mensaje]);
  return git(repo, ['rev-parse', 'HEAD']).trim();
}

function ejecutar({ repo, event, base = '', head = '' }) {
  return spawnSync('bash', [SCRIPT_SH], {
    cwd: repo,
    encoding: 'utf8',
    env: {
      ...process.env,
      EVENT_NAME: event,
      BASE_SHA: base,
      HEAD_SHA: head,
    },
  });
}

function esperarApp(r, valor) {
  assert.equal(r.status, 0, `exit distinto de 0: ${r.stderr}`);
  assert.equal(r.stdout.trim(), `app=${valor}`);
}

describe('detectar-monorepo: workflow_dispatch', () => {
  it('app=true si package.json existe en el cwd', () => {
    const repo = crearRepo();
    commit(repo, { escribir: { [PACKAGE]: '{}' } }, 'inicial');
    esperarApp(ejecutar({ repo, event: 'workflow_dispatch' }), 'true');
  });

  it('app=false si package.json no existe en el cwd', () => {
    const repo = crearRepo();
    commit(repo, { escribir: { 'otro.txt': '1' } }, 'inicial');
    esperarApp(ejecutar({ repo, event: 'workflow_dispatch' }), 'false');
  });
});

describe('detectar-monorepo: pull_request con package.json', () => {
  it('app=true si el PR introduce package.json (no estaba en la base)', () => {
    const repo = crearRepo();
    const base = commit(repo, { escribir: { 'otro.txt': '1' } }, 'base');
    const head = commit(repo, { escribir: { [PACKAGE]: '{}' } }, 'PR anade package.json');
    esperarApp(ejecutar({ repo, event: 'pull_request', base, head }), 'true');
  });

  it('app=true si el PR borra package.json (estaba en la base)', () => {
    const repo = crearRepo();
    const base = commit(repo, { escribir: { [PACKAGE]: '{}' } }, 'base');
    const head = commit(repo, { borrar: [PACKAGE] }, 'PR borra package.json');
    esperarApp(ejecutar({ repo, event: 'pull_request', base, head }), 'true');
  });

  it('app=true si el PR renombra package.json (estaba en la base)', () => {
    const repo = crearRepo();
    const base = commit(repo, { escribir: { [PACKAGE]: '{}' } }, 'base');
    const head = commit(
      repo,
      { escribir: { 'package.renombrado.json': '{}' }, borrar: [PACKAGE] },
      'PR renombra package.json',
    );
    esperarApp(ejecutar({ repo, event: 'pull_request', base, head }), 'true');
  });

  it('app=true si package.json esta en la base y en el PR', () => {
    const repo = crearRepo();
    const base = commit(repo, { escribir: { [PACKAGE]: '{"v":1}' } }, 'base');
    const head = commit(repo, { escribir: { [PACKAGE]: '{"v":2}' } }, 'PR modifica package.json');
    esperarApp(ejecutar({ repo, event: 'pull_request', base, head }), 'true');
  });

  it('app=false si package.json no esta en la base ni en el PR', () => {
    const repo = crearRepo();
    const base = commit(repo, { escribir: { 'otro.txt': '1' } }, 'base');
    const head = commit(repo, { escribir: { 'otro.txt': '2' } }, 'PR sin package.json');
    esperarApp(ejecutar({ repo, event: 'pull_request', base, head }), 'false');
  });
});

describe('detectar-monorepo: pull_request con SHA invalidos', () => {
  const casos = [
    ['BASE_SHA vacia', (repo, head) => ({ base: '', head })],
    ['BASE_SHA inexistente', (repo, head) => ({ base: CEROS, head })],
    ['HEAD_SHA vacia', (repo, head, base) => ({ base, head: '' })],
    ['HEAD_SHA inexistente', (repo, head, base) => ({ base, head: CEROS })],
  ];

  for (const [nombre, armar] of casos) {
    it(`${nombre}: falla con [ERROR] y sin linea app= en stdout`, () => {
      const repo = crearRepo();
      const base = commit(repo, { escribir: { [PACKAGE]: '{}' } }, 'base');
      const head = commit(repo, { escribir: { 'otro.txt': '1' } }, 'PR');
      const { base: b, head: h } = armar(repo, head, base);
      const r = ejecutar({ repo, event: 'pull_request', base: b, head: h });
      assert.notEqual(r.status, 0);
      assert.match(r.stderr, /\[ERROR\]/);
      assert.doesNotMatch(r.stdout, /app=/);
    });
  }
});
