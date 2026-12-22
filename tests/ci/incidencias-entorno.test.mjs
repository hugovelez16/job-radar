// Criterio 1: entorno de diagnostico y de arreglo sin variables prohibidas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { randomBytes } from 'node:crypto';
import {
  construirEntorno,
  construirArgumentos,
  ejecutarDiagnostico,
} from '../../scripts/incidencias/diagnostico.mjs';
import { argsSandboxDiagnostico, entornoArreglo } from '../../scripts/incidencias/sandbox.mjs';
import { tokenClaudeAleatorio } from './incidencias-fakes.mjs';

// Variables que nunca deben llegar al proceso de diagnostico ni de arreglo.
const NOMBRES_PROHIBIDOS = [
  'TELEGRAM_BOT_TOKEN',
  'JOB_RADAR_SMTP_PASSWORD',
  'DATABASE_URL',
  'ASISTENTE_SECRETO_INTERNO',
  'GH_TOKEN',
  'ANTHROPIC_API_KEY',
];

const CLAVES_DIAGNOSTICO = ['CLAUDE_CODE_OAUTH_TOKEN', 'HOME', 'LANG', 'PATH'];
const CLAVES_ARREGLO = ['CLAUDE_CODE_OAUTH_TOKEN', 'GH_CONFIG_DIR', 'HOME', 'LANG', 'PATH'];

// Contamina process.env durante fn() y restaura el valor previo despues.
async function conEntornoContaminado(fn) {
  const previo = {};
  for (const nombre of NOMBRES_PROHIBIDOS) {
    previo[nombre] = process.env[nombre];
    process.env[nombre] = randomBytes(16).toString('hex');
  }
  try {
    return await fn();
  } finally {
    for (const nombre of NOMBRES_PROHIBIDOS) {
      if (previo[nombre] === undefined) delete process.env[nombre];
      else process.env[nombre] = previo[nombre];
    }
  }
}

// Hijo falso con la forma minima que usa ejecutarDiagnostico: stdin, stdout, stderr y kill.
function hijoFalso(salida) {
  const hijo = new EventEmitter();
  hijo.stdin = new EventEmitter();
  hijo.stdin.end = () => {};
  hijo.stdin.write = () => true;
  hijo.stdout = new EventEmitter();
  hijo.stderr = new EventEmitter();
  hijo.kill = () => {};
  setImmediate(() => {
    hijo.stdout.emit('data', Buffer.from(salida));
    hijo.emit('close', 0, null);
  });
  return hijo;
}

test('el entorno de diagnostico tiene exactamente las cuatro variables previstas', async () => {
  const claudeToken = tokenClaudeAleatorio();
  const entorno = await conEntornoContaminado(() => construirEntorno({ claudeToken }));
  assert.deepEqual(Object.keys(entorno).sort(), [...CLAVES_DIAGNOSTICO].sort());
  assert.deepEqual(entorno, {
    CLAUDE_CODE_OAUTH_TOKEN: claudeToken,
    PATH: '/usr/bin',
    HOME: '/home/agent',
    LANG: 'C.UTF-8',
  });
});

test('el entorno de arreglo tiene exactamente las cinco variables previstas', async () => {
  const claudeToken = tokenClaudeAleatorio();
  const entorno = await conEntornoContaminado(() => entornoArreglo({ claudeToken }));
  assert.deepEqual(Object.keys(entorno).sort(), [...CLAVES_ARREGLO].sort());
  assert.deepEqual(entorno, {
    PATH: '/opt/node/bin:/usr/bin',
    HOME: '/home/agent',
    LANG: 'C.UTF-8',
    GH_CONFIG_DIR: '/home/agent/gh',
    CLAUDE_CODE_OAUTH_TOKEN: claudeToken,
  });
});

test('ejecutarDiagnostico lanza bwrap solo con el entorno minimo y sin el token en argv', async () => {
  const claudeToken = tokenClaudeAleatorio();
  const env = construirEntorno({ claudeToken });
  const args = argsSandboxDiagnostico({
    claudeBin: '/usr/bin/claude',
    copiaDir: '/srv/incidencias-test/copia',
    ajustesPath: '/srv/incidencias-test/settings.json',
    comando: construirArgumentos({ modelo: 'sonnet', maxTurnos: 25 }),
  });
  const llamadas = [];
  const spawnFn = (bin, argumentos, opciones) => {
    llamadas.push({ bin, argumentos, opciones });
    return hijoFalso(JSON.stringify({ structured_output: {}, total_cost_usd: 0.01 }));
  };

  await conEntornoContaminado(() =>
    ejecutarDiagnostico({ spawnFn, args, env, entrada: 'entrada de prueba', timeoutMs: 5000 }),
  );

  assert.equal(llamadas.length, 1);
  assert.deepEqual(llamadas[0].opciones.env, env);
  assert.equal(
    llamadas[0].argumentos.join(' ').includes(claudeToken),
    false,
    'el token no debe aparecer en la lista de argumentos',
  );
});

test('los argumentos del CLI de diagnostico no activan permisos ni modos prohibidos', () => {
  const args = construirArgumentos({ modelo: 'sonnet', maxTurnos: 25 });
  for (const prohibido of ['--allowedTools', '--dangerously-skip-permissions', '--bare']) {
    assert.equal(args.includes(prohibido), false, `no debe aparecer ${prohibido}`);
  }
  const indiceTools = args.indexOf('--tools');
  assert.equal(args[indiceTools + 1], 'Read,Grep,Glob');
  const indiceDenegadas = args.indexOf('--disallowedTools');
  const denegadas = args[indiceDenegadas + 1].split(',');
  for (const herramienta of ['Bash', 'Write', 'Edit', 'WebFetch', 'WebSearch', 'Task', 'Agent', 'mcp__*']) {
    assert.ok(denegadas.includes(herramienta), `debe denegarse ${herramienta}`);
  }
  assert.ok(args.includes('--strict-mcp-config'));
  assert.ok(args.includes('--no-session-persistence'));
  assert.equal(args[args.indexOf('--max-turns') + 1], '25');
  assert.equal(args[args.indexOf('--model') + 1], 'sonnet');
});
