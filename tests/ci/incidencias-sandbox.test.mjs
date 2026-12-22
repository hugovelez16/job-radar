// Criterio 9: el sandbox no monta el HOME real. Incluye una prueba real con bwrap
// que se salta si bwrap no existe o no puede crear namespaces.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { argsPasta, argsSandboxArreglo, argsSandboxDiagnostico } from '../../scripts/incidencias/sandbox.mjs';

const HOME_REAL = homedir();

// Ninguna ruta de los argumentos apunta al HOME real ni a algo debajo de el.
function alcanzaHomeReal(args) {
  return args.some((a) => a === HOME_REAL || a.startsWith(HOME_REAL + '/'));
}

const RUTAS_SISTEMA_PERMITIDAS = [
  '/etc/ssl',
  '/etc/pki',
  '/etc/resolv.conf',
  '/etc/hosts',
  '/etc/nsswitch.conf',
  '/run/systemd/resolve',
];

function opcionesDiagnostico(sobrescribir = {}) {
  return {
    claudeBin: '/usr/bin/claude-prueba',
    copiaDir: '/srv/incidencias-test/copia',
    ajustesPath: '/srv/incidencias-test/settings.json',
    comando: ['-p', '--output-format', 'json'],
    ...sobrescribir,
  };
}

// Opciones del arreglo: clon y HOME desechables bajo un directorio de arreglo, sin repositorio del host.
function opcionesArreglo(sobrescribir = {}) {
  return {
    claudeBin: '/usr/bin/claude-prueba',
    nodeBin: '/usr/local/node-prueba/bin/node',
    nodeModulesDir: '/usr/local/node-prueba/lib/node_modules',
    homeDir: '/srv/incidencias-test/arreglos/42-abc/home',
    clonDir: '/srv/incidencias-test/arreglos/42-abc/repo',
    comando: ['/issue-work 42'],
    ...sobrescribir,
  };
}

test('argsSandboxDiagnostico no monta el HOME real', () => {
  const args = argsSandboxDiagnostico(opcionesDiagnostico());
  assert.equal(alcanzaHomeReal(args), false);
});

test('argsSandboxDiagnostico no usa --clearenv ni --setenv (el entorno llega por spawn)', () => {
  const args = argsSandboxDiagnostico(opcionesDiagnostico());
  assert.equal(args.includes('--clearenv'), false);
  assert.equal(args.includes('--setenv'), false);
});

test('argsSandboxDiagnostico monta /etc solo con las rutas previstas', () => {
  const args = argsSandboxDiagnostico(opcionesDiagnostico());
  assert.equal(args.includes('/etc'), false, 'no debe montarse todo /etc');
  for (const ruta of RUTAS_SISTEMA_PERMITIDAS) {
    const indice = args.findIndex((a, i) => args[i - 1] === '--ro-bind-try' && a === ruta);
    assert.ok(indice > 0, `debe montarse ${ruta} con --ro-bind-try`);
  }
});

test('argsSandboxDiagnostico termina con el binario y su comando', () => {
  const comando = ['-p', '--output-format', 'json'];
  const args = argsSandboxDiagnostico(opcionesDiagnostico({ comando }));
  assert.deepEqual(args.slice(-(comando.length + 1)), ['/opt/claude', ...comando]);
});

test('argsSandboxArreglo no monta el HOME real', () => {
  const args = argsSandboxArreglo(opcionesArreglo());
  assert.equal(alcanzaHomeReal(args), false);
});

test('argsSandboxArreglo no monta ningun repositorio del host: solo el clon y el HOME desechables', () => {
  const args = argsSandboxArreglo(opcionesArreglo());
  const binds = args.filter((a, i) => args[i - 1] === '--bind' || args[i - 1] === '--ro-bind');
  const rutasHost = binds.filter((r) => r.startsWith('/srv/incidencias-test/repo') || r.includes('worktree'));
  assert.deepEqual(rutasHost, [], 'ningun bind del repositorio del host ni del worktree de Orca');
  const clon = '/srv/incidencias-test/arreglos/42-abc/repo';
  assert.equal(args[args.indexOf(clon) - 1], '--bind', 'el clon desechable va montado con --bind');
});

test('argsSandboxArreglo no monta ficheros .git, config ni hooks del host', () => {
  const args = argsSandboxArreglo(opcionesArreglo());
  assert.equal(args.some((a) => a.includes('/.git')), false, 'sin rutas .git');
  assert.equal(args.some((a) => a.includes('commondir') || a.includes('gitdir')), false);
});

test('argsSandboxArreglo usa el resolv.conf de systemd en vez del stub 127.0.0.53', () => {
  const args = argsSandboxArreglo(opcionesArreglo());
  const i = args.findIndex((a) => a === '/etc/resolv.conf');
  assert.equal(args[i - 1], '/run/systemd/resolve/resolv.conf');
  assert.equal(args[i - 2], '--ro-bind-try');
});

test('argsSandboxArreglo lanza si el clon o el HOME del arreglo son el HOME real o lo contienen', () => {
  assert.throws(() => argsSandboxArreglo(opcionesArreglo({ clonDir: HOME_REAL })));
  assert.throws(() => argsSandboxArreglo(opcionesArreglo({ clonDir: dirname(HOME_REAL) })));
  assert.throws(() => argsSandboxArreglo(opcionesArreglo({ homeDir: HOME_REAL })));
});

test('argsPasta lleva la red de pasta sin puertos reenviados ni pasarela mapeada', () => {
  const p = argsPasta();
  assert.equal(p[0], '-f', 'en primer plano: pasta espera al comando');
  assert.ok(p.includes('--config-net'));
  for (const par of [['-t', 'none'], ['-u', 'none'], ['-T', 'none'], ['-U', 'none']]) {
    const i = p.indexOf(par[0]);
    assert.equal(p[i + 1], par[1]);
  }
  assert.ok(p.includes('--no-map-gw'));
  assert.equal(p[p.length - 1], '--');
});

// Prueba real con bwrap: lectura dentro de la copia y ausencia de lectura fuera.
const MINIMO = { PATH: '/usr/bin', HOME: '/home/agent', LANG: 'C.UTF-8' };

function bwrapDisponible() {
  const r = spawnSync('bwrap', ['--version'], { encoding: 'utf8', env: MINIMO });
  return !r.error && r.status === 0;
}

test('bwrap: lee dentro de la copia y no ve ficheros fuera de ella', async (t) => {
  if (!bwrapDisponible()) return t.skip('bwrap no disponible');

  const dirTrabajo = mkdtempSync(join(tmpdir(), 'inc-sandbox-'));
  try {
    const copia = join(dirTrabajo, 'copia');
    const ajustes = join(dirTrabajo, 'settings.json');
    const marcaDentro = randomBytes(8).toString('hex');
    const secretoFuera = randomBytes(16).toString('hex');
    const ficheroFuera = join(dirTrabajo, 'fuera.txt');
    mkdirSync(copia);
    writeFileSync(join(copia, 'ok.txt'), `contenido-${marcaDentro}\n`);
    writeFileSync(ajustes, '{}\n');
    writeFileSync(ficheroFuera, `${secretoFuera}\n`);

    // El binario va montado como /opt/claude: se usa el shell, porque un cat multicall (uutils)
    // elige la utilidad por argv[0] y fallaria con ese nombre.
    const shell = realpathSync('/bin/sh');
    const leer = (ruta) =>
      spawnSync(
        'bwrap',
        argsSandboxDiagnostico({
          claudeBin: shell,
          copiaDir: copia,
          ajustesPath: ajustes,
          comando: ['-c', 'cat "$1"', 'sh', ruta],
        }),
        { encoding: 'utf8', env: MINIMO },
      );
    const probe = spawnSync(
      'bwrap',
      argsSandboxDiagnostico({ claudeBin: shell, copiaDir: copia, ajustesPath: ajustes, comando: ['-c', ':'] }),
      { encoding: 'utf8', env: MINIMO },
    );
    if (probe.status !== 0) return t.skip('bwrap no puede crear namespaces en este entorno');

    const dentro = leer('/repo/ok.txt');
    assert.equal(dentro.status, 0, `debe leer el fichero de la copia: ${dentro.stderr}`);
    assert.ok(dentro.stdout.includes(marcaDentro));

    const fuera = leer(ficheroFuera);
    assert.notEqual(fuera.status, 0, 'no debe poder leer fuera de la copia');
    assert.equal(fuera.stdout.includes(secretoFuera), false);
  } finally {
    rmSync(dirTrabajo, { recursive: true, force: true });
  }
});
