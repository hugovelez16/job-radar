import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Contrato: .github/scripts/base-despliegue.sh
// Entrada: EVENT_NAME, REPO. Salida: stdout = SHA base o vacio; mensajes en stderr; exit 0 siempre.

const SCRIPT = fileURLToPath(new URL('../../.github/scripts/base-despliegue.sh', import.meta.url));
const WARNING = '[WARNING] No se pudo obtener el ultimo despliegue correcto; se construye todo.';
const REPO = 'ejemplo/repo';
const ARGS_ESPERADOS =
  'run list --repo ejemplo/repo --workflow deploy.yml --branch main --status success --limit 1 --json headSha --jq .[0].headSha // empty';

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
  const repo = temporal('base-despliegue-repo-');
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

// Stub de gh: registra cada llamada en GH_LOG, sale con GH_CODIGO si no es 0
// e imprime GH_SALIDA en otro caso.
function crearStubGh() {
  const dir = temporal('base-despliegue-stub-');
  const ruta = join(dir, 'gh');
  writeFileSync(
    ruta,
    [
      '#!/usr/bin/env bash',
      'printf \'%s\\n\' "$*" >> "$GH_LOG"',
      'if [ -n "$GH_CODIGO" ] && [ "$GH_CODIGO" != "0" ]; then exit "$GH_CODIGO"; fi',
      'printf \'%s\' "$GH_SALIDA"',
      '',
    ].join('\n'),
  );
  chmodSync(ruta, 0o755);
  return { dir, log: join(dir, 'llamadas.log') };
}

function ejecutar({ repo, event, salida = '', codigo = 0 }) {
  const stub = crearStubGh();
  return {
    ...spawnSync('bash', [SCRIPT], {
      cwd: repo,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${stub.dir}:${process.env.PATH}`,
        EVENT_NAME: event,
        REPO,
        GH_LOG: stub.log,
        GH_SALIDA: salida,
        GH_CODIGO: String(codigo),
      },
    }),
    log: stub.log,
  };
}

describe('base-despliegue: workflow_dispatch', () => {
  it('no imprime SHA y no llama a gh', () => {
    const repo = crearRepo();
    commit(repo, { 'a.txt': '1' }, 'inicial');
    const r = ejecutar({ repo, event: 'workflow_dispatch', salida: 'a'.repeat(40) });
    assert.equal(r.status, 0);
    assert.equal(r.stdout.trim(), '');
    assert.equal(existsSync(r.log), false, 'gh no debe llamarse');
  });
});

describe('base-despliegue: pull_request con despliegue valido', () => {
  it('imprime el SHA devuelto por gh sin advertencia', () => {
    const repo = crearRepo();
    const sha = commit(repo, { 'a.txt': '1' }, 'inicial');
    const r = ejecutar({ repo, event: 'pull_request', salida: sha });
    assert.equal(r.status, 0);
    assert.equal(r.stdout.trim(), sha);
    assert.doesNotMatch(r.stderr, /\[WARNING\]/);
    assert.equal(readFileSync(r.log, 'utf8').trim(), ARGS_ESPERADOS);
  });
});

describe('base-despliegue: degradacion a construir todo', () => {
  it('gh sale con error: stdout vacio y advertencia exacta', () => {
    const repo = crearRepo();
    commit(repo, { 'a.txt': '1' }, 'inicial');
    const r = ejecutar({ repo, event: 'pull_request', codigo: 1 });
    assert.equal(r.status, 0);
    assert.equal(r.stdout.trim(), '');
    assert.ok(r.stderr.includes(WARNING), `stderr sin advertencia: ${r.stderr}`);
  });

  it('gh devuelve vacio: stdout vacio y advertencia', () => {
    const repo = crearRepo();
    commit(repo, { 'a.txt': '1' }, 'inicial');
    const r = ejecutar({ repo, event: 'pull_request', salida: '' });
    assert.equal(r.status, 0);
    assert.equal(r.stdout.trim(), '');
    assert.ok(r.stderr.includes(WARNING), `stderr sin advertencia: ${r.stderr}`);
  });

  it('gh devuelve un SHA inexistente en el repo: stdout vacio y advertencia', () => {
    const repo = crearRepo();
    commit(repo, { 'a.txt': '1' }, 'inicial');
    const r = ejecutar({ repo, event: 'pull_request', salida: 'a'.repeat(40) });
    assert.equal(r.status, 0);
    assert.equal(r.stdout.trim(), '');
    assert.ok(r.stderr.includes(WARNING), `stderr sin advertencia: ${r.stderr}`);
  });
});
