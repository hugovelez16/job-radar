import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';

// El modulo se importa de forma diferida dentro de cada prueba para que el
// fallo por modulo inexistente aparezca en cada caso (ERR_MODULE_NOT_FOUND).
const RUTA_MODULO = new URL('../../.github/scripts/alcance-incidencias.mjs', import.meta.url);
const cargar = () => import(RUTA_MODULO.href);

const SHA = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
const SHA_OTRO = '0123456789abcdef0123456789abcdef01234567';
const PREFIJO7 = SHA.slice(0, 7);
const AUTOR_INCIDENCIAS = 'bot-incidencias';
const REPO = 'dueno/repo';
const BASE = `/repos/${REPO}`;
// Token generado en cada ejecucion; nunca literal.
const TOKEN = randomBytes(8).toString('hex');
const CUERPO_HTTP = 'CUERPO-DE-PRUEBA-NO-VOLCAR';

const linea = (revisor, veredicto, sha = SHA) => `[${revisor}] VEREDICTO: ${veredicto} ${sha}`;
const comentario = (...lineas) => ({ body: lineas.join('\n') });
const ambosAptos = (sha = SHA) => [
  comentario(linea('code-reviewer', 'APTO', sha)),
  comentario(linea('security-reviewer', 'APTO', sha)),
];

describe('rutaPermitida: rutas permitidas', () => {
  const casos = [
    'apps/web/src/app/page.tsx',
    'apps/web/src/x.ts',
    'apps/worker/src/scoring/prompt.ts',
    'packages/db/src/consultas.ts',
    'apps/worker/test/x.ts',
    'apps/web/tests/a/b.ts',
    'apps/web/src/lib/x.test.ts',
    'apps/worker/foo/bar.test.mjs',
    'apps/web/lib/x.test.ts',
    'packages/db/src/x.test.ts',
    'docs/operaciones/entorno-local.md',
    'docs/operaciones/sub/a.md',
    'CHANGELOG.md',
    './CHANGELOG.md',
    '  CHANGELOG.md  ',
  ];
  for (const ruta of casos) {
    it(`permite ${JSON.stringify(ruta)}`, async () => {
      const { rutaPermitida } = await cargar();
      assert.equal(rutaPermitida(ruta), true);
    });
  }
});

describe('rutaPermitida: rutas prohibidas', () => {
  const casos = [
    '.claude/settings.json',
    '.githooks/pre-commit',
    '.github/workflows/ci.yml',
    '.github/scripts/alcance-incidencias.mjs',
    'config/perfil.yaml',
    'deploy/docker-compose.prod.yml',
    'docker-compose.dev.yml',
    'packages/db/drizzle/0005_x.sql',
    'packages/db/drizzle/meta/_journal.json',
    'apps/web/Dockerfile',
    'apps/worker/Dockerfile.dev',
    'Dockerfile.dev',
    'package.json',
    'apps/web/package.json',
    'package-lock.json',
    'packages/db/package.json',
    'CLAUDE.md',
    'AGENTS.md',
    'tests/hooks/x.test.mjs',
    'tests/ci/x.test.mjs',
    'docs/decisiones/ADR-0007-x.md',
    'docs/flujo/issues.md',
    'apps/web/src/../../../.github/x',
    'apps/web/src/../package.json',
    'apps/web/src/./x.ts',
    '/apps/web/src/x.ts',
    'apps\\web\\src\\x.ts',
    'apps/web/src/x\u0000.ts',
    'apps/web/node_modules/pkg/src/x.ts',
    'apps/web/.next/cache/x.ts',
    'apps/web/next.config.ts',
    'apps/web/vitest.config.ts',
    'CHANGELOG.md.bak',
    'docs/operaciones',
    'docs/operacionesX/a.md',
    'apps/web/src',
    'scripts/generar-totp.mjs',
    'changelog.md',
    'apps/web/SRC/x.ts',
    'apps/web/srcx/x.ts',
    'apps/web/lib/x.ts',
    'apps/web/lib/x.test.css',
    '',
    '   ',
  ];
  for (const ruta of casos) {
    it(`rechaza ${JSON.stringify(ruta)}`, async () => {
      const { rutaPermitida } = await cargar();
      assert.equal(rutaPermitida(ruta), false);
    });
  }
});

describe('evaluarRutas', () => {
  it('sin ficheros no devuelve prohibidas', async () => {
    const { evaluarRutas } = await cargar();
    assert.deepEqual(evaluarRutas([]), { prohibidas: [] });
  });

  it('solo rutas permitidas no genera prohibidas', async () => {
    const { evaluarRutas } = await cargar();
    const r = evaluarRutas([
      { filename: 'apps/web/src/a.ts' },
      { filename: 'docs/operaciones/b.md' },
      { filename: 'CHANGELOG.md' },
    ]);
    assert.deepEqual(r, { prohibidas: [] });
  });

  it('lista las prohibidas en orden de aparicion sin duplicados', async () => {
    const { evaluarRutas } = await cargar();
    const r = evaluarRutas([
      { filename: 'package.json' },
      { filename: 'apps/web/src/a.ts' },
      { filename: '.claude/settings.json' },
      { filename: 'package.json' },
    ]);
    assert.deepEqual(r, { prohibidas: ['package.json', '.claude/settings.json'] });
  });

  it('revisa previous_filename de un renombrado desde ruta prohibida', async () => {
    const { evaluarRutas } = await cargar();
    const r = evaluarRutas([
      { filename: 'apps/web/src/x.ts', previous_filename: '.github/x' },
    ]);
    assert.deepEqual(r, { prohibidas: ['.github/x'] });
  });

  it('marca prohibido un renombrado hacia ruta prohibida', async () => {
    const { evaluarRutas } = await cargar();
    const r = evaluarRutas([
      { filename: '.github/y', previous_filename: 'apps/web/src/y.ts' },
    ]);
    assert.deepEqual(r, { prohibidas: ['.github/y'] });
  });

  it('no duplica si filename y previous_filename coinciden', async () => {
    const { evaluarRutas } = await cargar();
    const r = evaluarRutas([{ filename: 'package.json', previous_filename: 'package.json' }]);
    assert.deepEqual(r, { prohibidas: ['package.json'] });
  });
});

describe('evaluarVeredictos', () => {
  it('ambos APTO con sha completo cumplen', async () => {
    const { evaluarVeredictos } = await cargar();
    assert.deepEqual(evaluarVeredictos(ambosAptos(), SHA), { ok: true, faltan: [] });
  });

  it('ambos APTO con prefijo de 7 caracteres cumplen', async () => {
    const { evaluarVeredictos } = await cargar();
    assert.deepEqual(evaluarVeredictos(ambosAptos(PREFIJO7), SHA), { ok: true, faltan: [] });
  });

  it('falta el veredicto de security-reviewer', async () => {
    const { evaluarVeredictos } = await cargar();
    const comentarios = [comentario(linea('code-reviewer', 'APTO'))];
    assert.deepEqual(evaluarVeredictos(comentarios, SHA), {
      ok: false,
      faltan: ['security-reviewer'],
    });
  });

  it('falta el veredicto de code-reviewer', async () => {
    const { evaluarVeredictos } = await cargar();
    const comentarios = [comentario(linea('security-reviewer', 'APTO'))];
    assert.deepEqual(evaluarVeredictos(comentarios, SHA), {
      ok: false,
      faltan: ['code-reviewer'],
    });
  });

  it('sin comentarios faltan ambos en orden code-reviewer, security-reviewer', async () => {
    const { evaluarVeredictos } = await cargar();
    assert.deepEqual(evaluarVeredictos([], SHA), {
      ok: false,
      faltan: ['code-reviewer', 'security-reviewer'],
    });
  });

  it('el ultimo veredicto NO APTO tras un APTO no cumple', async () => {
    const { evaluarVeredictos } = await cargar();
    const comentarios = [
      ...ambosAptos(),
      comentario(linea('code-reviewer', 'NO APTO')),
    ];
    assert.deepEqual(evaluarVeredictos(comentarios, SHA), {
      ok: false,
      faltan: ['code-reviewer'],
    });
  });

  it('un APTO tras un NO APTO cumple', async () => {
    const { evaluarVeredictos } = await cargar();
    const comentarios = [
      comentario(linea('code-reviewer', 'NO APTO')),
      comentario(linea('security-reviewer', 'APTO')),
      comentario(linea('code-reviewer', 'APTO')),
    ];
    assert.deepEqual(evaluarVeredictos(comentarios, SHA), { ok: true, faltan: [] });
  });

  it('un veredicto para un sha obsoleto no cuenta', async () => {
    const { evaluarVeredictos } = await cargar();
    assert.deepEqual(evaluarVeredictos(ambosAptos(SHA_OTRO), SHA), {
      ok: false,
      faltan: ['code-reviewer', 'security-reviewer'],
    });
  });

  it('un prefijo de sha de menos de 7 caracteres no cuenta', async () => {
    const { evaluarVeredictos } = await cargar();
    assert.deepEqual(evaluarVeredictos(ambosAptos(SHA.slice(0, 6)), SHA), {
      ok: false,
      faltan: ['code-reviewer', 'security-reviewer'],
    });
  });

  it('APTO en minusculas en el veredicto no cuenta', async () => {
    const { evaluarVeredictos } = await cargar();
    const comentarios = [
      comentario(`[code-reviewer] VEREDICTO: apto ${SHA}`),
      comentario(`[security-reviewer] VEREDICTO: Apto ${SHA}`),
    ];
    assert.deepEqual(evaluarVeredictos(comentarios, SHA), {
      ok: false,
      faltan: ['code-reviewer', 'security-reviewer'],
    });
  });

  it('un sha en mayusculas dentro del veredicto no cuenta', async () => {
    const { evaluarVeredictos } = await cargar();
    assert.deepEqual(evaluarVeredictos(ambosAptos(SHA.toUpperCase()), SHA), {
      ok: false,
      faltan: ['code-reviewer', 'security-reviewer'],
    });
  });

  it('headSha en mayusculas se compara en minusculas', async () => {
    const { evaluarVeredictos } = await cargar();
    assert.deepEqual(evaluarVeredictos(ambosAptos(), SHA.toUpperCase()), {
      ok: true,
      faltan: [],
    });
  });

  it('NO APTO no se confunde con APTO', async () => {
    const { evaluarVeredictos } = await cargar();
    const comentarios = [comentario(linea('code-reviewer', 'NO APTO'))];
    assert.deepEqual(evaluarVeredictos(comentarios, SHA), {
      ok: false,
      faltan: ['code-reviewer', 'security-reviewer'],
    });
  });

  it('una linea APTO sin etiqueta de revisor tras NO APTO no cuenta', async () => {
    const { evaluarVeredictos } = await cargar();
    const comentarios = [
      comentario(linea('code-reviewer', 'NO APTO'), `APTO ${SHA}`),
      comentario(linea('security-reviewer', 'APTO')),
    ];
    assert.deepEqual(evaluarVeredictos(comentarios, SHA), {
      ok: false,
      faltan: ['code-reviewer'],
    });
  });

  it('un comentario con una linea por revisor vale para los dos', async () => {
    const { evaluarVeredictos } = await cargar();
    const comentarios = [comentario(linea('code-reviewer', 'APTO'), linea('security-reviewer', 'APTO'))];
    assert.deepEqual(evaluarVeredictos(comentarios, SHA), { ok: true, faltan: [] });
  });

  it('cuerpo con saltos de linea \\r\\n cumple', async () => {
    const { evaluarVeredictos } = await cargar();
    const comentarios = [
      { body: `[code-reviewer] VEREDICTO: APTO ${SHA}\r\n[security-reviewer] VEREDICTO: APTO ${SHA}\r\n` },
    ];
    assert.deepEqual(evaluarVeredictos(comentarios, SHA), { ok: true, faltan: [] });
  });

  it('una linea con espacios al inicio no es un veredicto', async () => {
    const { evaluarVeredictos } = await cargar();
    const comentarios = [
      comentario(`  ${linea('code-reviewer', 'APTO')}`),
      comentario(linea('security-reviewer', 'APTO')),
    ];
    assert.deepEqual(evaluarVeredictos(comentarios, SHA), {
      ok: false,
      faltan: ['code-reviewer'],
    });
  });

  it('un comentario posterior sin veredicto no invalida el ultimo valido', async () => {
    const { evaluarVeredictos } = await cargar();
    const comentarios = [...ambosAptos(), comentario('revision en curso, sin cambios')];
    assert.deepEqual(evaluarVeredictos(comentarios, SHA), { ok: true, faltan: [] });
  });

  it('un APTO para otro sha posterior no anula el APTO valido anterior', async () => {
    const { evaluarVeredictos } = await cargar();
    const comentarios = [...ambosAptos(), ...ambosAptos(SHA_OTRO)];
    assert.deepEqual(evaluarVeredictos(comentarios, SHA), { ok: true, faltan: [] });
  });
});

describe('evaluar', () => {
  const base = (extra = {}) => ({
    autor: AUTOR_INCIDENCIAS,
    autorIncidencias: AUTOR_INCIDENCIAS,
    ficheros: [{ filename: 'apps/worker/src/a.ts' }],
    comentarios: ambosAptos(),
    headSha: SHA,
    ...extra,
  });

  it('autor ajeno: no aplica aunque toque .github/, y pasa con un INFO', async () => {
    const { evaluar } = await cargar();
    const r = evaluar(base({ autor: 'humano', ficheros: [{ filename: '.github/workflows/ci.yml' }], comentarios: [] }));
    assert.equal(r.aplica, false);
    assert.equal(r.ok, true);
    assert.equal(r.motivos.length, 1);
    assert.ok(r.motivos[0].startsWith('[INFO]'));
  });

  it('autorIncidencias undefined no aplica y deja pasar .github/', async () => {
    const { evaluar } = await cargar();
    const r = evaluar(base({ autorIncidencias: undefined, ficheros: [{ filename: '.github/x' }], comentarios: [] }));
    assert.equal(r.aplica, false);
    assert.equal(r.ok, true);
    assert.ok(r.motivos[0].startsWith('[INFO]'));
  });

  it('autorIncidencias vacio no aplica y deja pasar .github/', async () => {
    const { evaluar } = await cargar();
    const r = evaluar(base({ autorIncidencias: '   ', ficheros: [{ filename: '.github/x' }], comentarios: [] }));
    assert.equal(r.aplica, false);
    assert.equal(r.ok, true);
  });

  it('compara el autor sin distinguir mayusculas ni espacios', async () => {
    const { evaluar } = await cargar();
    const r = evaluar(base({ autor: 'Bot-Incidencias', autorIncidencias: '  bot-incidencias ' }));
    assert.equal(r.aplica, true);
    assert.equal(r.ok, true);
    assert.equal(r.motivos.filter((m) => m.startsWith('[ERROR]')).length, 0);
  });

  it('autor de incidencias con rutas permitidas y dos APTO pasa', async () => {
    const { evaluar } = await cargar();
    const r = evaluar(base());
    assert.equal(r.aplica, true);
    assert.equal(r.ok, true);
  });

  it('autor de incidencias con ruta prohibida falla y nombra la ruta', async () => {
    const { evaluar } = await cargar();
    const r = evaluar(base({ ficheros: [{ filename: 'package.json' }] }));
    assert.equal(r.aplica, true);
    assert.equal(r.ok, false);
    const errores = r.motivos.filter((m) => m.startsWith('[ERROR]'));
    assert.equal(errores.length, 1);
    assert.ok(errores[0].includes('package.json'));
  });

  it('una linea [ERROR] por cada ruta prohibida', async () => {
    const { evaluar } = await cargar();
    const r = evaluar(base({
      ficheros: [{ filename: 'package.json' }, { filename: '.github/workflows/ci.yml' }],
    }));
    const errores = r.motivos.filter((m) => m.startsWith('[ERROR]'));
    assert.equal(r.ok, false);
    assert.equal(errores.length, 2);
    assert.ok(errores.some((m) => m.includes('package.json')));
    assert.ok(errores.some((m) => m.includes('.github/workflows/ci.yml')));
  });

  it('un renombrado desde ruta prohibida falla y nombra la ruta previa', async () => {
    const { evaluar } = await cargar();
    const r = evaluar(base({
      ficheros: [{ filename: 'apps/worker/src/a.ts', previous_filename: '.github/x.yml' }],
    }));
    assert.equal(r.ok, false);
    assert.ok(r.motivos.some((m) => m.startsWith('[ERROR]') && m.includes('.github/x.yml')));
  });

  it('falta el veredicto de security-reviewer: un ERROR que lo nombra', async () => {
    const { evaluar } = await cargar();
    const r = evaluar(base({ comentarios: [comentario(linea('code-reviewer', 'APTO'))] }));
    assert.equal(r.ok, false);
    const errores = r.motivos.filter((m) => m.startsWith('[ERROR]'));
    assert.equal(errores.length, 1);
    assert.ok(errores[0].includes('security-reviewer'));
  });

  it('faltan ambos veredictos: un ERROR por revisor', async () => {
    const { evaluar } = await cargar();
    const r = evaluar(base({ comentarios: [] }));
    assert.equal(r.ok, false);
    const errores = r.motivos.filter((m) => m.startsWith('[ERROR]'));
    assert.equal(errores.length, 2);
    assert.ok(errores.some((m) => m.includes('code-reviewer')));
    assert.ok(errores.some((m) => m.includes('security-reviewer')));
  });
});

describe('ejecutar', () => {
  const respuesta = (status, cuerpo) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => cuerpo,
  });

  // Pagina k (1-based) de tamano 100 a partir de la query "page".
  const paginar = (lista, u) => {
    const k = Number(u.searchParams.get('page') ?? '1');
    return respuesta(200, lista.slice((k - 1) * 100, k * 100));
  };

  // Ruta relativa a /repos/... para no depender del host de la API.
  const relativa = (u) => u.pathname.slice(u.pathname.indexOf('/repos/'));

  const responderPR = ({
    autor = AUTOR_INCIDENCIAS,
    sha = SHA,
    ficheros = [],
    changedFiles,
    comentarios = [],
  } = {}) => (u) => {
    const ruta = relativa(u);
    if (ruta === `${BASE}/pulls/42`) {
      return respuesta(200, {
        user: { login: autor },
        head: { sha },
        changed_files: changedFiles ?? ficheros.length,
      });
    }
    if (ruta === `${BASE}/pulls/42/files`) return paginar(ficheros, u);
    if (ruta === `${BASE}/issues/42/comments`) return paginar(comentarios, u);
    return respuesta(404, { message: 'no encontrado' });
  };

  const conFallo = (rutaFallo, status, responder) => (u, opciones) =>
    relativa(u) === `${BASE}${rutaFallo}`
      ? respuesta(status, { detalle: CUERPO_HTTP })
      : responder(u, opciones);

  const fetchFalso = (responder) => {
    const llamadas = [];
    const fn = async (url, opciones) => {
      const u = new URL(String(url));
      llamadas.push({ url: String(url), u, opciones });
      return responder(u, opciones);
    };
    return { fn, llamadas };
  };

  const entorno = (extra = {}) => ({
    GITHUB_TOKEN: TOKEN,
    GITHUB_REPOSITORY: REPO,
    PR_NUMBER: '42',
    INCIDENCIAS_AUTOR: AUTOR_INCIDENCIAS,
    ...extra,
  });

  const cabecera = (h, nombre) =>
    Object.entries(h ?? {}).find(([k]) => k.toLowerCase() === nombre.toLowerCase())?.[1];

  const hayError = (lineas) => lineas.some((l) => l.startsWith('[ERROR]'));
  const sinToken = (lineas) => lineas.every((l) => !l.includes(TOKEN));

  it('autor ajeno que toca .github/ pasa', async () => {
    const { ejecutar } = await cargar();
    const { fn } = fetchFalso(responderPR({
      autor: 'humano',
      ficheros: [{ filename: '.github/workflows/ci.yml' }],
    }));
    const r = await ejecutar({ env: entorno(), fetchFn: fn });
    assert.equal(r.codigo, 0);
    assert.equal(hayError(r.lineas), false);
  });

  it('autor de incidencias con solo apps/worker/src/a.ts y dos APTO pasa', async () => {
    const { ejecutar } = await cargar();
    const { fn } = fetchFalso(responderPR({
      ficheros: [{ filename: 'apps/worker/src/a.ts' }],
      comentarios: ambosAptos(),
    }));
    const r = await ejecutar({ env: entorno(), fetchFn: fn });
    assert.equal(r.codigo, 0);
    assert.ok(r.lineas.some((l) => l.startsWith('OK')));
    assert.ok(sinToken(r.lineas));
  });

  it('autor de incidencias con package.json falla y la linea lo nombra', async () => {
    const { ejecutar } = await cargar();
    const { fn } = fetchFalso(responderPR({
      ficheros: [{ filename: 'apps/worker/src/a.ts' }, { filename: 'package.json' }],
      comentarios: ambosAptos(),
    }));
    const r = await ejecutar({ env: entorno(), fetchFn: fn });
    assert.equal(r.codigo, 1);
    const errores = r.lineas.filter((l) => l.startsWith('[ERROR]'));
    assert.equal(errores.length, 1);
    assert.ok(errores[0].includes('package.json'));
  });

  it('falta el veredicto de security-reviewer falla', async () => {
    const { ejecutar } = await cargar();
    const { fn } = fetchFalso(responderPR({
      ficheros: [{ filename: 'apps/worker/src/a.ts' }],
      comentarios: [comentario(linea('code-reviewer', 'APTO'))],
    }));
    const r = await ejecutar({ env: entorno(), fetchFn: fn });
    assert.equal(r.codigo, 1);
    assert.ok(r.lineas.some((l) => l.startsWith('[ERROR]') && l.includes('security-reviewer')));
  });

  it('veredicto para un sha obsoleto falla', async () => {
    const { ejecutar } = await cargar();
    const { fn } = fetchFalso(responderPR({
      ficheros: [{ filename: 'apps/worker/src/a.ts' }],
      comentarios: ambosAptos(SHA_OTRO),
    }));
    const r = await ejecutar({ env: entorno(), fetchFn: fn });
    assert.equal(r.codigo, 1);
    assert.equal(hayError(r.lineas), true);
  });

  it('PR sin ficheros con dos APTO pasa (respuesta vacia)', async () => {
    const { ejecutar } = await cargar();
    const { fn } = fetchFalso(responderPR({ ficheros: [], comentarios: ambosAptos() }));
    const r = await ejecutar({ env: entorno(), fetchFn: fn });
    assert.equal(r.codigo, 0);
  });

  it('paginacion de ficheros: 100 en la pagina 1 y un package.json en la pagina 2 falla', async () => {
    const { ejecutar } = await cargar();
    const ficheros = [
      ...Array.from({ length: 100 }, (_, i) => ({ filename: `apps/worker/src/f${i}.ts` })),
      { filename: 'package.json' },
    ];
    const { fn, llamadas } = fetchFalso(responderPR({ ficheros, comentarios: ambosAptos() }));
    const r = await ejecutar({ env: entorno(), fetchFn: fn });
    assert.equal(r.codigo, 1);
    assert.ok(r.lineas.some((l) => l.startsWith('[ERROR]') && l.includes('package.json')));
    const pedidas = llamadas.filter((c) => c.u.pathname.endsWith('/pulls/42/files'));
    assert.ok(pedidas.some((c) => c.u.searchParams.get('page') === '2'));
    assert.ok(pedidas.every((c) => c.u.searchParams.get('per_page') === '100'));
  });

  it('paginacion de ficheros: 101 permitidos en dos paginas pasa', async () => {
    const { ejecutar } = await cargar();
    const ficheros = Array.from({ length: 101 }, (_, i) => ({ filename: `apps/worker/src/f${i}.ts` }));
    const { fn, llamadas } = fetchFalso(responderPR({ ficheros, comentarios: ambosAptos() }));
    const r = await ejecutar({ env: entorno(), fetchFn: fn });
    assert.equal(r.codigo, 0);
    assert.ok(llamadas.some((c) => c.u.pathname.endsWith('/pulls/42/files') && c.u.searchParams.get('page') === '2'));
  });

  it('paginacion exacta de 100 ficheros pide una pagina mas', async () => {
    const { ejecutar } = await cargar();
    const ficheros = Array.from({ length: 100 }, (_, i) => ({ filename: `apps/worker/src/f${i}.ts` }));
    const { fn, llamadas } = fetchFalso(responderPR({ ficheros, comentarios: ambosAptos() }));
    const r = await ejecutar({ env: entorno(), fetchFn: fn });
    assert.equal(r.codigo, 0);
    assert.ok(llamadas.some((c) => c.u.pathname.endsWith('/pulls/42/files') && c.u.searchParams.get('page') === '2'));
  });

  it('paginacion de comentarios: el veredicto esta en la pagina 2', async () => {
    const { ejecutar } = await cargar();
    const comentarios = [
      ...Array.from({ length: 100 }, () => comentario('revision en curso')),
      ...ambosAptos(),
    ];
    const { fn, llamadas } = fetchFalso(responderPR({
      ficheros: [{ filename: 'apps/worker/src/a.ts' }],
      comentarios,
    }));
    const r = await ejecutar({ env: entorno(), fetchFn: fn });
    assert.equal(r.codigo, 0);
    assert.ok(llamadas.some((c) => c.u.pathname.endsWith('/issues/42/comments') && c.u.searchParams.get('page') === '2'));
  });

  it('changed_files distinto del listado falla', async () => {
    const { ejecutar } = await cargar();
    const { fn } = fetchFalso(responderPR({
      ficheros: [{ filename: 'apps/worker/src/a.ts' }],
      changedFiles: 5,
      comentarios: ambosAptos(),
    }));
    const r = await ejecutar({ env: entorno(), fetchFn: fn });
    assert.equal(r.codigo, 1);
    assert.equal(hayError(r.lineas), true);
  });

  it('autor comparado sin distinguir mayusculas: package.json falla', async () => {
    const { ejecutar } = await cargar();
    const { fn } = fetchFalso(responderPR({
      autor: 'Bot-Incidencias',
      ficheros: [{ filename: 'package.json' }],
      comentarios: ambosAptos(),
    }));
    const r = await ejecutar({ env: entorno({ INCIDENCIAS_AUTOR: 'BOT-INCIDENCIAS' }), fetchFn: fn });
    assert.equal(r.codigo, 1);
  });

  it('usa https://api.github.com por defecto', async () => {
    const { ejecutar } = await cargar();
    const { fn, llamadas } = fetchFalso(responderPR({ ficheros: [], comentarios: ambosAptos() }));
    await ejecutar({ env: entorno(), fetchFn: fn });
    assert.ok(llamadas.length > 0);
    assert.ok(llamadas[0].url.startsWith(`https://api.github.com${BASE}/pulls/42`));
  });

  it('respeta GITHUB_API_URL cuando se indica', async () => {
    const { ejecutar } = await cargar();
    const { fn, llamadas } = fetchFalso(responderPR({ ficheros: [], comentarios: ambosAptos() }));
    await ejecutar({ env: entorno({ GITHUB_API_URL: 'https://ghe.invalid/api/v3' }), fetchFn: fn });
    assert.ok(llamadas[0].url.startsWith(`https://ghe.invalid/api/v3${BASE}/pulls/42`));
  });

  it('envia Authorization, Accept, User-Agent y X-GitHub-Api-Version en cada llamada', async () => {
    const { ejecutar } = await cargar();
    const { fn, llamadas } = fetchFalso(responderPR({
      ficheros: [{ filename: 'apps/worker/src/a.ts' }],
      comentarios: ambosAptos(),
    }));
    await ejecutar({ env: entorno(), fetchFn: fn });
    assert.ok(llamadas.length >= 3);
    for (const c of llamadas) {
      assert.equal(cabecera(c.opciones?.headers, 'Authorization'), `Bearer ${TOKEN}`);
      assert.equal(cabecera(c.opciones?.headers, 'Accept'), 'application/vnd.github+json');
      assert.ok(cabecera(c.opciones?.headers, 'User-Agent'));
      assert.ok(cabecera(c.opciones?.headers, 'X-GitHub-Api-Version'));
    }
  });

  it('el token no aparece en ninguna linea de salida (exito)', async () => {
    const { ejecutar } = await cargar();
    const { fn } = fetchFalso(responderPR({
      ficheros: [{ filename: 'apps/worker/src/a.ts' }],
      comentarios: ambosAptos(),
    }));
    const r = await ejecutar({ env: entorno(), fetchFn: fn });
    assert.ok(sinToken(r.lineas));
  });

  it('autor de incidencias vacio: codigo 0, una linea INFO y sin pedir ficheros ni comentarios', async () => {
    const { ejecutar } = await cargar();
    for (const valor of ['', '   ']) {
      const { fn, llamadas } = fetchFalso(responderPR({ ficheros: [{ filename: '.github/x' }] }));
      const r = await ejecutar({ env: entorno({ INCIDENCIAS_AUTOR: valor }), fetchFn: fn });
      assert.equal(r.codigo, 0);
      assert.equal(r.lineas.length, 1);
      assert.ok(r.lineas[0].startsWith('[INFO]'));
      assert.equal(llamadas.some((c) => /\/(files|comments)/.test(c.u.pathname)), false);
    }
  });

  it('INCIDENCIAS_AUTOR ausente: codigo 0 y linea INFO', async () => {
    const { ejecutar } = await cargar();
    const { fn } = fetchFalso(responderPR({ ficheros: [{ filename: '.github/x' }] }));
    const env = entorno();
    delete env.INCIDENCIAS_AUTOR;
    const r = await ejecutar({ env, fetchFn: fn });
    assert.equal(r.codigo, 0);
    assert.ok(r.lineas[0].startsWith('[INFO]'));
  });

  const faltantes = [
    ['GITHUB_TOKEN ausente', { GITHUB_TOKEN: undefined }],
    ['GITHUB_TOKEN vacio', { GITHUB_TOKEN: '' }],
    ['GITHUB_REPOSITORY ausente', { GITHUB_REPOSITORY: undefined }],
    ['PR_NUMBER ausente', { PR_NUMBER: undefined }],
    ['PR_NUMBER no entero', { PR_NUMBER: 'abc' }],
    ['PR_NUMBER cero', { PR_NUMBER: '0' }],
    ['PR_NUMBER negativo', { PR_NUMBER: '-3' }],
    ['PR_NUMBER decimal', { PR_NUMBER: '1.5' }],
  ];
  for (const [nombre, extra] of faltantes) {
    it(`falla cerrado si falta o es invalido: ${nombre}`, async () => {
      const { ejecutar } = await cargar();
      const { fn } = fetchFalso(responderPR({
        ficheros: [{ filename: 'apps/worker/src/a.ts' }],
        comentarios: ambosAptos(),
      }));
      const r = await ejecutar({ env: entorno(extra), fetchFn: fn });
      assert.equal(r.codigo, 1);
      assert.equal(hayError(r.lineas), true);
      assert.ok(sinToken(r.lineas));
    });
  }

  for (const ruta of ['/pulls/42', '/pulls/42/files', '/issues/42/comments']) {
    for (const status of [401, 404, 500, 503]) {
      it(`respuesta ${status} en ${ruta} falla sin volcar el cuerpo`, async () => {
        const { ejecutar } = await cargar();
        const responder = conFallo(ruta, status, responderPR({
          ficheros: [{ filename: 'apps/worker/src/a.ts' }],
          comentarios: ambosAptos(),
        }));
        const { fn } = fetchFalso(responder);
        const r = await ejecutar({ env: entorno(), fetchFn: fn });
        assert.equal(r.codigo, 1);
        assert.equal(hayError(r.lineas), true);
        assert.ok(r.lineas.every((l) => !l.includes(CUERPO_HTTP)));
        assert.ok(sinToken(r.lineas));
      });
    }
  }

  it('fetchFn que lanza un error de red falla cerrado', async () => {
    const { ejecutar } = await cargar();
    const fn = async () => {
      throw new Error('fallo de red');
    };
    const r = await ejecutar({ env: entorno(), fetchFn: fn });
    assert.equal(r.codigo, 1);
    assert.equal(hayError(r.lineas), true);
    assert.ok(sinToken(r.lineas));
  });

  it('tiempo de espera agotado falla cerrado', async () => {
    const { ejecutar } = await cargar();
    const fn = async () => {
      const e = new Error('The operation was aborted due to timeout');
      e.name = 'TimeoutError';
      throw e;
    };
    const r = await ejecutar({ env: entorno(), fetchFn: fn });
    assert.equal(r.codigo, 1);
    assert.equal(hayError(r.lineas), true);
    assert.ok(sinToken(r.lineas));
  });
});
