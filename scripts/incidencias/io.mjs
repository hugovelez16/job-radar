// Adaptadores de IO del agente de incidencias: API (fetch), GitHub (gh), copia limpia (git y tar),
// diagnostico (bwrap y claude), Orca y lectura del fichero de entorno. Procesos con lista de argumentos, sin shell.
import { execFile, spawn } from 'node:child_process';
import { constants, realpathSync } from 'node:fs';
import { access, chmod, copyFile, lstat, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { basename, delimiter, dirname, join, sep } from 'node:path';
import { argsSandboxDiagnostico } from './sandbox.mjs';
import {
  construirArgumentos,
  construirEntorno,
  construirEntrada,
  contenidoAjustes,
  ejecutarDiagnostico,
  validarSalida,
} from './diagnostico.mjs';

const REPO = 'hugovelez16/job-radar';
const USER_AGENT = 'job-radar-agente-incidencias';
const TIMEOUT_API_MS = 15000;
const TIMEOUT_COMANDO_MS = 120000;
const MAX_BUFFER = 8 * 1024 * 1024;
const REINTENTOS_LECTURA = 1;
const ESTADO_TODO = 'Todo';
const ESTADOS_EN_CURSO = ['In progress', 'In review'];

// Error con nombre fijo: el log solo registra el nombre, nunca el cuerpo ni la salida del proceso.
function errorNombrado(nombre, mensaje) {
  const error = new Error(mensaje);
  error.name = nombre;
  return error;
}

// Ejecuta un binario con argumentos en lista. Devuelve stdout o lanza sin incluir stderr.
export function ejecutarComando(bin, args, { cwd, timeout = TIMEOUT_COMANDO_MS, env } = {}) {
  return new Promise((resolver, rechazar) => {
    execFile(bin, args, { cwd, timeout, maxBuffer: MAX_BUFFER, env, encoding: 'utf8' }, (error, stdout) => {
      if (error) {
        rechazar(errorNombrado('ErrorComando', `${bin} ha fallado`));
        return;
      }
      resolver(stdout);
    });
  });
}

// Lee un fichero CLAVE=valor. Si tiene permisos para grupo u otros, falla. Si no existe, devuelve {}.
export async function leerArchivoEntorno(ruta) {
  let info;
  try {
    info = await stat(ruta);
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw error;
  }
  if ((info.mode & 0o077) !== 0) {
    throw errorNombrado('ErrorPermisos', 'el fichero de entorno tiene permisos para grupo u otros');
  }
  const texto = await readFile(ruta, 'utf8');
  const valores = {};
  for (const linea of texto.split('\n')) {
    const limpia = linea.trim();
    if (limpia === '' || limpia.startsWith('#')) continue;
    const igual = limpia.indexOf('=');
    if (igual <= 0) continue;
    valores[limpia.slice(0, igual).trim()] = limpia.slice(igual + 1);
  }
  return valores;
}

// Busca un ejecutable en PATH y devuelve su ruta real.
export async function localizarBinario(nombre) {
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (!dir) continue;
    const candidato = join(dir, nombre);
    try {
      await access(candidato, constants.X_OK);
      return realpathSync(candidato);
    } catch {
      // Siguiente directorio.
    }
  }
  throw errorNombrado('ErrorBinario', `no se encuentra ${nombre} en PATH`);
}

// Node en uso: su ejecutable real y el directorio de modulos globales (padre de bin/ + lib/node_modules).
export function nodeDeEjecucion() {
  const nodeBin = realpathSync(process.execPath);
  return { nodeBin, nodeModulesDir: join(dirname(nodeBin), '..', 'lib', 'node_modules') };
}


export async function bwrapDisponible() {
  try {
    await ejecutarComando('bwrap', ['--version'], { timeout: 10000 });
    return true;
  } catch {
    return false;
  }
}

// Copia un arbol sin seguir enlaces simbolicos: los enlaces se omiten. Ficheros con modo 0600.
export async function copiarArbolSeguro(origen, destino) {
  await mkdir(destino, { recursive: true, mode: 0o700 });
  const entradas = await readdir(origen, { withFileTypes: true });
  for (const entrada of entradas) {
    const desde = join(origen, entrada.name);
    const hasta = join(destino, entrada.name);
    if (entrada.isSymbolicLink()) continue;
    if (entrada.isDirectory()) {
      await copiarArbolSeguro(desde, hasta);
    } else if (entrada.isFile()) {
      await copyFile(desde, hasta);
      await chmod(hasta, 0o600);
    }
  }
}

// HOME desechable del arreglo: copia de gh/ y .gitconfig de la identidad dedicada, y .claude.json
// con el onboarding hecho y el clon como de confianza. Ningun otro fichero del HOME de origen.
export async function sembrarHome({ homeArreglo, homeDir, clonDir }) {
  await mkdir(homeDir, { recursive: true, mode: 0o700 });
  await copiarArbolSeguro(join(homeArreglo, 'gh'), join(homeDir, 'gh'));
  const gitconfig = join(homeArreglo, '.gitconfig');
  const info = await lstat(gitconfig).catch(() => null);
  if (info?.isFile()) {
    await copyFile(gitconfig, join(homeDir, '.gitconfig'));
    await chmod(join(homeDir, '.gitconfig'), 0o600);
  }
  const claude = {
    hasCompletedOnboarding: true,
    projects: { [clonDir]: { hasTrustDialogAccepted: true } },
  };
  await writeFile(join(homeDir, '.claude.json'), `${JSON.stringify(claude, null, 2)}\n`, { mode: 0o600 });
}

// Riesgo de inyeccion por TIOCSTI: el arreglo no arranca si el kernel lo tiene activo.
// Ruta ausente: se considera seguro (kernels sin la opcion).
export async function tiocstiSeguro(ruta = '/proc/sys/dev/tty/legacy_tiocsti') {
  let texto;
  try {
    texto = await readFile(ruta, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return true;
    throw error;
  }
  return texto.trim() === '0';
}

// Cliente de la API de incidencias. Solo se reintentan las lecturas.
export function crearApi({ apiUrl, apiToken, fetchFn = fetch }) {
  async function peticion(metodo, ruta, cuerpo, reintentos) {
    let ultimo;
    for (let intento = 0; intento <= reintentos; intento += 1) {
      try {
        const cabeceras = { Authorization: `Bearer ${apiToken}`, 'User-Agent': USER_AGENT };
        if (cuerpo !== undefined) cabeceras['Content-Type'] = 'application/json';
        const respuesta = await fetchFn(new URL(ruta, apiUrl), {
          method: metodo,
          redirect: 'error',
          headers: cabeceras,
          body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
          signal: AbortSignal.timeout(TIMEOUT_API_MS),
        });
        if (!respuesta.ok) throw errorNombrado('ErrorApi', `la API responde ${respuesta.status}`);
        return await respuesta.json();
      } catch (error) {
        ultimo = error.name === 'ErrorApi' ? error : errorNombrado('ErrorApi', 'fallo de red o de respuesta');
      }
    }
    throw ultimo;
  }

  const idValido = (id) => {
    if (!Number.isSafeInteger(id) || id <= 0) throw errorNombrado('ErrorApi', 'id de incidencia no valido');
    return id;
  };

  return {
    async pendientes() {
      const datos = await peticion('GET', '/api/incidencias/pendientes', undefined, REINTENTOS_LECTURA);
      if (typeof datos?.activo !== 'boolean' || !Array.isArray(datos.incidencias)) {
        throw errorNombrado('ErrorApi', 'respuesta de pendientes no valida');
      }
      return datos;
    },
    informe(id, cuerpo) {
      return peticion('POST', `/api/incidencias/${idValido(id)}/informe`, cuerpo, 0);
    },
    estado(id, cuerpo) {
      return peticion('POST', `/api/incidencias/${idValido(id)}/estado`, cuerpo, 0);
    },
  };
}

// Cliente de GitHub con gh. Todas las llamadas usan el repositorio fijo.
export function crearGithub({ baseDir, autor = null, ejecutar = ejecutarComando }) {
  const gh = (args) => ejecutar('gh', args);
  const numeroDeUrl = (url) => {
    const coincidencia = /\/issues\/(\d+)\s*$/.exec(url.trim());
    if (!coincidencia) throw errorNombrado('ErrorGithub', 'gh no devolvio la URL de la issue');
    return Number(coincidencia[1]);
  };

  async function estadosDelProyecto() {
    const consulta = 'query { repository(owner: "hugovelez16", name: "job-radar") { planningStatuses(first: 20) { nodes { id name } } } }';
    const datos = JSON.parse(
      await gh(['api', 'graphql', '-H', 'GraphQL-Features: issue_status', '-f', `query=${consulta}`]),
    );
    return datos.data.repository.planningStatuses.nodes;
  }

  // Fija el Status nativo y lo confirma leyendo el valor devuelto. Un intento de reserva.
  async function fijarStatus(numero, nombre) {
    const estados = await estadosDelProyecto();
    const estado = estados.find((e) => e.name === nombre);
    if (!estado) throw errorNombrado('ErrorGithub', `no existe el Status ${nombre}`);
    const issue = JSON.parse(await gh(['issue', 'view', String(numero), '--repo', REPO, '--json', 'id']));
    const mutacion =
      'mutation($issueId: ID!, $statusId: ID!) { setIssueStatus(input: { issueId: $issueId, statusId: $statusId }) { issue { number status { name } } } }';
    const salida = JSON.parse(
      await gh([
        'api', 'graphql',
        '-H', 'GraphQL-Features: issue_status',
        '-f', `issueId=${issue.id}`,
        '-f', `statusId=${estado.id}`,
        '-f', `query=${mutacion}`,
      ]),
    );
    if (salida.data?.setIssueStatus?.issue?.status?.name !== nombre) {
      throw errorNombrado('ErrorGithub', 'el Status no quedo fijado');
    }
  }

  return {
    async crearIssue({ titulo, cuerpo, labels }) {
      const dir = await mkdtemp(join(baseDir, 'issue-'));
      try {
        const ficheroCuerpo = join(dir, 'cuerpo.md');
        await writeFile(ficheroCuerpo, cuerpo, { mode: 0o600 });
        const args = ['issue', 'create', '--repo', REPO, '--title', titulo, '--body-file', ficheroCuerpo];
        for (const label of labels) args.push('--label', label);
        return numeroDeUrl(await gh(args));
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
    async ponerTodo(numero) {
      await fijarStatus(numero, ESTADO_TODO);
    },
    async issuesEnCurso() {
      const consulta =
        'query { repository(owner: "hugovelez16", name: "job-radar") { issues(first: 100, states: OPEN) { nodes { status { name } } } } }';
      const datos = JSON.parse(
        await gh(['api', 'graphql', '-H', 'GraphQL-Features: issue_status', '-f', `query=${consulta}`]),
      );
      return datos.data.repository.issues.nodes.filter((n) => ESTADOS_EN_CURSO.includes(n.status?.name)).length;
    },
    async pr(numeroIssue) {
      const lista = JSON.parse(
        await gh([
          'pr', 'list', '--repo', REPO, '--state', 'all', '--limit', '200',
          '--json', 'number,state,headRefName,mergeCommit,mergedAt,author,isCrossRepository',
        ]),
      );
      const patron = new RegExp(`^[a-z]+/${numeroIssue}-`);
      // PR de fork fuera de nuestra lista; y si hay autor configurado, solo el de la identidad dedicada.
      const candidatas = lista
        .filter((pr) => patron.test(pr.headRefName))
        .filter((pr) => pr.isCrossRepository !== true)
        .filter((pr) => autor === null || pr.author?.login === autor)
        .sort((a, b) => b.number - a.number);
      const pr = candidatas[0];
      if (!pr) return null;
      return {
        numero: pr.number,
        estado: pr.state,
        shaMerge: pr.mergeCommit?.oid ?? null,
        fusionadoEn: pr.mergedAt ?? null,
      };
    },
    async bloqueada(numero) {
      const issue = JSON.parse(await gh(['issue', 'view', String(numero), '--repo', REPO, '--json', 'labels']));
      return issue.labels.some((label) => label.name === 'bloqueada');
    },
    async reabrir(numero) {
      await gh(['issue', 'reopen', String(numero), '--repo', REPO]);
    },
    async comentar(numero, texto) {
      await gh(['issue', 'comment', String(numero), '--repo', REPO, '--body', texto]);
    },
  };
}

// Copia limpia de origin/main extraida en un directorio temporal bajo baseDir.
export async function prepararCopia({ repoDir, baseDir, ejecutar = ejecutarComando }) {
  const raiz = await mkdtemp(join(baseDir, 'copia-'));
  const tar = join(raiz, 'origen.tar');
  const copiaDir = join(raiz, 'copia');
  try {
    await mkdir(copiaDir);
    await ejecutar('git', ['-C', repoDir, 'fetch', '--quiet', 'origin', 'main']);
    await ejecutar('git', ['-C', repoDir, 'archive', '--format=tar', '--output', tar, 'origin/main']);
    await ejecutar('tar', ['-x', '-f', tar, '-C', copiaDir]);
    await rm(tar, { force: true });
  } catch (error) {
    await rm(raiz, { recursive: true, force: true });
    throw error;
  }
  return {
    copiaDir,
    limpiar: () => rm(raiz, { recursive: true, force: true }),
  };
}

// Verificador de rutas de la issue: existe dentro de la copia y no sale de ella por enlaces.
export function existeEnCopia(copiaDir) {
  const raiz = realpathSync(copiaDir);
  return (ruta) => {
    try {
      const real = realpathSync(join(copiaDir, ruta));
      return real === raiz || real.startsWith(raiz + sep);
    } catch {
      return false;
    }
  };
}

// Diagnostico completo de una incidencia: copia, ajustes, sandbox, claude y validacion.
export function crearDiagnosticar({ config, claudeBin, spawnFn = spawn }) {
  return async function diagnosticar(incidencia) {
    const copia = await prepararCopia({ repoDir: config.repoDir, baseDir: config.baseDir });
    const dirAjustes = await mkdtemp(join(config.baseDir, 'ajustes-'));
    try {
      const ajustesPath = join(dirAjustes, 'settings.json');
      await writeFile(ajustesPath, contenidoAjustes(), { mode: 0o600 });
      const args = argsSandboxDiagnostico({
        claudeBin,
        copiaDir: copia.copiaDir,
        ajustesPath,
        comando: construirArgumentos({ modelo: config.modelo, maxTurnos: config.maxTurnos }),
      });
      const resultado = await ejecutarDiagnostico({
        spawnFn,
        args,
        env: construirEntorno({ claudeToken: config.claudeToken }),
        entrada: construirEntrada(incidencia.paquete),
        timeoutMs: config.timeoutMs,
      });
      if (!resultado.ok) return { ok: false, motivo: resultado.motivo, costeUsd: null };
      const validacion = validarSalida(resultado.estructurada, {
        existeRuta: existeEnCopia(copia.copiaDir),
        secretos: [config.apiToken, config.claudeToken],
      });
      return { ...validacion, costeUsd: resultado.costeUsd };
    } finally {
      await rm(dirAjustes, { recursive: true, force: true });
      await copia.limpiar();
    }
  };
}

// Comilla simple para el shell de la terminal de Orca.
function comillas(texto) {
  return `'${String(texto).replaceAll("'", "'\\''")}'`;
}

// Crea el worktree de Orca, localiza su terminal y envia el comando de lanzamiento. Sin tokens en el texto.
// Formato de Orca: { ok, result }. Si ok no es true, se lanza error.
export function crearLanzar({ repoDir, rutaLanzador, ejecutar = ejecutarComando }) {
  async function orca(args) {
    const respuesta = JSON.parse(await ejecutar('orca', [...args, '--json']));
    if (respuesta?.ok !== true) throw errorNombrado('ErrorLanzamiento', 'orca ha respondido sin ok');
    return respuesta.result ?? {};
  }

  // Ruta del worktree por nombre, cuando create no devuelve la ruta.
  async function rutaPorNombre(nombre) {
    const resultado = await orca(['worktree', 'list', '--repo', `path:${repoDir}`]);
    const coincidencia = (resultado.worktrees ?? []).find(
      (w) => w.name === nombre || w.branch === `fix/${nombre}` || basename(w.path ?? '') === nombre,
    );
    return coincidencia?.path ?? null;
  }

  return async function lanzar(numeroIssue, incidencia) {
    if (!Number.isSafeInteger(numeroIssue) || numeroIssue <= 0) {
      throw errorNombrado('ErrorLanzamiento', 'numero de issue no valido');
    }
    const base = `${numeroIssue}-incidencia-${incidencia.id}`;
    let worktree = null;
    let rama = null;
    for (const sufijo of ['', '-2', '-3']) {
      const nombre = `${base}${sufijo}`;
      let resultado;
      try {
        resultado = await orca([
          'worktree', 'create',
          '--repo', `path:${repoDir}`,
          '--name', nombre,
          '--branch', `fix/${nombre}`,
          '--base-branch', 'origin/main',
          '--no-parent',
          '--issue', String(numeroIssue),
          '--setup', 'skip',
        ]);
      } catch {
        continue; // Nombre ocupado u otro fallo: siguiente sufijo, como mucho tres.
      }
      const ruta = resultado.worktree?.path ?? (await rutaPorNombre(nombre));
      if (typeof ruta !== 'string' || ruta === '') {
        throw errorNombrado('ErrorLanzamiento', 'orca no devolvio la ruta del worktree');
      }
      worktree = ruta;
      rama = `fix/${nombre}`;
      break;
    }
    if (!worktree) throw errorNombrado('ErrorLanzamiento', 'no se pudo crear el worktree de Orca');

    const terminales = await orca(['terminal', 'list', '--worktree', `path:${worktree}`]);
    const handle = terminales.terminals?.[0]?.handle;
    if (!handle) throw errorNombrado('ErrorLanzamiento', 'el worktree no tiene terminal');

    // El arreglo no usa el worktree: clona en su propio directorio desechable. El worktree solo da terminal.
    const comando = `exec node ${comillas(rutaLanzador)} ${numeroIssue} ${comillas(rama)}`;
    await orca(['terminal', 'send', '--terminal', handle, '--text', comando, '--enter']);
    return { worktree, rama };
  };
}
