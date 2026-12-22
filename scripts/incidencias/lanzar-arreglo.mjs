#!/usr/bin/env node
// Lanza el arreglo de una issue dentro de bwrap bajo pasta (ADR-0007).
// Uso: node scripts/incidencias/lanzar-arreglo.mjs <numero de issue> <rama fix/<n>-incidencia-<id>[-k]>
// Se ejecuta en la terminal del worktree de Orca, que solo da terminal: el arreglo clona en un
// directorio desechable y no monta ningun repositorio del host.
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { argsPasta, argsSandboxArreglo, dentroDe, entornoArreglo } from './sandbox.mjs';
import {
  ejecutarComando,
  leerArchivoEntorno,
  localizarBinario,
  nodeDeEjecucion,
  sembrarHome,
  tiocstiSeguro,
} from './io.mjs';

const URL_REPO = 'https://github.com/hugovelez16/job-radar.git';
const RAMA = /^fix\/(\d+)-incidencia-\d+(-\d)?$/;
// Git del host con configuracion global y de sistema desactivadas: el clon no hereda nada del propietario.
const ENTORNO_GIT = { PATH: '/usr/bin:/bin', HOME: homedir(), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };

function correrHijo(bin, args, env) {
  return new Promise((resolver) => {
    const hijo = spawn(bin, args, { stdio: 'inherit', env });
    hijo.on('error', () => resolver(1));
    hijo.on('exit', (codigo) => resolver(codigo ?? 1));
  });
}

async function localizarOFallar(nombre) {
  try {
    return await localizarBinario(nombre);
  } catch {
    throw new Error(`falta ${nombre} en PATH: el arreglo no arranca`);
  }
}

async function principal() {
  const [numeroTexto, rama] = process.argv.slice(2);
  if (!/^\d+$/.test(numeroTexto ?? '') || Number(numeroTexto) <= 0) throw new Error('numero de issue no valido');
  const coincidencia = RAMA.exec(rama ?? '');
  if (!coincidencia || Number(coincidencia[1]) !== Number(numeroTexto)) {
    throw new Error('la rama no tiene la forma fix/<n>-incidencia-<id>');
  }
  // Fallo cerrado: con TIOCSTI activo, un proceso con el mismo terminal podria inyectar teclas.
  if (!(await tiocstiSeguro())) throw new Error('legacy_tiocsti esta activo: el arreglo no arranca');

  const baseDir = process.env.INCIDENCIAS_DIR || join(homedir(), '.local', 'share', 'job-radar-incidencias');
  const ficheroEntorno = await leerArchivoEntorno(join(baseDir, 'env'));
  const valores = { ...ficheroEntorno, ...process.env };
  const claudeToken = valores.INCIDENCIAS_CLAUDE_TOKEN;
  if (!claudeToken) throw new Error('falta INCIDENCIAS_CLAUDE_TOKEN');

  const homeArreglo = join(baseDir, 'home-arreglo');
  await stat(join(homeArreglo, 'gh')).catch(() => {
    throw new Error('falta el HOME del arreglo (home-arreglo/gh)');
  });

  const { nodeBin, nodeModulesDir } = nodeDeEjecucion();
  if (dentroDe(baseDir, nodeModulesDir)) {
    throw new Error('el directorio de modulos de node contiene el estado del agente');
  }
  const pastaBin = await localizarOFallar('pasta');
  const bwrapBin = await localizarOFallar('bwrap');
  const claudeBin = await localizarOFallar('claude');

  const raiz = join(baseDir, 'arreglos');
  await mkdir(raiz, { recursive: true, mode: 0o700 });
  const dir = await mkdtemp(join(raiz, `${numeroTexto}-`));
  try {
    const clonDir = join(dir, 'repo');
    const homeDir = join(dir, 'home');
    await ejecutarComando('git', ['clone', '--quiet', URL_REPO, clonDir], { env: ENTORNO_GIT });
    await ejecutarComando('git', ['-C', clonDir, 'checkout', '-q', '-b', rama, 'origin/main'], { env: ENTORNO_GIT });
    await sembrarHome({ homeArreglo, homeDir, clonDir });

    const args = argsSandboxArreglo({
      claudeBin,
      nodeBin,
      nodeModulesDir,
      homeDir,
      clonDir,
      comando: [`/issue-work ${Number(numeroTexto)}`],
    });
    process.exitCode = await correrHijo(pastaBin, [...argsPasta(), bwrapBin, ...args], entornoArreglo({ claudeToken }));
  } finally {
    // Borrado con rm, sin ejecutar git dentro: el contenido es del sandbox.
    await rm(dir, { recursive: true, force: true });
  }
}

// Los mensajes son textos fijos o de rutas locales: ningun token.
principal().catch((error) => {
  console.log(`[ERROR] ${error?.message ?? error?.name ?? 'Error'}`);
  process.exitCode = 1;
});
