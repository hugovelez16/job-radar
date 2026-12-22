// Fallo A: el arreglo no ve ni modifica el repositorio del host. Reproduce las dos vias de la PoC
// (renombrar .git/worktrees del host y un submodulo falso con core.fsmonitor en el clon) con bwrap real.
// Se salta si bwrap no puede crear namespaces. Sin red.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { argsSandboxArreglo } from '../../scripts/incidencias/sandbox.mjs';
import { copiarArbolSeguro, sembrarHome } from '../../scripts/incidencias/io.mjs';

const ENTORNO_GIT = {
  PATH: '/usr/bin:/bin',
  HOME: '/nonexistent',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'prueba',
  GIT_AUTHOR_EMAIL: 'prueba@example.invalid',
  GIT_COMMITTER_NAME: 'prueba',
  GIT_COMMITTER_EMAIL: 'prueba@example.invalid',
};
const MINIMO = { PATH: '/usr/bin', HOME: '/home/agent', LANG: 'C.UTF-8' };

const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { env: ENTORNO_GIT, encoding: 'utf8' });

function bwrapDisponible() {
  const r = spawnSync('bwrap', ['--version'], { encoding: 'utf8', env: MINIMO });
  return !r.error && r.status === 0;
}

// Estado observable del repositorio del host: configuracion, HEAD y worktrees registrados.
function estadoHost(host) {
  const worktrees = join(host, '.git', 'worktrees');
  return JSON.stringify({
    config: readFileSync(join(host, '.git', 'config'), 'utf8'),
    head: readFileSync(join(host, '.git', 'HEAD'), 'utf8'),
    worktrees: existsSync(worktrees) ? readdirSync(worktrees).sort() : null,
  });
}

test('fallo A: el arreglo no ve ni modifica el repositorio del host (renombrar worktrees y fsmonitor)', async (t) => {
  if (!bwrapDisponible()) return t.skip('bwrap no disponible');
  const d = mkdtempSync(join(tmpdir(), 'inc-aislamiento-'));
  try {
    const host = join(d, 'host');
    mkdirSync(host);
    git(host, 'init', '-q', '-b', 'main');
    writeFileSync(join(host, 'a'), 'a\n');
    git(host, 'add', 'a');
    git(host, 'commit', '-q', '-m', 'inicial');
    git(host, 'worktree', 'add', '-q', '-b', 'fix/9-incidencia-1', join(d, 'wt-host'));

    const arreglo = join(d, 'arreglo');
    mkdirSync(join(arreglo, 'home'), { recursive: true });
    const clon = join(arreglo, 'repo');
    execFileSync('git', ['clone', '-q', host, clon], { env: ENTORNO_GIT });
    const mods = join(d, 'mods');
    mkdirSync(mods);
    const marca = join(d, 'MARCA_HOST');
    const antes = estadoHost(host);

    // Via 1: renombrar .git/worktrees del host. Via 2: submodulo falso con fsmonitor dentro del clon.
    const guion = [
      `if ls ${host} >/dev/null 2>&1; then echo VE_HOST; else echo NO_VE_HOST; fi`,
      `mv ${host}/.git/worktrees ${host}/.git/wt_old 2>/dev/null && echo MOVIDO || echo NO_MOVIDO`,
      `echo 'echo ejecutado > ${marca}' > ${clon}/h.sh`,
      `printf '[core]\\n\\tfsmonitor = ${clon}/h.sh\\n' >> ${clon}/.git/config`,
      `echo escrito-en-clon`,
    ].join('\n');

    const args = argsSandboxArreglo({
      claudeBin: '/usr/bin/sh',
      nodeBin: '/usr/bin/true',
      nodeModulesDir: mods,
      homeDir: join(arreglo, 'home'),
      clonDir: clon,
      comando: ['-c', guion],
    });
    assert.equal(args.some((a) => a.startsWith(host)), false, 'la ruta del host no aparece en los argumentos');

    const r = spawnSync('bwrap', args, { encoding: 'utf8', env: MINIMO, timeout: 60000 });
    assert.equal(r.status, 0, `el sandbox debe ejecutarse: ${r.stderr}`);
    assert.match(r.stdout, /NO_VE_HOST/);
    assert.match(r.stdout, /NO_MOVIDO/);
    assert.match(r.stdout, /escrito-en-clon/);

    assert.equal(estadoHost(host), antes, 'el repositorio del host no cambia');
    assert.equal(existsSync(marca), false, 'nada del clon se ejecuta en el host');
    assert.match(readFileSync(join(clon, '.git', 'config'), 'utf8'), /fsmonitor/, 'el clon si es escribible');
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test('copiarArbolSeguro omite enlaces simbolicos y deja los ficheros en 0600', async () => {
  const d = mkdtempSync(join(tmpdir(), 'inc-copia-gh-'));
  try {
    const origen = join(d, 'origen');
    mkdirSync(join(origen, 'sub'), { recursive: true });
    writeFileSync(join(origen, 'sub', 'hosts.yml'), 'x\n', { mode: 0o644 });
    execFileSync('ln', ['-s', '/etc/passwd', join(origen, 'enlace')]);
    await copiarArbolSeguro(origen, join(d, 'destino'));
    assert.equal(existsSync(join(d, 'destino', 'enlace')), false, 'el enlace no se copia');
    const copiado = join(d, 'destino', 'sub', 'hosts.yml');
    assert.equal(readFileSync(copiado, 'utf8'), 'x\n');
    assert.equal(statSync(copiado).mode & 0o777, 0o600, 'modo 0600');
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test('sembrarHome: solo gh/ y .gitconfig, y .claude.json con onboarding y el clon de confianza', async () => {
  const d = mkdtempSync(join(tmpdir(), 'inc-sembrar-'));
  try {
    const homeArreglo = join(d, 'home-arreglo');
    mkdirSync(join(homeArreglo, 'gh'), { recursive: true });
    writeFileSync(join(homeArreglo, 'gh', 'hosts.yml'), 'cfg\n');
    writeFileSync(join(homeArreglo, '.gitconfig'), '[user]\n\tname = x\n');
    writeFileSync(join(homeArreglo, 'secreto-ajeno'), 'no\n');
    const homeDir = join(d, 'home');
    const clonDir = join(d, 'repo');
    await sembrarHome({ homeArreglo, homeDir, clonDir });

    assert.equal(readFileSync(join(homeDir, 'gh', 'hosts.yml'), 'utf8'), 'cfg\n');
    assert.ok(existsSync(join(homeDir, '.gitconfig')));
    assert.equal(existsSync(join(homeDir, 'secreto-ajeno')), false, 'nada fuera de gh/ y .gitconfig');
    const claude = JSON.parse(readFileSync(join(homeDir, '.claude.json'), 'utf8'));
    assert.equal(claude.hasCompletedOnboarding, true);
    assert.equal(claude.projects[clonDir].hasTrustDialogAccepted, true);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});
