// Criterios 1, 2 y 3 del directorio desechable del agente de incidencias (ADR-0007).
// Modulo bajo prueba: scripts/incidencias/desechable.mjs.
// Sin red: el clon se prueba contra un repo git local temporal.
// Las credenciales no aparecen como literales: el token simulado es un fichero de texto sin valor real.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Importacion diferida: el fallo por modulo inexistente aparece en cada caso.
const RUTA_MODULO = new URL('../../scripts/incidencias/desechable.mjs', import.meta.url);
const cargar = () => import(RUTA_MODULO.href);

const TIEMPO_MAX_MS = 10_000;
const SENALES = ['SIGHUP', 'SIGTERM', 'SIGINT'];

const crearBase = () => mkdtempSync(join(tmpdir(), 'desechable-'));

// Lista de entradas de un directorio; [] si no existe.
function entradas(dir) {
  try {
    return readdirSync(dir);
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
}

// Sufijo aleatorio de 6 caracteres, como el de mkdtemp.
const sufijo = () => randomBytes(3).toString('hex');

// PID de un proceso ya terminado (no debe estar vivo).
function pidMuerto() {
  return spawnSync(process.execPath, ['-e', '0']).pid;
}

function crearEntrada(raiz, nombre) {
  const dir = join(raiz, nombre);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'token.txt'), 'valor-de-prueba');
  return dir;
}

// Script hijo que usa conDirDesechable. Vive en un directorio temporal, no en el repo.
function escribirHijo(dirTmp, nombre, cuerpo) {
  const href = pathToFileURL(fileURLToPath(RUTA_MODULO)).href;
  const ruta = join(dirTmp, nombre);
  writeFileSync(
    ruta,
    [
      `import { conDirDesechable } from ${JSON.stringify(href)};`,
      `import { writeFileSync } from 'node:fs';`,
      `import { join } from 'node:path';`,
      `const raiz = process.env.RAIZ;`,
      cuerpo,
      '',
    ].join('\n'),
  );
  return ruta;
}

// Hijo que lanza un sleep 30 con correrHijo; avisa LISTO antes de lanzarlo.
const CUERPO_CON_HIJO = `
await conDirDesechable({ raiz, numero: 1 }, async ({ dir, correrHijo }) => {
  writeFileSync(join(dir, 'token.txt'), 'valor-de-prueba');
  process.stdout.write('LISTO\\n');
  await correrHijo('sleep', ['30'], process.env);
});
`;

// Hijo que espera sin proceso hijo, respetando la senal; avisa LISTO y ABORTADA.
const CUERPO_ESPERA = `
await conDirDesechable({ raiz, numero: 1 }, ({ dir, senal }) => new Promise((resolver) => {
  writeFileSync(join(dir, 'token.txt'), 'valor-de-prueba');
  const t = setTimeout(resolver, 30000);
  senal.addEventListener('abort', () => {
    clearTimeout(t);
    process.stdout.write('ABORTADA\\n');
    resolver();
  }, { once: true });
  process.stdout.write('LISTO\\n');
}));
`;

// Lanza el hijo, espera LISTO, manda la senal y devuelve codigo, senal y salidas.
async function ejecutarCaso(ruta, raiz, senal) {
  const hijo = spawn(process.execPath, [ruta], {
    env: { ...process.env, RAIZ: raiz },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const estado = { out: '', err: '' };
  hijo.stdout.on('data', (d) => {
    estado.out += d;
  });
  hijo.stderr.on('data', (d) => {
    estado.err += d;
  });
  try {
    const inicio = Date.now();
    while (!estado.out.includes('LISTO')) {
      if (Date.now() - inicio > TIEMPO_MAX_MS) {
        throw new Error(`el hijo no avisó LISTO. stderr: ${estado.err}`);
      }
      await new Promise((r) => setTimeout(r, 20));
    }
    hijo.kill(senal);
    return await new Promise((resolver, rechazar) => {
      const t = setTimeout(
        () => rechazar(new Error(`el hijo no termino en ${TIEMPO_MAX_MS} ms. stderr: ${estado.err}`)),
        TIEMPO_MAX_MS,
      );
      hijo.on('close', (code, signalRecibida) => {
        clearTimeout(t);
        resolver({ code, signal: signalRecibida, ...estado });
      });
    });
  } finally {
    if (hijo.exitCode === null && hijo.signalCode === null) hijo.kill('SIGKILL');
  }
}

// Criterio 1: senales durante un hijo en marcha y durante una espera sin hijo.
describe('conDirDesechable: senales (criterio 1)', () => {
  for (const senal of SENALES) {
    it(`${senal} con un proceso hijo en marcha: termina pronto, codigo distinto de 0 y arreglos/ vacio`, async () => {
      const tmp = crearBase();
      try {
        const raiz = join(tmp, 'arreglos');
        const ruta = escribirHijo(tmp, `hijo-${senal}.mjs`, CUERPO_CON_HIJO);
        const r = await ejecutarCaso(ruta, raiz, senal);
        assert.notEqual(r.code, 0, `codigo ${r.code}, senal ${r.signal}, stderr: ${r.err}`);
        assert.deepEqual(entradas(raiz), []);
      } finally {
        rmSync(tmp, { recursive: true, force: true });
      }
    });

    it(`${senal} durante una espera sin hijo: la senal aborta, termina y arreglos/ vacio`, async () => {
      const tmp = crearBase();
      try {
        const raiz = join(tmp, 'arreglos');
        const ruta = escribirHijo(tmp, `espera-${senal}.mjs`, CUERPO_ESPERA);
        const r = await ejecutarCaso(ruta, raiz, senal);
        assert.match(r.out, /ABORTADA/, `la senal no llego a senal.aborted. stderr: ${r.err}`);
        assert.notEqual(r.code, 0, `codigo ${r.code}, senal ${r.signal}, stderr: ${r.err}`);
        assert.deepEqual(entradas(raiz), []);
      } finally {
        rmSync(tmp, { recursive: true, force: true });
      }
    });
  }
});

// Comportamiento sin senal: crea raiz y dir con el formato acordado, devuelve el valor de fn y borra dir.
describe('conDirDesechable: camino normal', () => {
  it('crea raiz 0700 y dir <numero>-<pid>-XXXXXX, devuelve el valor de fn y borra dir', async () => {
    const { conDirDesechable } = await cargar();
    const tmp = crearBase();
    try {
      const raiz = join(tmp, 'arreglos');
      let dentro;
      const valor = await conDirDesechable({ raiz, numero: 42 }, async ({ dir }) => {
        dentro = dir;
        assert.match(basename(dir), new RegExp(`^42-${process.pid}-[A-Za-z0-9]{6}$`));
        assert.equal(dirname(dir), raiz);
        assert.ok(statSync(dir).isDirectory());
        return 'resultado';
      });
      assert.equal(valor, 'resultado');
      assert.equal(existsSync(dentro), false, 'dir no se borro tras fn');
      assert.equal(statSync(raiz).mode & 0o777, 0o700);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('si fn lanza error, borra dir y propaga el error', async () => {
    const { conDirDesechable } = await cargar();
    const tmp = crearBase();
    try {
      const raiz = join(tmp, 'arreglos');
      let dentro;
      await assert.rejects(
        conDirDesechable({ raiz, numero: 3 }, async ({ dir }) => {
          dentro = dir;
          throw new Error('fallo de prueba');
        }),
        /fallo de prueba/,
      );
      assert.equal(existsSync(dentro), false, 'dir no se borro tras el error');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('correrHijo resuelve el codigo de salida del proceso', async () => {
    const { conDirDesechable } = await cargar();
    const tmp = crearBase();
    try {
      const codigo = await conDirDesechable({ raiz: join(tmp, 'arreglos'), numero: 1 }, ({ correrHijo }) =>
        correrHijo(process.execPath, ['-e', 'process.exit(3)'], process.env),
      );
      assert.equal(codigo, 3);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});

// Criterio 2: limpieza de restos de ejecuciones anteriores.
describe('limpiarRestos (criterio 2)', () => {
  it('borra las entradas <n>-<pid>-<aleatorio> con pid muerto, con su contenido', async () => {
    const { limpiarRestos } = await cargar();
    const tmp = crearBase();
    try {
      const raiz = join(tmp, 'arreglos');
      const dir = crearEntrada(raiz, `7-${pidMuerto()}-${sufijo()}`);
      await limpiarRestos(raiz);
      assert.equal(existsSync(dir), false);
      assert.deepEqual(entradas(raiz), []);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('borra las entradas de formato antiguo <n>-<aleatorio>', async () => {
    const { limpiarRestos } = await cargar();
    const tmp = crearBase();
    try {
      const raiz = join(tmp, 'arreglos');
      const dir = crearEntrada(raiz, `7-${sufijo()}`);
      await limpiarRestos(raiz);
      assert.equal(existsSync(dir), false);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('conserva las entradas cuyo pid sigue vivo', async () => {
    const { limpiarRestos } = await cargar();
    const tmp = crearBase();
    try {
      const raiz = join(tmp, 'arreglos');
      const dir = crearEntrada(raiz, `7-${process.pid}-${sufijo()}`);
      await limpiarRestos(raiz);
      assert.equal(existsSync(join(dir, 'token.txt')), true);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('no falla si raiz no existe', async () => {
    const { limpiarRestos } = await cargar();
    const tmp = crearBase();
    try {
      await limpiarRestos(join(tmp, 'no-existe', 'arreglos'));
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('no toca entradas con otro formato', async () => {
    const { limpiarRestos } = await cargar();
    const tmp = crearBase();
    try {
      const raiz = join(tmp, 'arreglos');
      const dir = crearEntrada(raiz, 'notas-sin-formato');
      await limpiarRestos(raiz);
      assert.equal(existsSync(dir), true);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});

// Criterio 3: el clon desechable queda con core.hooksPath = .githooks y la rama pedida.
describe('prepararClon (criterio 3)', () => {
  // Entorno minimo: sin configuracion global ni de sistema, con autor de prueba.
  const entornoGit = () => ({
    PATH: process.env.PATH,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
    GIT_AUTHOR_NAME: 'Prueba',
    GIT_AUTHOR_EMAIL: 'prueba@example.invalid',
    GIT_COMMITTER_NAME: 'Prueba',
    GIT_COMMITTER_EMAIL: 'prueba@example.invalid',
  });
  const git = (args, cwd) => execFileSync('git', args, { cwd, env: entornoGit(), encoding: 'utf8' }).trim();

  // Repo origen local con una rama main y un commit.
  function crearOrigen(tmp) {
    const origen = join(tmp, 'origen');
    mkdirSync(origen);
    git(['init', '-q', '-b', 'main'], origen);
    writeFileSync(join(origen, 'README.md'), 'prueba\n');
    git(['add', 'README.md'], origen);
    git(['commit', '-q', '-m', 'inicial'], origen);
    return origen;
  }

  it('clona, crea la rama desde origin/main y fija core.hooksPath a .githooks', async () => {
    const { prepararClon } = await cargar();
    const tmp = crearBase();
    try {
      const origen = crearOrigen(tmp);
      const esperado = git(['rev-parse', 'HEAD'], origen);
      const clon = join(tmp, 'clon');
      await prepararClon({
        url: origen,
        clonDir: clon,
        rama: 'fix/9-incidencia-1',
        env: entornoGit(),
        signal: new AbortController().signal,
      });
      assert.equal(git(['config', '--local', '--get', 'core.hooksPath'], clon), '.githooks');
      assert.equal(git(['branch', '--show-current'], clon), 'fix/9-incidencia-1');
      assert.equal(git(['rev-parse', 'HEAD'], clon), esperado);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('rechaza si el origen no existe', async () => {
    const { prepararClon } = await cargar();
    const tmp = crearBase();
    try {
      await assert.rejects(
        prepararClon({
          url: join(tmp, 'no-existe'),
          clonDir: join(tmp, 'clon'),
          rama: 'fix/9-incidencia-1',
          env: entornoGit(),
          signal: new AbortController().signal,
        }),
      );
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
