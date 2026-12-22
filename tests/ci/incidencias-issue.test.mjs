// Fallo D6: componente y tipo validados en la issue; un secreto en la issue impide crearla.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { componerIssue } from '../../scripts/incidencias/issue.mjs';
import { ejecutar } from '../../scripts/incidencias/agente.mjs';
import {
  configBase,
  cuentaLlamadas,
  depsFalsas,
  diagnosticoCodigo,
  incidencia,
} from './incidencias-fakes.mjs';

test('D6: un componente con caracteres raros se sustituye por "desconocido"', () => {
  const inc = incidencia({ componente: 'worker.x` ## @evil <b>', tipo: 'excepcion' });
  const { titulo, cuerpo } = componerIssue(inc, diagnosticoCodigo());
  assert.match(cuerpo, /\(desconocido, excepcion\)/);
  assert.doesNotMatch(cuerpo, /evil/);
  assert.equal(titulo.startsWith('fix(infra): '), true, 'sin componente valido el ambito es infra');
});

test('D6: un tipo fuera del patron se sustituye por "desconocido"', () => {
  const inc = incidencia({ componente: 'worker.conector', tipo: 'Tipo Con Espacios' });
  const { cuerpo } = componerIssue(inc, diagnosticoCodigo());
  assert.match(cuerpo, /\(worker\.conector, desconocido\)/);
});

test('D6 (control): componente y tipo validos se conservan', () => {
  const inc = incidencia({ componente: 'worker.conector', tipo: 'excepcion' });
  const { titulo, cuerpo } = componerIssue(inc, diagnosticoCodigo());
  assert.match(cuerpo, /\(worker\.conector, excepcion\)/);
  assert.ok(titulo.startsWith('fix(worker): '));
});

test('D6: un secreto conocido en la issue hace lanzar ErrorSecreto', () => {
  const secreto = randomBytes(24).toString('hex');
  const diag = diagnosticoCodigo({
    issue: { ...diagnosticoCodigo().issue, objetivo: `Revisar la referencia ${secreto}` },
  });
  assert.throws(
    () => componerIssue(incidencia(), diag, { secretos: [secreto] }),
    (error) => error.name === 'ErrorSecreto',
  );
});

test('D6: el agente no crea la issue si la composicion detecta un secreto', async () => {
  const config = configBase();
  const diag = diagnosticoCodigo({
    issue: { ...diagnosticoCodigo().issue, titulo: `Validar ${config.apiToken} en el conector` },
  });
  const { deps, llamadas, lineas } = depsFalsas({
    config,
    pendientes: { activo: true, incidencias: [incidencia({ id: 1, clasificacion: 'codigo' })] },
    diagnosticar: async () => ({ ok: true, diagnostico: diag, costeUsd: 0.1 }),
  });

  await ejecutar(deps, { dryRun: false });

  assert.equal(cuentaLlamadas(llamadas, 'github.crearIssue'), 0, 'ninguna issue con secreto');
  assert.ok(lineas.some((l) => l.startsWith('[ERROR]') && l.includes('ErrorSecreto')));
  assert.equal(lineas.join('\n').includes(config.apiToken), false, 'el token no aparece en el log');
});
