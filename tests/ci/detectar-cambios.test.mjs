import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// El modulo se importa de forma diferida dentro de cada prueba para que el
// fallo por modulo inexistente aparezca en cada caso (ERR_MODULE_NOT_FOUND).
const RUTA_MODULO = new URL('../../.github/scripts/detectar-cambios.mjs', import.meta.url);
const cargar = () => import(RUTA_MODULO.href);

const FLAGS_CLASIFICAR = ['docs', 'hooks', 'web', 'worker', 'db', 'raiz', 'deploy', 'infra'];
const FLAGS_DERIVAR = ['hooks_job', 'qa', 'qa_web', 'qa_worker', 'qa_db', 'build_web', 'build_worker', 'webhook'];

const vacio = (claves) => Object.fromEntries(claves.map((k) => [k, false]));
const con = (claves, activos) => {
  const o = vacio(claves);
  for (const k of activos) o[k] = true;
  return o;
};
const todoTrue = (claves) => Object.fromEntries(claves.map((k) => [k, true]));

// Esperados de clasificar(...) y derivar(...) por caso.
const clas = (...activos) => con(FLAGS_CLASIFICAR, activos);
const der = (...activos) => con(FLAGS_DERIVAR, activos);

const QA_COMPLETO = ['qa', 'qa_web', 'qa_worker', 'qa_db'];
const BUILDS = ['build_web', 'build_worker'];

describe('clasificar: ficheros de documentacion', () => {
  const casos = [
    ['README.md'],
    ['docs/x.md'],
    ['LICENSE'],
    ['.github/ISSUE_TEMPLATE/bug.yml'],
    ['.github/pull_request_template.md'],
  ];
  for (const fichero of casos) {
    it(`${fichero[0]} activa solo docs`, async () => {
      const { clasificar } = await cargar();
      assert.deepEqual(clasificar(fichero), clas('docs'));
    });
  }
});

describe('derivar: ficheros de documentacion', () => {
  it('solo docs no activa hooks, QA, builds ni webhook', async () => {
    const { clasificar, derivar } = await cargar();
    assert.deepEqual(derivar(clasificar(['README.md', 'docs/x.md', 'LICENSE'])), der());
  });
});

describe('ficheros de hooks (regla 1)', () => {
  const casos = [
    '.claude/x.md',
    '.githooks/pre-push',
    'tests/hooks/a.test.mjs',
    'tests/ci/a.test.mjs',
  ];
  for (const fichero of casos) {
    it(`${fichero} activa solo hooks (gana sobre docs)`, async () => {
      const { clasificar } = await cargar();
      assert.deepEqual(clasificar([fichero]), clas('hooks'));
    });

    it(`${fichero} deriva hooks_job sin QA ni builds`, async () => {
      const { clasificar, derivar } = await cargar();
      assert.deepEqual(derivar(clasificar([fichero])), der('hooks_job'));
    });
  }
});

describe('ficheros de infra (regla 2)', () => {
  const casos = ['.github/workflows/ci.yml', '.github/scripts/detectar-cambios.mjs', 'docker-compose.dev.yml'];
  for (const fichero of casos) {
    it(`${fichero} activa infra e hooks`, async () => {
      const { clasificar } = await cargar();
      assert.deepEqual(clasificar([fichero]), clas('infra', 'hooks'));
    });

    it(`${fichero} deriva hooks_job y QA completo, sin builds ni webhook`, async () => {
      const { clasificar, derivar } = await cargar();
      assert.deepEqual(derivar(clasificar([fichero])), der('hooks_job', ...QA_COMPLETO));
    });
  }
});

describe('deploy (regla 2)', () => {
  it('deploy/stack.toml activa deploy, infra e hooks', async () => {
    const { clasificar } = await cargar();
    assert.deepEqual(clasificar(['deploy/stack.toml']), clas('deploy', 'infra', 'hooks'));
  });

  it('deploy/stack.toml deriva hooks_job, QA completo y webhook, sin builds', async () => {
    const { clasificar, derivar } = await cargar();
    assert.deepEqual(derivar(clasificar(['deploy/stack.toml'])), der('hooks_job', ...QA_COMPLETO, 'webhook'));
  });
});

describe('scripts del repo (scripts/**)', () => {
  const casos = ['scripts/incidencias/x.mjs', 'scripts/otro.mjs'];
  for (const fichero of casos) {
    it(`${fichero} activa hooks y conserva raiz, deriva hooks_job y QA completo con builds`, async () => {
      const { clasificar, derivar } = await cargar();
      assert.deepEqual(clasificar([fichero]), clas('hooks', 'raiz'));
      assert.deepEqual(derivar(clasificar([fichero])), der('hooks_job', ...QA_COMPLETO, ...BUILDS));
    });
  }

  it('salidas de scripts/incidencias/x.mjs dan hooks, hooks_job y raiz a \'true\'', async () => {
    const { salidas } = await cargar();
    const out = salidas(['scripts/incidencias/x.mjs'], { todo: false });
    assert.equal(out.hooks, 'true');
    assert.equal(out.hooks_job, 'true');
    assert.equal(out.raiz, 'true');
  });
});

describe('ficheros por workspace (regla 3)', () => {
  it('apps/web/src/a.ts activa web y deriva qa_web y build_web solo', async () => {
    const { clasificar, derivar } = await cargar();
    assert.deepEqual(clasificar(['apps/web/src/a.ts']), clas('web'));
    assert.deepEqual(derivar(clasificar(['apps/web/src/a.ts'])), der('qa', 'qa_web', 'build_web'));
  });

  it('apps/worker/src/a.ts activa worker y deriva qa_worker y build_worker solo', async () => {
    const { clasificar, derivar } = await cargar();
    assert.deepEqual(clasificar(['apps/worker/src/a.ts']), clas('worker'));
    assert.deepEqual(derivar(clasificar(['apps/worker/src/a.ts'])), der('qa', 'qa_worker', 'build_worker'));
  });

  it('packages/db/schema.ts activa db y deriva QA de web, worker y db y ambos builds', async () => {
    const { clasificar, derivar } = await cargar();
    assert.deepEqual(clasificar(['packages/db/schema.ts']), clas('db'));
    assert.deepEqual(derivar(clasificar(['packages/db/schema.ts'])), der('qa', 'qa_web', 'qa_worker', 'qa_db', ...BUILDS));
  });
});

describe('ficheros de la raiz con reglas propias (regla 4)', () => {
  const casos = ['package.json', 'package-lock.json', 'tsconfig.base.json', 'eslint.config.js'];
  for (const fichero of casos) {
    it(`${fichero} activa raiz y deriva QA completo y ambos builds`, async () => {
      const { clasificar, derivar } = await cargar();
      assert.deepEqual(clasificar([fichero]), clas('raiz'));
      assert.deepEqual(derivar(clasificar([fichero])), der(...QA_COMPLETO, ...BUILDS));
    });
  }
});

describe('fichero desconocido (regla 6)', () => {
  it('foo/bar.txt se clasifica como raiz y deriva QA completo y ambos builds', async () => {
    const { clasificar, derivar } = await cargar();
    assert.deepEqual(clasificar(['foo/bar.txt']), clas('raiz'));
    assert.deepEqual(derivar(clasificar(['foo/bar.txt'])), der(...QA_COMPLETO, ...BUILDS));
  });

  it('config/perfil.yaml se clasifica como raiz', async () => {
    const { clasificar } = await cargar();
    assert.deepEqual(clasificar(['config/perfil.yaml']), clas('raiz'));
  });

  it('.github/dependabot.yml se clasifica como raiz', async () => {
    const { clasificar } = await cargar();
    assert.deepEqual(clasificar(['.github/dependabot.yml']), clas('raiz'));
  });
});

describe('casos mixtos y lista vacia', () => {
  it('docs + web activa docs y web, qa_web y build_web, sin qa_worker', async () => {
    const { clasificar, derivar } = await cargar();
    const ficheros = ['docs/x.md', 'apps/web/src/a.ts'];
    assert.deepEqual(clasificar(ficheros), clas('docs', 'web'));
    assert.deepEqual(derivar(clasificar(ficheros)), der('qa', 'qa_web', 'build_web'));
  });

  it('lista vacia deja todos los flags en false', async () => {
    const { clasificar, derivar } = await cargar();
    assert.deepEqual(clasificar([]), clas());
    assert.deepEqual(derivar(clasificar([])), der());
  });
});

describe('todo()', () => {
  it('devuelve todos los flags de clasificar en true', async () => {
    const { todo } = await cargar();
    assert.deepEqual(todo(), todoTrue(FLAGS_CLASIFICAR));
  });

  it('derivar(todo()) deja todas las salidas derivadas en true', async () => {
    const { todo, derivar } = await cargar();
    assert.deepEqual(derivar(todo()), todoTrue(FLAGS_DERIVAR));
  });
});

describe('salidas', () => {
  it('lista vacia con todo true devuelve todas las claves a \'true\'', async () => {
    const { salidas } = await cargar();
    const out = salidas([], { todo: true });
    assert.deepEqual(out, Object.fromEntries([...FLAGS_CLASIFICAR, ...FLAGS_DERIVAR].map((k) => [k, 'true'])));
  });

  it('devuelve cadenas \'true\' o \'false\' y contiene las claves de clasificar y derivar', async () => {
    const { salidas } = await cargar();
    const out = salidas(['README.md'], { todo: false });
    assert.deepEqual(Object.keys(out).sort(), [...FLAGS_CLASIFICAR, ...FLAGS_DERIVAR].sort());
    for (const valor of Object.values(out)) {
      assert.ok(valor === 'true' || valor === 'false', `valor no booleano en cadena: ${valor}`);
    }
  });

  it('README.md con todo false da docs \'true\' y el resto \'false\'', async () => {
    const { salidas } = await cargar();
    const out = salidas(['README.md'], { todo: false });
    assert.equal(out.docs, 'true');
    for (const k of [...FLAGS_CLASIFICAR.filter((k) => k !== 'docs'), ...FLAGS_DERIVAR]) {
      assert.equal(out[k], 'false', `se esperaba 'false' en ${k}`);
    }
  });

  it('apps/web/src/a.ts da qa_web y build_web \'true\' y qa_worker \'false\'', async () => {
    const { salidas } = await cargar();
    const out = salidas(['apps/web/src/a.ts'], { todo: false });
    assert.equal(out.web, 'true');
    assert.equal(out.qa_web, 'true');
    assert.equal(out.build_web, 'true');
    assert.equal(out.qa_worker, 'false');
    assert.equal(out.build_worker, 'false');
  });
});

// Ejecucion por CLI: es lo que usan ci.yml y deploy.yml (stdin, --todo y GITHUB_OUTPUT).
describe('CLI', () => {
  const SCRIPT = fileURLToPath(RUTA_MODULO);
  const ejecutar = (entrada, args = [], env = {}) => {
    const { GITHUB_OUTPUT: _omitido, ...base } = process.env;
    return spawnSync('node', [SCRIPT, ...args], { input: entrada, encoding: 'utf8', env: { ...base, ...env } });
  };
  const aObjeto = (texto) =>
    Object.fromEntries(
      texto
        .split('\n')
        .filter((l) => l !== '')
        .map((l) => l.split('=')),
    );

  it('lee los ficheros de stdin e imprime clave=valor', () => {
    const r = ejecutar('apps/web/src/a.ts\n');
    assert.equal(r.status, 0, r.stderr);
    const out = aObjeto(r.stdout);
    assert.equal(out.web, 'true');
    assert.equal(out.qa_web, 'true');
    assert.equal(out.qa_worker, 'false');
    assert.deepEqual(Object.keys(out).sort(), [...FLAGS_CLASIFICAR, ...FLAGS_DERIVAR].sort());
  });

  it('--todo con stdin vacio deja todas las salidas en true', () => {
    const r = ejecutar('', ['--todo']);
    assert.equal(r.status, 0, r.stderr);
    for (const v of Object.values(aObjeto(r.stdout))) assert.equal(v, 'true');
  });

  it('stdin vacio sin --todo no activa nada', () => {
    const r = ejecutar('');
    assert.equal(r.status, 0, r.stderr);
    for (const v of Object.values(aObjeto(r.stdout))) assert.equal(v, 'false');
  });

  it('anade las mismas lineas al fichero de GITHUB_OUTPUT', () => {
    const dir = mkdtempSync(join(tmpdir(), 'detectar-'));
    try {
      const fichero = join(dir, 'salida');
      const r = ejecutar('docs/a.md\n', [], { GITHUB_OUTPUT: fichero });
      assert.equal(r.status, 0, r.stderr);
      assert.deepEqual(aObjeto(readFileSync(fichero, 'utf8')), aObjeto(r.stdout));
      assert.equal(aObjeto(readFileSync(fichero, 'utf8')).docs, 'true');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
