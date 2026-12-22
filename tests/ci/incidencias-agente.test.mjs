// Criterios 4, 5, 6 y 7 del agente: escalada por intentos, clasificacion datos,
// topes de llamadas y modo de simulacion.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ejecutar } from '../../scripts/incidencias/agente.mjs';
import {
  HOY,
  MES,
  cuentaLlamadas,
  depsFalsas,
  diagnosticoCodigo,
  escrituras,
  estadoVacio,
  estadosEnviados,
  incidencia,
  configBase,
} from './incidencias-fakes.mjs';

// Criterio 4: huella con intentos agotados -> escalada, sin issue y sin modelo.
const CASOS_INTENTOS = [
  {
    nombre: 'contador local por huella',
    datos: (datos) => {
      datos.intentos['h:h-1'] = 2;
    },
    pendientes: () => [incidencia({ id: 1 })],
  },
  {
    nombre: 'contador local por componente y codigo',
    datos: (datos) => {
      datos.intentos['c:worker.conector|ERR_X'] = 2;
    },
    pendientes: () => [incidencia({ id: 1 })],
  },
  {
    nombre: 'intentos del propio paquete de la API',
    datos: () => {},
    pendientes: () => [incidencia({ id: 1, intentos: 2 })],
  },
  {
    nombre: 'suma de intentos de la lista con mismo componente y codigo',
    datos: () => {},
    pendientes: () => [
      incidencia({ id: 1, intentos: 1 }),
      incidencia({ id: 2, intentos: 1 }),
    ],
  },
];

for (const caso of CASOS_INTENTOS) {
  test(`intentos agotados (${caso.nombre}): escalada sin issue ni modelo`, async () => {
    const datos = estadoVacio();
    caso.datos(datos);
    const { deps, llamadas } = depsFalsas({
      datos,
      pendientes: { activo: true, incidencias: caso.pendientes() },
    });

    await ejecutar(deps, { dryRun: false });

    assert.equal(cuentaLlamadas(llamadas, 'diagnosticar'), 0, 'no debe llamarse al modelo');
    assert.equal(cuentaLlamadas(llamadas, 'github.crearIssue'), 0, 'no debe crearse issue');
    assert.ok(estadosEnviados(llamadas).includes('escalada'), 'debe quedar escalada');
  });
}

// Criterio 5: clasificacion datos nunca llega a ponerTodo ni a lanzar.
test('una incidencia de clasificacion datos no pasa a ponerTodo ni a lanzar aunque sea arreglable', async () => {
  const datos = estadoVacio();
  datos.incidencias['1'] = { arreglable: true, lanzadaEn: null, fusionadoEn: null, worktree: null };
  const { deps, llamadas } = depsFalsas({
    datos,
    pendientes: {
      activo: true,
      incidencias: [incidencia({ id: 1, estado: 'issue_creada', clasificacion: 'datos', issueNumero: 50 })],
    },
  });

  await ejecutar(deps, { dryRun: false });

  assert.equal(cuentaLlamadas(llamadas, 'github.ponerTodo'), 0);
  assert.equal(cuentaLlamadas(llamadas, 'lanzar'), 0);
  assert.equal(datos.arreglos[HOY] ?? 0, 0, 'no debe contarse ningun arreglo');
});

test('control: una incidencia de clasificacion codigo arreglable si se lanza', async () => {
  const datos = estadoVacio();
  datos.incidencias['1'] = { arreglable: true, lanzadaEn: null, fusionadoEn: null, worktree: null };
  const { deps, llamadas } = depsFalsas({
    datos,
    pendientes: {
      activo: true,
      incidencias: [incidencia({ id: 1, estado: 'issue_creada', clasificacion: 'codigo', issueNumero: 50 })],
    },
  });

  await ejecutar(deps, { dryRun: false });

  assert.equal(cuentaLlamadas(llamadas, 'lanzar'), 1);
});

test('una incidencia datos recien diagnosticada se crea en Backlog y queda sin arreglable', async () => {
  const { deps, llamadas, datos } = depsFalsas({
    pendientes: { activo: true, incidencias: [incidencia({ id: 1, clasificacion: 'datos' })] },
    diagnosticar: async () => ({
      ok: true,
      diagnostico: diagnosticoCodigo({ clasificacion: 'datos', arreglable_por_agente: true }),
      costeUsd: 0.5,
    }),
  });

  await ejecutar(deps, { dryRun: false });

  assert.equal(cuentaLlamadas(llamadas, 'github.ponerTodo'), 0);
  assert.equal(cuentaLlamadas(llamadas, 'lanzar'), 0);
  assert.notEqual(datos.incidencias['1']?.arreglable, true);
});

// Criterio 6: topes de llamadas al modelo, contador previo a la llamada, puntuacion bloqueada.
test('tope diario de llamadas agotado: no se llama al modelo', async () => {
  const datos = estadoVacio();
  datos.llamadas[HOY] = 1;
  const { deps, llamadas } = depsFalsas({
    config: configBase({ maxLlamadasDia: 1 }),
    datos,
    pendientes: { activo: true, incidencias: [incidencia({ id: 1 })] },
  });

  await ejecutar(deps, { dryRun: false });

  assert.equal(cuentaLlamadas(llamadas, 'diagnosticar'), 0);
  assert.equal(estadosEnviados(llamadas).includes('explicado'), false);
});

test('tope de coste mensual agotado: no se llama al modelo', async () => {
  const datos = estadoVacio();
  datos.coste[MES] = 30;
  const { deps, llamadas } = depsFalsas({
    datos,
    pendientes: { activo: true, incidencias: [incidencia({ id: 1 })] },
  });

  await ejecutar(deps, { dryRun: false });

  assert.equal(cuentaLlamadas(llamadas, 'diagnosticar'), 0);
});

test('el contador de llamadas sube y se guarda antes de llamar, aunque la llamada falle', async () => {
  const datos = estadoVacio();
  let contadorEnLlamada = null;
  const deps = depsFalsas({
    datos,
    pendientes: { activo: true, incidencias: [incidencia({ id: 1 })] },
    diagnosticar: async () => {
      contadorEnLlamada = datos.llamadas[HOY] ?? 0;
      throw new TypeError('detalle-interno-que-no-debe-loguearse');
    },
  });

  await ejecutar(deps.deps, { dryRun: false });

  assert.equal(contadorEnLlamada, 1, 'el contador debe valer 1 cuando se llama al modelo');
  assert.equal(datos.llamadas[HOY], 1, 'el intento cuenta aunque falle');
  const idxGuardado = deps.llamadas.findIndex(([n, v]) => n === 'estado.guardar' && v.llamadasHoy === 1);
  const idxModelo = deps.llamadas.findIndex(([n]) => n === 'diagnosticar');
  assert.ok(idxGuardado >= 0 && idxGuardado < idxModelo, 'el estado debe guardarse antes de llamar');
  const lineas = deps.lineas.join('\n');
  assert.ok(lineas.includes('[ERROR]'), 'el error se registra');
  assert.ok(lineas.includes('TypeError'), 'se registra el nombre del error');
  assert.equal(lineas.includes('detalle-interno-que-no-debe-loguearse'), false, 'no se registra el mensaje');
});

test('un error en una incidencia no impide procesar las demas', async () => {
  let llamadasModelo = 0;
  const { deps, llamadas } = depsFalsas({
    pendientes: {
      activo: true,
      incidencias: [incidencia({ id: 1 }), incidencia({ id: 2 })],
    },
    diagnosticar: async (inc) => {
      llamadasModelo += 1;
      if (inc.id === 1) throw new Error('fallo en la primera');
      return { ok: false, motivo: 'sin salida' };
    },
  });

  await ejecutar(deps, { dryRun: false });

  assert.equal(llamadasModelo, 2);
  assert.equal(cuentaLlamadas(llamadas, 'diagnosticar'), 2);
});

test('puntuacion bloqueada por tope_diario de hoy: no se llama al modelo para incidencias nuevas', async () => {
  const { deps, llamadas } = depsFalsas({
    pendientes: {
      activo: true,
      incidencias: [
        incidencia({ id: 1, tipo: 'tope_diario', ultimaVez: '2026-12-22T09:00:00.000Z' }),
        incidencia({ id: 2, tipo: 'excepcion' }),
      ],
    },
  });

  await ejecutar(deps, { dryRun: false });

  assert.equal(cuentaLlamadas(llamadas, 'diagnosticar'), 0);
});

test('puntuacion bloqueada por claude_fallos de las ultimas 24 h: no se llama al modelo', async () => {
  const { deps, llamadas } = depsFalsas({
    pendientes: {
      activo: true,
      incidencias: [
        incidencia({
          id: 1,
          tipo: 'claude_fallos',
          paquete: { ...incidencia().paquete, mensaje: 'timeout del servicio' },
          ultimaVez: '2026-12-22T02:00:00.000Z',
        }),
        incidencia({ id: 2, tipo: 'excepcion' }),
      ],
    },
  });

  await ejecutar(deps, { dryRun: false });

  assert.equal(cuentaLlamadas(llamadas, 'diagnosticar'), 0);
});

test('control: claude_fallos de hace mas de 24 h no bloquea al modelo', async () => {
  const { deps, llamadas } = depsFalsas({
    pendientes: {
      activo: true,
      incidencias: [
        incidencia({
          id: 1,
          tipo: 'claude_fallos',
          paquete: { ...incidencia().paquete, mensaje: 'timeout del servicio' },
          ultimaVez: '2026-12-20T02:00:00.000Z',
        }),
        incidencia({ id: 2, tipo: 'excepcion' }),
      ],
    },
  });

  await ejecutar(deps, { dryRun: false });

  assert.ok(cuentaLlamadas(llamadas, 'diagnosticar') >= 1);
});

// Criterio 7: dryRun no escribe en la API ni en GitHub ni lanza nada.
test('dryRun diagnostica pero no hace POST ni escribe en GitHub ni lanza', async () => {
  const datos = estadoVacio();
  datos.incidencias['2'] = { arreglable: true, lanzadaEn: null, fusionadoEn: null, worktree: null };
  const { deps, llamadas, lineas } = depsFalsas({
    datos,
    pendientes: {
      activo: true,
      incidencias: [
        incidencia({ id: 1, clasificacion: 'codigo' }),
        incidencia({ id: 2, estado: 'issue_creada', clasificacion: 'codigo', issueNumero: 50 }),
        incidencia({ id: 3, estado: 'en_pr', clasificacion: 'codigo', prNumero: 60, issueNumero: 51 }),
      ],
    },
    diagnosticar: async () => ({ ok: true, diagnostico: diagnosticoCodigo(), costeUsd: 0.3 }),
    pr: (numero) => ({ numero, estado: 'MERGED', shaMerge: 'a'.repeat(40), fusionadoEn: '2026-12-21T10:00:00.000Z' }),
  });

  await ejecutar(deps, { dryRun: true });

  assert.ok(cuentaLlamadas(llamadas, 'diagnosticar') >= 1, 'dryRun debe diagnosticar');
  assert.deepEqual(escrituras(llamadas), [], 'ninguna escritura en API, GitHub ni lanzamiento');
  assert.ok(
    lineas.some((linea) => linea.includes('Validar campo X en el conector')),
    'el log muestra el titulo de la issue que se crearia',
  );
});

test('dryRun funciona aunque la configuracion no este activa', async () => {
  const { deps, llamadas } = depsFalsas({
    config: configBase({ activo: false }),
    pendientes: { activo: false, incidencias: [incidencia({ id: 1 })] },
    diagnosticar: async () => ({ ok: true, diagnostico: diagnosticoCodigo(), costeUsd: 0.2 }),
  });

  await ejecutar(deps, { dryRun: true });

  assert.ok(cuentaLlamadas(llamadas, 'diagnosticar') >= 1);
  assert.deepEqual(escrituras(llamadas), []);
});
