// Fallo B: el arreglo no alcanza el loopback del host ni su IP. Se lanza bajo pasta + bwrap.
// Un servidor de prueba en 127.0.0.1 del host es el control: desde el host responde; desde dentro, no.
// Se salta si no hay pasta o bwrap. Sin red externa: no comprueba GitHub ni el registro de npm.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { argsPasta, argsSandboxArreglo } from '../../scripts/incidencias/sandbox.mjs';

const MINIMO = { PATH: '/usr/bin', HOME: '/home/agent', LANG: 'C.UTF-8' };

function disponible(bin, args) {
  const r = spawnSync(bin, args, { encoding: 'utf8', env: MINIMO });
  return !r.error && r.status === 0;
}

// pasta no devuelve la salida por pipes en este entorno: el resultado se escribe en un fichero
// dentro del HOME desechable (montado en el sandbox) y se lee al terminar.
function correr(bin, args, timeoutMs) {
  return new Promise((resolver) => {
    const hijo = spawn(bin, args, { env: MINIMO, stdio: 'ignore' });
    const reloj = setTimeout(() => hijo.kill('SIGKILL'), timeoutMs);
    hijo.on('close', (codigo) => {
      clearTimeout(reloj);
      resolver(codigo);
    });
  });
}

test('fallo B: desde el arreglo no se alcanza el loopback ni la IP del host', async (t) => {
  if (!disponible('pasta', ['--version']) || !disponible('bwrap', ['--version'])) {
    return t.skip('pasta o bwrap no disponibles');
  }

  const servidor = createServer((_, respuesta) => respuesta.end('ok-control'));
  await new Promise((resolver) => servidor.listen(0, '127.0.0.1', resolver));
  const { port } = servidor.address();
  try {
    const control = await fetch(`http://127.0.0.1:${port}/`);
    assert.equal(await control.text(), 'ok-control', 'control: el servidor responde desde el host');

    const ipHost = Object.values(networkInterfaces())
      .flat()
      .find((i) => i?.family === 'IPv4' && !i.internal)?.address;

    const d = mkdtempSync(join(tmpdir(), 'inc-red-'));
    try {
      const arreglo = join(d, 'arreglo');
      mkdirSync(join(arreglo, 'home'), { recursive: true });
      mkdirSync(join(arreglo, 'repo'));
      mkdirSync(join(d, 'mods'));
      const destinos = ['127.0.0.1', ...(ipHost ? [ipHost] : [])];
      const lineas = destinos.map(
        (h) =>
          `if timeout 3 bash -c "exec 3<>/dev/tcp/${h}/${port}" 2>/dev/null; then echo ALCANZABLE ${h}; else echo NO_ALCANZABLE ${h}; fi`,
      );
      // El HOME desechable se monta en /home/agent: ahi queda el resultado.
      const guion = `( ${lineas.join('\n')}\n ) > /home/agent/resultado.txt 2>&1`;
      const args = argsSandboxArreglo({
        claudeBin: '/usr/bin/bash',
        nodeBin: '/usr/bin/true',
        nodeModulesDir: join(d, 'mods'),
        homeDir: join(arreglo, 'home'),
        clonDir: join(arreglo, 'repo'),
        comando: ['-c', guion],
      });

      await correr('pasta', [...argsPasta(), 'bwrap', ...args], 90000);
      const salida = readFileSync(join(arreglo, 'home', 'resultado.txt'), 'utf8');
      for (const h of destinos) {
        assert.match(salida, new RegExp(`NO_ALCANZABLE ${h.replaceAll('.', '\\.')}`), `desde dentro no debe alcanzarse ${h}`);
      }
      assert.doesNotMatch(salida, /^ALCANZABLE/m, 'ningun destino alcanzable');
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  } finally {
    servidor.close();
  }
});
