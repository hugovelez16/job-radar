// Fallo 4: formato de Orca ({ ok, result }) en crearLanzar, con ejecutar falso.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crearLanzar } from '../../scripts/incidencias/io.mjs';
import { incidencia } from './incidencias-fakes.mjs';

const RUTA_LANZADOR = '/srv/checkout/scripts/incidencias/lanzar-arreglo.mjs';
const REPO = '/srv/incidencias-test/repo';

// ejecutar falso: `respuestas` responde por el subcomando (worktree create, worktree list, terminal list/send).
function orcaFalso(respuestas) {
  const llamadas = [];
  const ejecutar = async (bin, args) => {
    llamadas.push({ bin, args });
    const clave = `${args[0]} ${args[1]}`;
    const respuesta = respuestas[clave];
    if (typeof respuesta === 'function') return JSON.stringify(respuesta(args));
    return JSON.stringify(respuesta ?? { ok: true, result: {} });
  };
  return { ejecutar, llamadas };
}

function lanzarCon(ejecutar) {
  return crearLanzar({ repoDir: REPO, rutaLanzador: RUTA_LANZADOR, ejecutar });
}

test('fallo 4: create devuelve result.worktree.path y se usa esa ruta para la terminal', async () => {
  const orca = orcaFalso({
    'worktree create': { ok: true, result: { worktree: { path: '/wt/a' } } },
    'terminal list': { ok: true, result: { terminals: [{ handle: 'term-1' }] } },
    'terminal send': { ok: true, result: {} },
  });

  const resultado = await lanzarCon(orca.ejecutar)(42, incidencia({ id: 1 }));

  assert.deepEqual(resultado, { worktree: '/wt/a', rama: 'fix/42-incidencia-1' });
  const lista = orca.llamadas.find((l) => l.args[1] === 'list');
  assert.ok(lista.args.includes('path:/wt/a'));
  const envio = orca.llamadas.find((l) => l.args[1] === 'send');
  const pos = envio.args.indexOf('--terminal');
  assert.equal(envio.args[pos + 1], 'term-1');
  const texto = envio.args[envio.args.indexOf('--text') + 1];
  assert.ok(texto.includes(RUTA_LANZADOR), 'el comando lleva la ruta del lanzador');
  assert.equal(texto, `exec node '${RUTA_LANZADOR}' 42 'fix/42-incidencia-1'`, 'comando: numero y rama, sin rutas del worktree');
});

test('fallo 4: si create no devuelve la ruta, se localiza por nombre en worktree list', async () => {
  const orca = orcaFalso({
    'worktree create': { ok: true, result: {} },
    'worktree list': {
      ok: true,
      result: { worktrees: [{ name: 'otro', path: '/wt/otro' }, { name: '42-incidencia-1', path: '/wt/b' }] },
    },
    'terminal list': { ok: true, result: { terminals: [{ handle: 'term-2' }] } },
    'terminal send': { ok: true, result: {} },
  });

  const resultado = await lanzarCon(orca.ejecutar)(42, incidencia({ id: 1 }));

  assert.equal(resultado.worktree, '/wt/b');
  const lista = orca.llamadas.find((l) => l.args[1] === 'list' && l.args[0] === 'worktree');
  assert.ok(lista.args.includes('path:/srv/incidencias-test/repo'));
});

test('fallo 4: si ok no es true se lanza error y no se envia nada a la terminal', async () => {
  const orca = orcaFalso({
    'worktree create': { ok: false, error: { code: 'x' } },
  });

  await assert.rejects(lanzarCon(orca.ejecutar)(42, incidencia({ id: 1 })), { name: 'ErrorLanzamiento' });
  assert.equal(orca.llamadas.filter((l) => l.args[1] === 'create').length, 3, 'prueba los tres sufijos');
  assert.equal(orca.llamadas.some((l) => l.args[0] === 'terminal'), false);
});

test('fallo 4: una terminal list con ok false lanza error', async () => {
  const orca = orcaFalso({
    'worktree create': { ok: true, result: { worktree: { path: '/wt/c' } } },
    'terminal list': { ok: false },
  });

  await assert.rejects(lanzarCon(orca.ejecutar)(42, incidencia({ id: 1 })), { name: 'ErrorLanzamiento' });
});
