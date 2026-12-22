// Fallos D1 a D4 del agente: explicado sin issue, segunda consulta para el lanzamiento,
// diagnostico fallido no reintentado el mismo dia y tope de arreglos diarios.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ejecutar } from '../../scripts/incidencias/agente.mjs';
import {
  AHORA,
  HOY,
  configBase,
  cuentaLlamadas,
  depsFalsas,
  diagnosticoCodigo,
  estadoVacio,
  estadosEnviados,
  incidencia,
} from './incidencias-fakes.mjs';

const UN_DIA_MS = 24 * 60 * 60 * 1000;

// D1: explicado sin issue creada. Caso real: crearIssue falla tras el informe.
test('D1: explicado sin issue, con crearIssue fallando, termina en escalada en la pasada siguiente', async () => {
  const datos = estadoVacio();
  const primera = depsFalsas({
    datos,
    pendientes: { activo: true, incidencias: [incidencia({ id: 1, clasificacion: 'codigo' })] },
    diagnosticar: async () => ({ ok: true, diagnostico: diagnosticoCodigo(), costeUsd: 0.1 }),
  });
  primera.deps.github.crearIssue = async () => {
    throw new Error('gh caido');
  };
  await ejecutar(primera.deps, { dryRun: false });
  assert.ok(estadosEnviados(primera.llamadas).includes('explicado'));
  assert.equal(datos.incidencias['1']?.issueNumero ?? null, null);

  const segunda = depsFalsas({
    datos,
    pendientes: { activo: true, incidencias: [incidencia({ id: 1, estado: 'explicado' })] },
  });
  await ejecutar(segunda.deps, { dryRun: false });

  assert.ok(estadosEnviados(segunda.llamadas).includes('escalada'), 'explicado sin issue debe escalar');
  assert.equal(cuentaLlamadas(segunda.llamadas, 'github.crearIssue'), 0);
});

test('D1 (control): explicado de causa conocida sin issue se queda como esta', async () => {
  const { deps, llamadas } = depsFalsas({
    pendientes: { activo: true, incidencias: [incidencia({ id: 1, estado: 'explicado', tipo: 'tope_diario' })] },
  });

  await ejecutar(deps, { dryRun: false });

  assert.equal(estadosEnviados(llamadas).includes('escalada'), false);
  assert.equal(estadosEnviados(llamadas).includes('issue_creada'), false);
});

// D2: el lanzamiento decide con la lista de la segunda consulta, no con la del seguimiento.
test('D2: el lanzamiento usa la lista del segundo pendientes', async () => {
  const datos = estadoVacio();
  datos.incidencias['1'] = { arreglable: true, issueNumero: 50, lanzadaEn: null, fusionadoEn: null, prDescartado: null, worktree: null };
  const { deps, llamadas } = depsFalsas({ datos });
  const primera = { activo: true, incidencias: [incidencia({ id: 1, estado: 'issue_creada', issueNumero: 50, intentos: 0 })] };
  // La segunda consulta ya refleja dos intentos: el arreglo debe escalar, no lanzarse con la lista vieja.
  const segunda = { activo: true, incidencias: [incidencia({ id: 1, estado: 'issue_creada', issueNumero: 50, intentos: 2 })] };
  let n = 0;
  deps.api.pendientes = async () => {
    n += 1;
    return structuredClone(n === 1 ? primera : segunda);
  };

  await ejecutar(deps, { dryRun: false });

  assert.equal(n, 2, 'debe haber una segunda consulta');
  assert.equal(cuentaLlamadas(llamadas, 'lanzar'), 0);
  assert.ok(estadosEnviados(llamadas).includes('escalada'), 'la decision usa la lista fresca');
});

// D3: un diagnostico fallido no se reintenta hasta el dia siguiente.
test('D3: un diagnostico fallido no se reintenta el mismo dia y si al dia siguiente', async () => {
  const datos = estadoVacio();
  let llamadas = 0;
  const diagnosticar = async () => {
    llamadas += 1;
    return { ok: false, motivo: 'salida fuera de esquema' };
  };

  const d1 = depsFalsas({ datos, pendientes: { activo: true, incidencias: [incidencia({ id: 1 })] }, diagnosticar });
  await ejecutar(d1.deps, { dryRun: false });
  assert.equal(llamadas, 1);
  assert.equal(datos.incidencias['1'].falloDiagnostico, HOY);

  const d2 = depsFalsas({ datos, pendientes: { activo: true, incidencias: [incidencia({ id: 1 })] }, diagnosticar });
  await ejecutar(d2.deps, { dryRun: false });
  assert.equal(llamadas, 1, 'mismo dia: no se reintenta');

  const d3 = depsFalsas({ datos, pendientes: { activo: true, incidencias: [incidencia({ id: 1 })] }, diagnosticar });
  d3.deps.ahora = () => new Date(AHORA.getTime() + UN_DIA_MS);
  await ejecutar(d3.deps, { dryRun: false });
  assert.equal(llamadas, 2, 'al dia siguiente se reintenta');
});

// D4: tope diario de arreglos.
test('D4: el tope maxArreglosDia bloquea el lanzamiento cuando se alcanza', async () => {
  const datos = estadoVacio();
  datos.arreglos[HOY] = 1;
  datos.incidencias['1'] = { arreglable: true, issueNumero: 50, lanzadaEn: null, fusionadoEn: null, prDescartado: null, worktree: null };
  const { deps, llamadas } = depsFalsas({
    config: configBase({ maxArreglosDia: 1 }),
    datos,
    pendientes: { activo: true, incidencias: [incidencia({ id: 1, estado: 'issue_creada', issueNumero: 50 })] },
  });

  await ejecutar(deps, { dryRun: false });

  assert.equal(cuentaLlamadas(llamadas, 'lanzar'), 0);
  assert.equal(datos.arreglos[HOY], 1, 'no se cuenta un arreglo nuevo');
});

test('D4 (control): con cupo libre el mismo caso si se lanza', async () => {
  const datos = estadoVacio();
  datos.incidencias['1'] = { arreglable: true, issueNumero: 50, lanzadaEn: null, fusionadoEn: null, prDescartado: null, worktree: null };
  const { deps, llamadas } = depsFalsas({
    config: configBase({ maxArreglosDia: 1 }),
    datos,
    pendientes: { activo: true, incidencias: [incidencia({ id: 1, estado: 'issue_creada', issueNumero: 50 })] },
  });

  await ejecutar(deps, { dryRun: false });

  assert.equal(cuentaLlamadas(llamadas, 'lanzar'), 1);
});
