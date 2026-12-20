import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// El modulo se importa de forma diferida dentro de cada prueba para que el
// fallo por modulo inexistente aparezca en cada caso (ERR_MODULE_NOT_FOUND).
const RUTA_SCRIPT = new URL('../../.github/scripts/generar-novedades.mjs', import.meta.url);
const cargar = () => import(RUTA_SCRIPT.href);
const generar = async (opciones) => (await cargar()).generarNovedades(opciones);

const FECHA_COMMIT = '2026-03-10T12:00:00+01:00';
const FECHA_COMMIT_UTC = Date.parse('2026-03-10T11:00:00Z');
const REGEX_ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/;

const temporales = [];
after(() => {
  for (const dir of temporales) rmSync(dir, { recursive: true, force: true });
});

const entorno = () => {
  const env = {
    ...process.env,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_DATE: FECHA_COMMIT,
    GIT_COMMITTER_DATE: FECHA_COMMIT,
  };
  for (const clave of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete env[clave];
  return env;
};

const git = (repo, ...args) =>
  execFileSync('git', args, { cwd: repo, env: entorno(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

const crearRepo = () => {
  const dir = mkdtempSync(join(tmpdir(), 'novedades-'));
  temporales.push(dir);
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.name', 'Usuario de prueba');
  git(dir, 'config', 'user.email', 'prueba@example.invalid');
  git(dir, 'config', 'commit.gpgsign', 'false');
  return dir;
};

const escribir = (repo, fichero, contenido) => writeFileSync(join(repo, fichero), contenido);
const commitear = (repo, mensaje) => {
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', mensaje);
};
const rama = (repo, nombre) => git(repo, 'checkout', '-q', '-b', nombre);
const ir = (repo, nombre) => git(repo, 'checkout', '-q', nombre);
const fusionar = (repo, nombre) => git(repo, 'merge', '--no-ff', '-q', '-m', `Merge ${nombre}`, nombre);
const sha = (repo) => git(repo, 'rev-parse', '--short=7', 'HEAD');

// CHANGELOG con un bloque Unreleased (cuerpo) y una version publicada que no debe contar.
const changelog = (unreleased) =>
  `# Changelog\n\n## [Unreleased]\n\n${unreleased}\n## [0.1.0] - 2026-01-01\n\n### Anadido\n- Entrada publicada\n`;

const base = (repo) => {
  escribir(repo, 'CHANGELOG.md', changelog(''));
  commitear(repo, 'chore: changelog base');
};

// Quita la fecha tras comprobar que es ISO 8601 UTC; el resto se compara con deepEqual.
const sinFecha = (res) => ({
  versiones: res.versiones.map(({ fecha, ...version }) => {
    assert.match(fecha, REGEX_ISO_UTC);
    return version;
  }),
});

describe('generarNovedades: merges con entradas nuevas', () => {
  it('un merge --no-ff con una entrada nueva genera una version con su tipo y sha de 7 caracteres', async () => {
    const repo = crearRepo();
    base(repo);
    rama(repo, 'feat/1');
    escribir(repo, 'CHANGELOG.md', changelog('### Anadido\n- Nueva oferta\n'));
    commitear(repo, 'feat: nueva oferta');
    ir(repo, 'main');
    fusionar(repo, 'feat/1');
    const esperadoSha = sha(repo);

    const res = await generar({ repo });

    assert.equal(esperadoSha.length, 7);
    assert.deepEqual(sinFecha(res), {
      versiones: [{ sha: esperadoSha, secciones: [{ tipo: 'Anadido', entradas: [{ texto: 'Nueva oferta' }] }] }],
    });
    assert.equal(Date.parse(res.versiones[0].fecha), FECHA_COMMIT_UTC);
  });

  it('dos merges consecutivos generan dos versiones, la mas nueva primero, sin duplicados', async () => {
    const repo = crearRepo();
    base(repo);
    rama(repo, 'feat/a');
    escribir(repo, 'CHANGELOG.md', changelog('### Anadido\n- Primera\n'));
    commitear(repo, 'feat: primera');
    ir(repo, 'main');
    fusionar(repo, 'feat/a');
    const shaA = sha(repo);

    rama(repo, 'feat/b');
    escribir(repo, 'CHANGELOG.md', changelog('### Anadido\n- Primera\n- Segunda\n'));
    commitear(repo, 'feat: segunda');
    ir(repo, 'main');
    fusionar(repo, 'feat/b');
    const shaB = sha(repo);

    const res = await generar({ repo });

    assert.deepEqual(sinFecha(res), {
      versiones: [
        { sha: shaB, secciones: [{ tipo: 'Anadido', entradas: [{ texto: 'Segunda' }] }] },
        { sha: shaA, secciones: [{ tipo: 'Anadido', entradas: [{ texto: 'Primera' }] }] },
      ],
    });
  });

  it('las secciones siguen el orden de aparicion en el changelog y omiten las vacias', async () => {
    const repo = crearRepo();
    escribir(repo, 'CHANGELOG.md', changelog('### Cambiado\n\n### Anadido\n\n### Corregido\n'));
    commitear(repo, 'chore: changelog base');
    rama(repo, 'feat/orden');
    escribir(
      repo,
      'CHANGELOG.md',
      changelog('### Cambiado\n- Cambio X\n\n### Anadido\n- Alta Y\n\n### Corregido\n'),
    );
    commitear(repo, 'feat: orden');
    ir(repo, 'main');
    fusionar(repo, 'feat/orden');
    const esperadoSha = sha(repo);

    const res = await generar({ repo });

    assert.deepEqual(sinFecha(res), {
      versiones: [
        {
          sha: esperadoSha,
          secciones: [
            { tipo: 'Cambiado', entradas: [{ texto: 'Cambio X' }] },
            { tipo: 'Anadido', entradas: [{ texto: 'Alta Y' }] },
          ],
        },
      ],
    });
  });
});

describe('generarNovedades: reformulaciones y movimientos', () => {
  it('una entrada solo reformulada cuenta como nueva y la version antigua no reaparece', async () => {
    const repo = crearRepo();
    base(repo);
    escribir(repo, 'CHANGELOG.md', changelog('### Anadido\n- Vista de ofertas\n'));
    commitear(repo, 'feat: vista de ofertas');
    const shaA = sha(repo);

    rama(repo, 'feat/reformula');
    escribir(repo, 'CHANGELOG.md', changelog('### Anadido\n- Vista de ofertas filtrable\n'));
    commitear(repo, 'docs: reformula la entrada');
    ir(repo, 'main');
    fusionar(repo, 'feat/reformula');
    const shaB = sha(repo);

    const res = await generar({ repo });

    assert.deepEqual(sinFecha(res), {
      versiones: [
        { sha: shaB, secciones: [{ tipo: 'Anadido', entradas: [{ texto: 'Vista de ofertas filtrable' }] }] },
        { sha: shaA, secciones: [{ tipo: 'Anadido', entradas: [{ texto: 'Vista de ofertas' }] }] },
      ],
    });
  });

  it('un merge que solo cambia otro fichero no genera version', async () => {
    const repo = crearRepo();
    base(repo);
    escribir(repo, 'CHANGELOG.md', changelog('### Anadido\n- Vista de ofertas\n'));
    commitear(repo, 'feat: vista de ofertas');
    const shaA = sha(repo);

    rama(repo, 'docs/readme');
    escribir(repo, 'README.md', 'Documentacion\n');
    commitear(repo, 'docs: readme');
    ir(repo, 'main');
    fusionar(repo, 'docs/readme');

    const res = await generar({ repo });

    assert.deepEqual(sinFecha(res), {
      versiones: [{ sha: shaA, secciones: [{ tipo: 'Anadido', entradas: [{ texto: 'Vista de ofertas' }] }] }],
    });
  });

  it('mover una entrada identica de Cambiado a Corregido no genera version', async () => {
    const repo = crearRepo();
    base(repo);
    escribir(repo, 'CHANGELOG.md', changelog('### Cambiado\n- Ajusta el filtro\n'));
    commitear(repo, 'feat: ajusta el filtro');
    const shaA = sha(repo);

    rama(repo, 'fix/mueve');
    escribir(repo, 'CHANGELOG.md', changelog('### Corregido\n- Ajusta el filtro\n'));
    commitear(repo, 'fix: mueve la entrada');
    ir(repo, 'main');
    fusionar(repo, 'fix/mueve');

    const res = await generar({ repo });

    assert.deepEqual(sinFecha(res), {
      versiones: [{ sha: shaA, secciones: [{ tipo: 'Cambiado', entradas: [{ texto: 'Ajusta el filtro' }] }] }],
    });
  });
});

describe('generarNovedades: merge de main hacia una rama de trabajo', () => {
  it('no genera version propia para main y tras fusionar la rama aparece una sola version', async () => {
    const repo = crearRepo();
    base(repo);
    rama(repo, 'feat/trabajo');
    escribir(repo, 'CHANGELOG.md', changelog('### Anadido\n- Entrada de la rama\n'));
    commitear(repo, 'feat: entrada de la rama');

    ir(repo, 'main');
    escribir(repo, 'README.md', 'Proyecto\n');
    commitear(repo, 'docs: readme');

    ir(repo, 'feat/trabajo');
    fusionar(repo, 'main');

    assert.deepEqual(await generar({ repo, ref: 'main' }), { versiones: [] });

    ir(repo, 'main');
    fusionar(repo, 'feat/trabajo');
    const shaFusion = sha(repo);

    const res = await generar({ repo, ref: 'main' });

    assert.deepEqual(sinFecha(res), {
      versiones: [{ sha: shaFusion, secciones: [{ tipo: 'Anadido', entradas: [{ texto: 'Entrada de la rama' }] }] }],
    });
  });
});

describe('generarNovedades: parseo del bloque Unreleased', () => {
  it('una continuacion en varias lineas se une en un solo texto', async () => {
    const repo = crearRepo();
    base(repo);
    escribir(
      repo,
      'CHANGELOG.md',
      changelog('### Anadido\n- Primera linea de la\n  entrada continuada\n  en tres lineas\n'),
    );
    commitear(repo, 'feat: entrada larga');
    const esperadoSha = sha(repo);

    const res = await generar({ repo });

    assert.deepEqual(sinFecha(res), {
      versiones: [
        {
          sha: esperadoSha,
          secciones: [
            { tipo: 'Anadido', entradas: [{ texto: 'Primera linea de la entrada continuada en tres lineas' }] },
          ],
        },
      ],
    });
  });

  it('un texto con HTML se conserva literal, sin interpretar ni escapar', async () => {
    const repo = crearRepo();
    base(repo);
    escribir(repo, 'CHANGELOG.md', changelog('### Anadido\n- <script>alert(1)</script>\n'));
    commitear(repo, 'feat: entrada con html');
    const esperadoSha = sha(repo);

    const res = await generar({ repo });

    assert.deepEqual(sinFecha(res), {
      versiones: [
        {
          sha: esperadoSha,
          secciones: [{ tipo: 'Anadido', entradas: [{ texto: '<script>alert(1)</script>' }] }],
        },
      ],
    });
  });
});

describe('generarNovedades: sin entradas', () => {
  it('un repositorio sin CHANGELOG.md, con commits que no lo tocan, devuelve versiones vacias', async () => {
    const repo = crearRepo();
    escribir(repo, 'README.md', 'Proyecto\n');
    commitear(repo, 'docs: readme');
    escribir(repo, 'README.md', 'Proyecto actualizado\n');
    commitear(repo, 'docs: readme actualizado');

    assert.deepEqual(await generar({ repo }), { versiones: [] });
  });
});

describe('generar-novedades.mjs: CLI', () => {
  const cli = (...args) =>
    spawnSync(process.execPath, [fileURLToPath(RUTA_SCRIPT), ...args], { encoding: 'utf8', env: entorno() });

  const dirSalida = () => {
    const dir = mkdtempSync(join(tmpdir(), 'novedades-salida-'));
    temporales.push(dir);
    return dir;
  };

  it('escribe en --salida un JSON valido, con sangria de 2 y salto final, igual a generarNovedades', async () => {
    const repo = crearRepo();
    base(repo);
    escribir(repo, 'CHANGELOG.md', changelog('### Anadido\n- Nueva oferta\n'));
    commitear(repo, 'feat: nueva oferta');
    const salida = join(dirSalida(), 'novedades.json');

    const r = cli('--repo', repo, '--salida', salida);

    assert.equal(r.status, 0, r.stderr);
    const contenido = readFileSync(salida, 'utf8');
    const json = JSON.parse(contenido);
    assert.equal(contenido, `${JSON.stringify(json, null, 2)}\n`);
    assert.deepEqual(json, await generar({ repo }));
  });

  it('sale con codigo 1 y un mensaje [ERROR] en stderr si git falla', () => {
    const dir = dirSalida();
    const salida = join(dir, 'novedades.json');

    const r = cli('--repo', dir, '--salida', salida);

    assert.equal(r.status, 1);
    assert.match(r.stderr, /^\[ERROR\]/m);
  });
});
