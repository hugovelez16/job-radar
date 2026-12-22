// Criterio 8: configuracion del agente. Recorte al maximo y valor no numerico que apaga el agente.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { leerConfig } from '../../scripts/incidencias/config.mjs';
import { tokenClaudeAleatorio } from './incidencias-fakes.mjs';
import { randomBytes } from 'node:crypto';

// Entorno base valido. Los tokens se generan en cada ejecucion.
function entornoBase(extra = {}) {
  return {
    INCIDENCIAS_ACTIVO: '1',
    INCIDENCIAS_API_URL: 'https://api.example.invalid/incidencias',
    INCIDENCIAS_API_TOKEN: randomBytes(32).toString('hex'),
    INCIDENCIAS_CLAUDE_TOKEN: tokenClaudeAleatorio(),
    INCIDENCIAS_DIR: '/srv/incidencias-test',
    ...extra,
  };
}

function conLog() {
  const lineas = [];
  return { lineas, log: (texto) => lineas.push(String(texto)) };
}

test('sin variables opcionales se usan los valores por defecto', () => {
  const env = entornoBase();
  const { lineas, log } = conLog();

  const config = leerConfig(env, log);

  assert.equal(config.activo, true);
  assert.equal(config.maxLlamadasDia, 5);
  assert.equal(config.maxArreglosDia, 2);
  assert.equal(config.maxIntentosCausa, 2);
  assert.equal(config.maxTurnos, 25);
  assert.equal(config.timeoutMs, 600000);
  assert.equal(config.maxCosteMesUsd, 30);
  assert.equal(config.ventanaObservacionMs, 24 * 60 * 60 * 1000);
  assert.equal(config.modelo, 'sonnet');
  assert.equal(config.baseDir, '/srv/incidencias-test');
  assert.equal(config.repoDir, '/srv/incidencias-test/repo');
  assert.equal(lineas.some((l) => l.startsWith('[WARNING]') || l.startsWith('[ERROR]')), false);
});

test('un valor por encima del maximo se recorta con [WARNING] y el agente sigue activo', () => {
  const env = entornoBase({ INCIDENCIAS_MAX_LLAMADAS_DIA: '99', INCIDENCIAS_TIMEOUT_MS: '9999999' });
  const { lineas, log } = conLog();

  const config = leerConfig(env, log);

  assert.equal(config.maxLlamadasDia, 10);
  assert.equal(config.timeoutMs, 1200000);
  assert.equal(config.activo, true);
  assert.ok(lineas.some((l) => l.startsWith('[WARNING]')), 'debe avisar con [WARNING]');
});

test('un valor no numerico apaga el agente y registra [ERROR]', () => {
  const env = entornoBase({ INCIDENCIAS_MAX_TURNOS: 'abc' });
  const { lineas, log } = conLog();

  const config = leerConfig(env, log);

  assert.equal(config.activo, false);
  assert.ok(lineas.some((l) => l.startsWith('[ERROR]')), 'debe registrar [ERROR]');
});

for (const valor of ['1e3', '-1', '', '12 ', '0x10']) {
  test(`un valor no numerico ("${valor}") apaga el agente`, () => {
    const env = entornoBase({ INCIDENCIAS_MAX_ARREGLOS_DIA: valor });
    const { log } = conLog();

    const config = leerConfig(env, log);

    assert.equal(config.activo, false);
  });
}

test('activo solo si INCIDENCIAS_ACTIVO es exactamente "1"', () => {
  const { log } = conLog();
  assert.equal(leerConfig(entornoBase({ INCIDENCIAS_ACTIVO: 'true' }), log).activo, false);
  assert.equal(leerConfig(entornoBase({ INCIDENCIAS_ACTIVO: '0' }), log).activo, false);
});

test('los mensajes de configuracion no imprimen los tokens', () => {
  const env = entornoBase({ INCIDENCIAS_MAX_TURNOS: 'abc', INCIDENCIAS_MAX_LLAMADAS_DIA: '99' });
  const { lineas, log } = conLog();

  leerConfig(env, log);

  const texto = lineas.join('\n');
  assert.equal(texto.includes(env.INCIDENCIAS_API_TOKEN), false);
  assert.equal(texto.includes(env.INCIDENCIAS_CLAUDE_TOKEN), false);
});
