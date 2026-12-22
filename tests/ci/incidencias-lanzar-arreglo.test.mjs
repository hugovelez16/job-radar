// Fallo C: el arreglo no arranca si legacy_tiocsti existe y no es 0.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { tiocstiSeguro } from '../../scripts/incidencias/io.mjs';

async function conFichero(contenido, fn) {
  const d = mkdtempSync(join(tmpdir(), 'inc-tiocsti-'));
  try {
    const ruta = join(d, 'legacy_tiocsti');
    if (contenido !== null) writeFileSync(ruta, contenido);
    return await fn(ruta);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
}

test('fallo C: con legacy_tiocsti a 0 el arreglo puede arrancar', async () => {
  assert.equal(await conFichero('0\n', tiocstiSeguro), true);
});

test('fallo C: con legacy_tiocsti a 1 el arreglo no arranca', async () => {
  assert.equal(await conFichero('1\n', tiocstiSeguro), false);
});

test('fallo C: un valor distinto de 0 tambien bloquea', async () => {
  assert.equal(await conFichero('2', tiocstiSeguro), false);
});

test('fallo C: sin el fichero (kernel sin la opcion) se considera seguro', async () => {
  assert.equal(await conFichero(null, tiocstiSeguro), true);
});
