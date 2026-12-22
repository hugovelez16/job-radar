#!/usr/bin/env node
// Entrada del agente de incidencias (ADR-0007). Uso: node scripts/incidencias/main.mjs [--dry-run]
// Corre desde un checkout distinto del clon dedicado (INCIDENCIAS_REPO_DIR).
import { realpathSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ejecutar } from './agente.mjs';
import { leerConfig } from './config.mjs';
import { adquirirLock, cargarEstado, guardarEstado } from './estado.mjs';
import {
  bwrapDisponible,
  crearApi,
  crearDiagnosticar,
  crearGithub,
  crearLanzar,
  leerArchivoEntorno,
  localizarBinario,
} from './io.mjs';

const log = (texto) => console.log(texto);
const dryRun = process.argv.slice(2).includes('--dry-run');
const RAIZ_DEL_SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

function rutaReal(ruta) {
  try {
    return realpathSync(ruta);
  } catch {
    return resolve(ruta);
  }
}

async function principal() {
  const baseDir = process.env.INCIDENCIAS_DIR || join(homedir(), '.local', 'share', 'job-radar-incidencias');
  await mkdir(baseDir, { recursive: true, mode: 0o700 });

  const ficheroEntorno = await leerArchivoEntorno(join(baseDir, 'env'));
  const config = leerConfig({ ...ficheroEntorno, ...process.env }, log);

  if (!(await bwrapDisponible())) {
    log('[ERROR] bwrap no esta disponible: el agente no se activa');
    return 1;
  }
  if (rutaReal(config.repoDir) === rutaReal(RAIZ_DEL_SCRIPT)) {
    log('[ERROR] INCIDENCIAS_REPO_DIR no puede ser el checkout desde el que corre el agente');
    return 1;
  }

  const liberar = await adquirirLock(baseDir);
  try {
    const rutaEstado = join(baseDir, 'estado.json');
    const datos = await cargarEstado(rutaEstado);
    const claudeBin = await localizarBinario('claude');
    await ejecutar(
      {
        config,
        log,
        ahora: () => new Date(),
        api: crearApi({ apiUrl: config.apiUrl, apiToken: config.apiToken }),
        estado: { datos, guardar: () => guardarEstado(rutaEstado, datos) },
        diagnosticar: crearDiagnosticar({ config, claudeBin }),
        github: crearGithub({ baseDir: config.baseDir, autor: config.autor }),
        lanzar: crearLanzar({
          repoDir: config.repoDir,
          rutaLanzador: join(RAIZ_DEL_SCRIPT, 'scripts', 'incidencias', 'lanzar-arreglo.mjs'),
        }),
      },
      { dryRun },
    );
  } finally {
    await liberar();
  }
  return 0;
}

principal().then(
  (codigo) => {
    process.exitCode = codigo;
  },
  (error) => {
    log(`[ERROR] ${error?.name ?? 'Error'}`);
    process.exitCode = 1;
  },
);
