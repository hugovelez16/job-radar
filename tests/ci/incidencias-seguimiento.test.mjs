// Fallos 1, 2 y 3 del seguimiento: relanzamiento en bucle, PR descartado y explicado sin issue registrada.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ejecutar } from '../../scripts/incidencias/agente.mjs';
import {
  AHORA,
  cuentaLlamadas,
  depsFalsas,
  diagnosticoCodigo,
  estadoVacio,
  estadosEnviados,
  incidencia,
} from './incidencias-fakes.mjs';

const MINUTO_MS = 60 * 1000;
const hace = (minutos) => new Date(AHORA.getTime() - minutos * MINUTO_MS).toISOString();
const SHA = 'a'.repeat(40);

function registroConIssue(sobrescribir = {}) {
  return {
    arreglable: true,
    issueNumero: 50,
    lanzadaEn: null,
    fusionadoEn: null,
    prDescartado: null,
    worktree: null,
    ...sobrescribir,
  };
}

// Fallo 1: una candidata lanzada hace poco y sin PR bloquea su propio relanzamiento.
test('fallo 1: una issue lanzada hace 10 minutos sin PR no se vuelve a lanzar', async () => {
  const datos = estadoVacio();
  datos.incidencias['1'] = registroConIssue({ lanzadaEn: hace(10) });
  const { deps, llamadas } = depsFalsas({
    datos,
    pendientes: { activo: true, incidencias: [incidencia({ id: 1, estado: 'issue_creada', issueNumero: 50 })] },
  });

  await ejecutar(deps, { dryRun: false });

  assert.equal(cuentaLlamadas(llamadas, 'lanzar'), 0);
  assert.equal(cuentaLlamadas(llamadas, 'github.ponerTodo'), 0);
});

test('fallo 1 (control): una issue lanzada hace 25 horas sin PR si puede relanzarse', async () => {
  const datos = estadoVacio();
  datos.incidencias['1'] = registroConIssue({ lanzadaEn: hace(25 * 60) });
  const { deps, llamadas } = depsFalsas({
    datos,
    pendientes: { activo: true, incidencias: [incidencia({ id: 1, estado: 'issue_creada', issueNumero: 50 })] },
  });

  await ejecutar(deps, { dryRun: false });

  assert.equal(cuentaLlamadas(llamadas, 'lanzar'), 1);
});

test('fallo 1: observando que falla borra lanzadaEn y fusionadoEn y reabre la issue', async () => {
  const datos = estadoVacio();
  datos.incidencias['1'] = registroConIssue({
    lanzadaEn: '2026-12-21T08:00:00.000Z',
    fusionadoEn: '2026-12-21T10:00:00.000Z',
  });
  const { deps, llamadas } = depsFalsas({
    datos,
    pendientes: { activo: true, incidencias: [incidencia({ id: 1, estado: 'observando', issueNumero: 50 })] },
    pr: () => ({ numero: 60, estado: 'MERGED', shaMerge: SHA, fusionadoEn: '2026-12-21T10:00:00.000Z' }),
  });

  await ejecutar(deps, { dryRun: false });

  const registro = datos.incidencias['1'];
  assert.equal(registro.lanzadaEn, undefined, 'lanzadaEn debe borrarse');
  assert.equal(registro.fusionadoEn, undefined, 'fusionadoEn debe borrarse');
  assert.equal(registro.prDescartado, 60);
  assert.ok(estadosEnviados(llamadas).includes('issue_creada'));
  assert.equal(cuentaLlamadas(llamadas, 'github.reabrir'), 1);
});

// Fallo 2: un PR antiguo no vuelve a contar tras el fallo ni tras cerrarse.
test('fallo 2: tras el fallo, el PR fusionado antiguo no devuelve la issue a observando ni relanza sin pasar por lanzamiento', async () => {
  const datos = estadoVacio();
  datos.incidencias['1'] = registroConIssue({ prDescartado: 60 });
  const { deps, llamadas } = depsFalsas({
    datos,
    pendientes: { activo: true, incidencias: [incidencia({ id: 1, estado: 'issue_creada', issueNumero: 50 })] },
    pr: () => ({ numero: 60, estado: 'MERGED', shaMerge: SHA, fusionadoEn: '2026-12-21T10:00:00.000Z' }),
  });

  await ejecutar(deps, { dryRun: false });

  const estados = estadosEnviados(llamadas);
  assert.equal(estados.includes('en_pr'), false, 'el PR descartado no pasa a en_pr');
  assert.equal(estados.includes('observando'), false, 'el PR descartado no pasa a observando');
  assert.equal(cuentaLlamadas(llamadas, 'lanzar'), 1, 'la incidencia puede relanzarse');
});

test('fallo 2: un PR cerrado sin fusionar se descarta, borra lanzadaEn y permite relanzar', async () => {
  const datos = estadoVacio();
  datos.incidencias['1'] = registroConIssue({ lanzadaEn: hace(5), prDescartado: null });
  const { deps, llamadas } = depsFalsas({
    datos,
    pendientes: { activo: true, incidencias: [incidencia({ id: 1, estado: 'en_pr', issueNumero: 50, prNumero: 60 })] },
    pr: () => ({ numero: 60, estado: 'CLOSED', shaMerge: null, fusionadoEn: null }),
  });

  await ejecutar(deps, { dryRun: false });

  assert.equal(datos.incidencias['1'].prDescartado, 60);
  assert.equal(datos.incidencias['1'].lanzadaEn, undefined);
  assert.ok(estadosEnviados(llamadas).includes('issue_creada'));
});

test('fallo 2: el PR descartado no cuenta para la comprobacion de issue bloqueada', async () => {
  const datos = estadoVacio();
  datos.incidencias['1'] = registroConIssue({ arreglable: false, prDescartado: 60 });
  const { deps, llamadas } = depsFalsas({
    datos,
    pendientes: { activo: true, incidencias: [incidencia({ id: 1, estado: 'issue_creada', issueNumero: 50 })] },
    pr: () => ({ numero: 60, estado: 'MERGED', shaMerge: SHA, fusionadoEn: '2026-12-21T10:00:00.000Z' }),
  });
  deps.github.bloqueada = async () => true;

  await ejecutar(deps, { dryRun: false });

  assert.ok(estadosEnviados(llamadas).includes('escalada'), 'sin PR vigente y bloqueada debe escalar');
});

// Fallo 3: la issue se creo pero la API no registro issue_creada: la siguiente pasada lo completa.
test('fallo 3: explicado con issue ya creada pasa a issue_creada con su numero', async () => {
  const datos = estadoVacio();
  datos.incidencias['1'] = registroConIssue({ issueNumero: 77 });
  const { deps, llamadas } = depsFalsas({
    datos,
    pendientes: { activo: true, incidencias: [incidencia({ id: 1, estado: 'explicado', issueNumero: null })] },
  });

  await ejecutar(deps, { dryRun: false });

  const envio = llamadas.find(([n, v]) => n === 'api.estado' && v.cuerpo.estado === 'issue_creada');
  assert.ok(envio, 'debe enviarse issue_creada');
  assert.equal(envio[1].cuerpo.issueNumero, 77);
});

test('fallo 3: si la API falla tras crear la issue, la pasada siguiente lo completa', async () => {
  const datos = estadoVacio();
  const primera = depsFalsas({
    datos,
    pendientes: { activo: true, incidencias: [incidencia({ id: 1, clasificacion: 'codigo' })] },
    diagnosticar: async () => ({ ok: true, diagnostico: diagnosticoCodigo(), costeUsd: 0.1 }),
  });
  const original = primera.deps.api.estado;
  primera.deps.api.estado = async (id, cuerpo) => {
    if (cuerpo.estado === 'issue_creada') throw new Error('red caida');
    return original(id, cuerpo);
  };
  await ejecutar(primera.deps, { dryRun: false });
  assert.equal(datos.incidencias['1'].issueNumero, 101, 'el numero se guarda antes de avisar a la API');

  const segunda = depsFalsas({
    datos,
    pendientes: { activo: true, incidencias: [incidencia({ id: 1, estado: 'explicado' })] },
  });
  await ejecutar(segunda.deps, { dryRun: false });

  const envio = segunda.llamadas.find(([n, v]) => n === 'api.estado' && v.cuerpo.estado === 'issue_creada');
  assert.equal(envio?.[1].cuerpo.issueNumero, 101);
});
