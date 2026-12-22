// Criterios 2 y 3: salida fuera de esquema y rutas de issue invalidas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { validarSalida } from '../../scripts/incidencias/diagnostico.mjs';
import { ejecutar } from '../../scripts/incidencias/agente.mjs';
import {
  depsFalsas,
  diagnosticoCodigo,
  escrituras,
  estadosEnviados,
  incidencia,
} from './incidencias-fakes.mjs';

const existeTodo = () => true;

function salidaValida(sobrescribir = {}) {
  return diagnosticoCodigo(sobrescribir);
}

// Secreto aleatorio, nunca literal. Se usa solo para comprobar que no se filtra.
function secretoAleatorio() {
  return randomBytes(24).toString('hex');
}

test('validarSalida acepta una salida valida (control positivo)', () => {
  const resultado = validarSalida(salidaValida(), { existeRuta: existeTodo, secretos: [] });
  assert.equal(resultado.ok, true);
});

test('validarSalida acepta accion_propietario opcional dentro de los limites', () => {
  const resultado = validarSalida(salidaValida({ accion_propietario: 'Revisar la clave del servicio.' }), {
    existeRuta: existeTodo,
    secretos: [],
  });
  assert.equal(resultado.ok, true);
});

const CASOS_FUERA_DE_ESQUEMA = [
  {
    nombre: 'campo de mas en el nivel superior',
    objeto: () => ({ ...salidaValida(), extra: 'no previsto' }),
  },
  {
    nombre: 'campo de mas dentro de issue',
    objeto: () => {
      const o = salidaValida();
      o.issue.prioridad = 'alta';
      return o;
    },
  },
  {
    nombre: 'arreglable_por_agente con tipo erroneo',
    objeto: () => salidaValida({ arreglable_por_agente: 'si' }),
  },
  {
    nombre: 'clasificacion fuera de la lista cerrada',
    objeto: () => salidaValida({ clasificacion: 'otra' }),
  },
  {
    nombre: 'causa_probable con URL',
    objeto: () => salidaValida({ causa_probable: 'Ver https://example.invalid/incidente' }),
  },
  {
    nombre: 'explicacion con salto de linea',
    objeto: () => salidaValida({ explicacion: 'primera linea\nsegunda linea' }),
  },
  {
    nombre: 'titulo de issue por encima de 100 caracteres',
    objeto: () => {
      const o = salidaValida();
      o.issue.titulo = 'x'.repeat(101);
      return o;
    },
  },
  {
    nombre: 'mas de 8 criterios de aceptacion',
    objeto: () => {
      const o = salidaValida();
      o.issue.criterios_de_aceptacion = Array.from({ length: 9 }, (_, i) => `criterio ${i}`);
      return o;
    },
  },
];

for (const caso of CASOS_FUERA_DE_ESQUEMA) {
  test(`validarSalida rechaza: ${caso.nombre}`, () => {
    const resultado = validarSalida(caso.objeto(), { existeRuta: existeTodo, secretos: [] });
    assert.equal(resultado.ok, false);
  });
}

test('validarSalida rechaza un secreto codificado en base64 dentro de un texto', () => {
  const secreto = secretoAleatorio();
  const enBase64 = Buffer.from(secreto).toString('base64');
  const resultado = validarSalida(
    salidaValida({ explicacion: `El valor de referencia es ${enBase64}.` }),
    { existeRuta: existeTodo, secretos: [secreto] },
  );
  assert.equal(resultado.ok, false);
});

test('ejecutar no registra informe ni issue cuando la salida del modelo esta fuera de esquema', async () => {
  const { deps, llamadas } = depsFalsas({
    pendientes: { activo: true, incidencias: [incidencia({ id: 7 })] },
    diagnosticar: async () => ({ ok: false, motivo: 'salida fuera de esquema' }),
  });

  await ejecutar(deps, { dryRun: false });

  assert.equal(llamadas.some(([n]) => n === 'api.informe'), false, 'no debe haber informe');
  assert.equal(llamadas.some(([n]) => n === 'github.crearIssue'), false, 'no debe haber issue');
  const estados = estadosEnviados(llamadas);
  assert.equal(estados.includes('explicado'), false);
  assert.equal(estados.includes('issue_creada'), false);
  assert.equal(escrituras(llamadas).some(([n]) => n === 'api.informe'), false);
});

// Criterio 3: rutas de issue inexistentes, con .., absolutas o con sintaxis no permitida.
const RUTAS_INVALIDAS = [
  'apps/worker/src/no-existe.mjs',
  '../secretos/fichero.mjs',
  'apps/../../etc/passwd',
  '/etc/passwd',
  'apps//worker/x.mjs',
  'apps\\worker\\x.mjs',
  'apps/worker/src/x espacio.mjs',
  '',
];

for (const ruta of RUTAS_INVALIDAS) {
  test(`validarSalida rechaza la ruta de issue "${ruta}"`, () => {
    const soloExistenLasValidas = (r) => !RUTAS_INVALIDAS.includes(r) && r !== 'apps/worker/src/no-existe.mjs';
    const enContexto = validarSalida(salidaValida({ issue: { ...salidaValida().issue, contexto_a_leer: [ruta] } }), {
      existeRuta: soloExistenLasValidas,
      secretos: [],
    });
    assert.equal(enContexto.ok, false, 'ruta en contexto_a_leer');

    const enFicheros = validarSalida(
      salidaValida({ issue: { ...salidaValida().issue, ficheros_probables: [ruta] } }),
      { existeRuta: soloExistenLasValidas, secretos: [] },
    );
    assert.equal(enFicheros.ok, false, 'ruta en ficheros_probables');
  });
}

test('validarSalida rechaza una ruta inexistente aunque tenga sintaxis valida', () => {
  const resultado = validarSalida(salidaValida(), { existeRuta: () => false, secretos: [] });
  assert.equal(resultado.ok, false);
});

test('validarSalida rechaza ".." y rutas absolutas aunque existeRuta responda siempre verdadero', () => {
  for (const ruta of ['../fuera.mjs', '/etc/passwd']) {
    const resultado = validarSalida(
      salidaValida({ issue: { ...salidaValida().issue, ficheros_probables: [ruta] } }),
      { existeRuta: existeTodo, secretos: [] },
    );
    assert.equal(resultado.ok, false, `debe rechazar ${ruta}`);
  }
});
