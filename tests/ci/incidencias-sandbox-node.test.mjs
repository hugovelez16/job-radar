// Node dentro del arreglo: binario, modulos globales y enlaces npm/npx montados por piezas,
// sin la raiz de la instalacion. Sin red ni bwrap.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { argsSandboxArreglo } from '../../scripts/incidencias/sandbox.mjs';

function opciones(sobrescribir = {}) {
  return {
    claudeBin: '/usr/local/claude-prueba',
    nodeBin: '/usr/local/node-prueba/bin/node',
    nodeModulesDir: '/usr/local/node-prueba/lib/node_modules',
    homeDir: '/srv/incidencias-test/arreglos/42-abc/home',
    clonDir: '/srv/incidencias-test/arreglos/42-abc/repo',
    comando: ['/issue-work 42'],
    ...sobrescribir,
  };
}

test('node se monta por piezas: binario, modulos y enlaces de npm y npx', () => {
  const args = argsSandboxArreglo(opciones());
  const i = args.indexOf('/opt/node/bin/node');
  assert.equal(args[i - 2], '--ro-bind');
  assert.equal(args[i - 1], '/usr/local/node-prueba/bin/node');
  const m = args.indexOf('/opt/node/lib/node_modules');
  assert.equal(args[m - 2], '--ro-bind');
  assert.equal(args[m - 1], '/usr/local/node-prueba/lib/node_modules');
  const npm = args.indexOf('/opt/node/bin/npm');
  assert.equal(args[npm - 2], '--symlink');
  assert.equal(args[npm - 1], '../lib/node_modules/npm/bin/npm-cli.js');
  const npx = args.indexOf('/opt/node/bin/npx');
  assert.equal(args[npx - 2], '--symlink');
  assert.equal(args[npx - 1], '../lib/node_modules/npm/bin/npx-cli.js');
});

test('no se monta la raiz de la instalacion de node', () => {
  const args = argsSandboxArreglo(opciones());
  assert.equal(args.includes('/usr/local/node-prueba'), false);
  assert.equal(args.includes('/usr/local/node-prueba/lib'), false);
});
