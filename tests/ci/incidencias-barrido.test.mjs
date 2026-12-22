// Barrido de procesos y borrado del directorio desechable (ADR-0007).
// SIGTERM a pasta no mata a bwrap ni a sus hijos: el script tiene que encontrarlos y matarlos antes de borrar.
// Las pruebas con pasta + bwrap se saltan si el entorno no puede crear namespaces.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes, randomInt } from 'node:crypto';
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { conDirDesechable, limpiarRestos } from '../../scripts/incidencias/desechable.mjs';
import { motivoSaltoPasta } from './incidencias-namespaces.mjs';

const TIEMPO_MAX_MS = 30_000;

const crearBase = () => mkdtempSync(join(tmpdir(), 'barrido-'));
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));
const sufijo = () => randomBytes(3).toString('hex');
const pidMuerto = () => spawnSync(process.execPath, ['-e', '0']).pid;
const listar = (dir) => (existsSync(dir) ? readdirSync(dir) : []);

// Pids cuyo cmdline contiene el texto.
function procesosCon(texto) {
  return readdirSync('/proc')
    .filter((n) => /^\d+$/.test(n) && Number(n) !== process.pid)
    .filter((n) => {
      try {
        return readFileSync(`/proc/${n}/cmdline`, 'utf8').includes(texto);
      } catch {
        return false;
      }
    })
    .map(Number);
}

// Ninguna prueba deja procesos vivos, tampoco si falla.
function matar(...textos) {
  for (const texto of textos) {
    for (const pid of procesosCon(texto)) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // Ya habia terminado.
      }
    }
  }
}

async function esperar(condicion, mensaje) {
  const inicio = Date.now();
  while (!condicion()) {
    if (Date.now() - inicio > TIEMPO_MAX_MS) throw new Error(mensaje);
    await pausa(50);
  }
}

// Script que lanza pasta + bwrap: dentro, un bucle que ignora TERM y HUP escribe en el HOME desechable.
function escribirScript(tmp) {
  const modulo = new URL('../../scripts/incidencias/desechable.mjs', import.meta.url).href;
  const sandbox = new URL('../../scripts/incidencias/sandbox.mjs', import.meta.url).href;
  const ruta = join(tmp, 'script.mjs');
  writeFileSync(
    ruta,
    `import { conDirDesechable } from ${JSON.stringify(modulo)};
import { argsPasta, argsSandboxArreglo } from ${JSON.stringify(sandbox)};
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
await conDirDesechable({ raiz: process.env.RAIZ, numero: 1 }, async ({ dir, correrHijo }) => {
  for (const nombre of ['home', 'repo', 'mods']) mkdirSync(join(dir, nombre));
  const guion = "trap '' TERM HUP; while true; do echo x >> /home/agent/escrito; sleep " + process.env.MARCA + "; done";
  const args = argsSandboxArreglo({
    claudeBin: '/usr/bin/bash',
    nodeBin: '/usr/bin/true',
    nodeModulesDir: join(dir, 'mods'),
    homeDir: join(dir, 'home'),
    clonDir: join(dir, 'repo'),
    comando: ['-c', guion],
  });
  await correrHijo('pasta', [...argsPasta(), 'bwrap', ...args], { PATH: '/usr/bin', HOME: '/home/agent' });
});
`,
  );
  return ruta;
}

// Lanza el script y espera a que el proceso de dentro del sandbox este escribiendo.
async function conSandbox(fn) {
  const tmp = crearBase();
  const raiz = join(tmp, 'arreglos');
  const marca = `0.05${randomInt(100000, 999999)}`;
  const script = spawn(process.execPath, [escribirScript(tmp)], {
    env: { ...process.env, RAIZ: raiz, MARCA: marca },
    stdio: 'ignore',
  });
  const fin = new Promise((resolver) => script.on('close', (codigo, senal) => resolver({ codigo, senal })));
  try {
    await esperar(
      () => listar(raiz).some((n) => existsSync(join(raiz, n, 'home', 'escrito'))),
      'el sandbox no llego a escribir',
    );
    await fn({ raiz, marca, script, fin });
  } finally {
    script.kill('SIGKILL');
    matar(marca, `${raiz}/`);
    rmSync(tmp, { recursive: true, force: true });
  }
}

describe('conDirDesechable: barrido de procesos del sandbox', () => {
  for (const senal of ['SIGTERM', 'SIGHUP']) {
    it(`${senal} solo al script: no queda ningun proceso y arreglos/ queda vacio`, async (t) => {
      const motivo = motivoSaltoPasta();
      if (motivo) return t.skip(motivo);
      await conSandbox(async ({ raiz, marca, script, fin }) => {
        script.kill(senal);
        const limite = pausa(TIEMPO_MAX_MS).then(() => null);
        const resultado = await Promise.race([fin, limite]);
        assert.notEqual(resultado, null, 'el script no termino');
        assert.deepEqual(procesosCon(marca), [], 'quedan procesos del sandbox');
        assert.deepEqual(procesosCon(`${raiz}/`), [], 'quedan procesos con el directorio en su linea de ordenes');
        assert.deepEqual(listar(raiz), []);
      });
    });
  }

  it('script muerto con SIGKILL: limpiarRestos mata lo que quede y borra el resto', async (t) => {
    const motivo = motivoSaltoPasta();
    if (motivo) return t.skip(motivo);
    await conSandbox(async ({ raiz, marca, script, fin }) => {
      script.kill('SIGKILL');
      await fin;
      await limpiarRestos(raiz);
      assert.deepEqual(procesosCon(marca), []);
      assert.deepEqual(procesosCon(`${raiz}/`), []);
      assert.deepEqual(listar(raiz), []);
    });
  });
});

describe('barrido sin sandbox', () => {
  // Proceso que ignora SIGTERM y lleva la ruta en su linea de ordenes.
  const lanzarTerco = (ruta) =>
    spawn(process.execPath, ['-e', "process.on('SIGTERM',()=>{});setInterval(()=>{},1000)", `${ruta}/x`], {
      stdio: 'ignore',
      detached: true,
    });

  it('salida normal: mata un proceso desligado que usa el directorio antes de borrarlo', async () => {
    const tmp = crearBase();
    let terco;
    try {
      await conDirDesechable({ raiz: join(tmp, 'arreglos'), numero: 1 }, async ({ dir }) => {
        terco = lanzarTerco(dir);
        await pausa(300);
      });
      await esperar(() => terco.signalCode !== null, 'el proceso sigue vivo');
      assert.deepEqual(listar(join(tmp, 'arreglos')), []);
    } finally {
      terco?.kill('SIGKILL');
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('limpiarRestos mata los procesos que usan el resto antes de borrarlo', async () => {
    const tmp = crearBase();
    const dir = join(tmp, `7-${pidMuerto()}-${sufijo()}`);
    mkdirSync(dir);
    const terco = lanzarTerco(dir);
    try {
      await pausa(300);
      await limpiarRestos(tmp);
      await esperar(() => terco.signalCode !== null, 'el proceso sigue vivo');
      assert.equal(existsSync(dir), false);
    } finally {
      terco.kill('SIGKILL');
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe('borrado con directorios sin permiso de escritura', () => {
  // Crea dir/a/b/fichero y quita la escritura a a y b.
  function sinEscritura(dir) {
    mkdirSync(join(dir, 'a', 'b'), { recursive: true });
    writeFileSync(join(dir, 'a', 'b', 'fichero'), 'x');
    chmodSync(join(dir, 'a', 'b'), 0o500);
    chmodSync(join(dir, 'a'), 0o500);
  }

  // Devuelve los permisos para que rmSync pueda limpiar si la prueba falla.
  function restaurar(tmp) {
    spawnSync('chmod', ['-R', 'u+rwX', tmp]);
    rmSync(tmp, { recursive: true, force: true });
  }

  it('conDirDesechable borra el arbol y no sigue enlaces simbolicos', async () => {
    const tmp = crearBase();
    try {
      const fuera = join(tmp, 'fuera');
      mkdirSync(fuera);
      chmodSync(fuera, 0o500);
      await conDirDesechable({ raiz: join(tmp, 'arreglos'), numero: 1 }, async ({ dir }) => {
        sinEscritura(dir);
        symlinkSync(fuera, join(dir, 'enlace'));
      });
      assert.deepEqual(listar(join(tmp, 'arreglos')), []);
      assert.equal(statSync(fuera).mode & 0o777, 0o500, 'se cambio el destino del enlace');
    } finally {
      restaurar(tmp);
    }
  });

  it('limpiarRestos borra un resto con directorios sin escritura', async () => {
    const tmp = crearBase();
    try {
      const dir = join(tmp, `7-${sufijo()}`);
      sinEscritura(dir);
      await limpiarRestos(tmp);
      assert.equal(existsSync(dir), false);
    } finally {
      restaurar(tmp);
    }
  });

  it('limpiarRestos avisa del error de una entrada y sigue con las demas', async (t) => {
    if (process.getuid() === 0) return t.skip('root ignora los permisos');
    const tmp = crearBase();
    const log = t.mock.method(console, 'log', () => {});
    try {
      const restos = [join(tmp, `7-${sufijo()}`), join(tmp, `8-${sufijo()}`)];
      for (const dir of restos) {
        mkdirSync(dir);
        writeFileSync(join(dir, 'token.txt'), 'valor-de-prueba');
      }
      // Sin escritura en la raiz, ninguna entrada se puede quitar: un aviso por cada una.
      chmodSync(tmp, 0o500);
      await limpiarRestos(tmp);
      const avisos = log.mock.calls.map((c) => String(c.arguments[0]));
      assert.equal(avisos.filter((a) => a.startsWith('[WARNING]')).length, 2);
      assert.ok(avisos.every((a) => !a.includes('valor-de-prueba')));
    } finally {
      restaurar(tmp);
    }
  });
});
