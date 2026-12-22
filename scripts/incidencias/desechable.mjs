// Directorio desechable del arreglo de incidencias (ADR-0007, criterios 1, 2 y 3).
// Sin dependencias: solo Node 22 en Linux (/proc). conDirDesechable no escribe en stdout ni en stderr: tras un
// SIGHUP la terminal puede estar cerrada. Solo limpiarRestos avisa, al arrancar.
import { spawn } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { chmod, lstat, mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { constants as constantesOs } from 'node:os';
import { join } from 'node:path';
import { setTimeout as pausa } from 'node:timers/promises';

const SENALES = ['SIGHUP', 'SIGTERM', 'SIGINT'];
const ESPERA_KILL_MS = 5000;
// Margen tras SIGKILL antes de dejar de esperar y borrar igualmente.
const ESPERA_FIN_MS = 5000;
const INTERVALO_MS = 50;
const TIEMPO_CLON_MS = 120000;

// Formato nuevo <n>-<pid>-<6 alfanumericos> y antiguo <n>-<6 alfanumericos>, como los genera mkdtemp.
const FORMATO_NUEVO = /^\d+-(\d+)-[A-Za-z0-9]{6}$/;
const FORMATO_ANTIGUO = /^\d+-[A-Za-z0-9]{6}$/;

// Codigo de salida de una senal: convencion de shell, 128 + numero de la senal.
function codigoDeSenal(nombre) {
  return 128 + (constantesOs.signals[nombre] ?? 0);
}

// True si el proceso con ese pid existe. EPERM cuenta como vivo: existe, aunque no sea nuestro.
function pidVivo(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code !== 'ESRCH';
  }
}

// Foto de /proc: pid, padre, estado e instante de arranque (distingue un pid reutilizado).
function leerProcesos() {
  const procesos = [];
  for (const nombre of readdirSync('/proc')) {
    if (!/^\d+$/.test(nombre)) continue;
    try {
      const stat = readFileSync(`/proc/${nombre}/stat`, 'utf8');
      // El nombre del comando va entre parentesis y puede contener espacios: se corta tras el ultimo ')'.
      const campos = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
      procesos.push({ pid: Number(nombre), estado: campos[0], padre: Number(campos[1]), inicio: campos[19] });
    } catch {
      // El proceso termino durante la lectura.
    }
  }
  return procesos;
}

function lineaDeOrdenes(pid) {
  try {
    return readFileSync(`/proc/${pid}/cmdline`, 'utf8');
  } catch {
    return '';
  }
}

// Procesos vivos que hay que matar: los de `conocidos` (pid -> inicio), los pids de `raices`, los que llevan
// `marca` en su linea de ordenes y los descendientes de todos ellos. Nunca este proceso ni el pid 1.
// Actualiza `conocidos`, para seguir a los que queden huerfanos al morir su padre.
function buscarObjetivos({ conocidos, raices = new Set(), marca }) {
  const procesos = leerProcesos().filter((p) => p.pid > 1 && p.pid !== process.pid && p.estado !== 'Z');
  const objetivos = new Set();
  for (const { pid, inicio } of procesos) {
    if (conocidos.get(pid) === inicio || raices.has(pid) || (marca && lineaDeOrdenes(pid).includes(marca))) {
      objetivos.add(pid);
    }
  }
  let anterior;
  do {
    anterior = objetivos.size;
    for (const { pid, padre } of procesos) if (objetivos.has(padre)) objetivos.add(pid);
  } while (objetivos.size !== anterior);
  for (const { pid, inicio } of procesos) if (objetivos.has(pid)) conocidos.set(pid, inicio);
  return [...objetivos];
}

// Manda `primera` a los objetivos, SIGKILL a los que sigan a los 5 s y vuelve cuando no queda ninguno
// (o al agotar el margen). La primera busqueda y la primera senal son sincronas.
// SIGTERM a pasta no mata a bwrap: por eso se senala el arbol entero y lo que use `dir`.
async function barrer({ dir, conocidos = new Map(), primera = 'SIGTERM' }) {
  const marca = `${dir}/`;
  const enviadas = new Set();
  const inicio = Date.now();
  for (;;) {
    const objetivos = buscarObjetivos({ conocidos, marca });
    const transcurrido = Date.now() - inicio;
    if (objetivos.length === 0 || transcurrido >= ESPERA_KILL_MS + ESPERA_FIN_MS) return;
    const senal = transcurrido >= ESPERA_KILL_MS ? 'SIGKILL' : primera;
    for (const pid of objetivos) {
      if (enviadas.has(`${senal}:${pid}`)) continue;
      enviadas.add(`${senal}:${pid}`);
      try {
        process.kill(pid, senal);
      } catch {
        // Ya habia terminado.
      }
    }
    await pausa(INTERVALO_MS);
  }
}

// Devuelve u+rwx a los directorios del arbol para que rm pueda vaciarlos. No sigue enlaces simbolicos:
// solo entra en lo que es un directorio real. Los errores se ignoran aqui; los dara rm.
async function restaurarPermisos(ruta) {
  try {
    const info = await lstat(ruta);
    if (!info.isDirectory()) return;
    if ((info.mode & 0o700) !== 0o700) await chmod(ruta, (info.mode & 0o7777) | 0o700);
    for (const entrada of await readdir(ruta, { withFileTypes: true })) {
      if (entrada.isDirectory()) await restaurarPermisos(join(ruta, entrada.name));
    }
  } catch {
    // Entrada inaccesible o ya borrada.
  }
}

async function borrarArbol(ruta) {
  await restaurarPermisos(ruta);
  await rm(ruta, { recursive: true, force: true });
}

// Borra las entradas de ejecuciones anteriores cuyo pid ya no existe, y las de formato antiguo, matando
// antes los procesos que aun las usen. Lo que no encaja con ningun formato no se toca. No ejecuta git dentro.
// Un fallo en una entrada se avisa y no impide seguir con las demas.
export async function limpiarRestos(raiz) {
  let entradas;
  try {
    entradas = await readdir(raiz);
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  for (const nombre of entradas) {
    const nuevo = FORMATO_NUEVO.exec(nombre);
    const borrar = nuevo ? Number(nuevo[1]) >= 1 && !pidVivo(Number(nuevo[1])) : FORMATO_ANTIGUO.test(nombre);
    if (!borrar) continue;
    try {
      const ruta = join(raiz, nombre);
      await barrer({ dir: ruta, primera: 'SIGKILL' });
      await borrarArbol(ruta);
    } catch (error) {
      console.log(`[WARNING] no se pudo borrar el resto ${nombre} (${error.code ?? error.name})`);
    }
  }
}

// Ejecuta un comando y espera a su evento close. Ante abort o timeout manda SIGTERM y espera igual.
// Los mensajes de error son fijos: nunca incluyen stderr ni argumentos.
function ejecutarGit({ args, env, signal, mensaje }) {
  return new Promise((resolver, rechazar) => {
    if (signal.aborted) {
      rechazar(new Error(mensaje));
      return;
    }
    const hijo = spawn('git', args, { env, stdio: 'ignore' });
    let agotado = false;
    const parar = () => {
      if (hijo.exitCode === null && hijo.signalCode === null) hijo.kill('SIGTERM');
    };
    const reloj = setTimeout(() => {
      agotado = true;
      parar();
    }, TIEMPO_CLON_MS);
    const alAbortar = () => parar();
    signal.addEventListener('abort', alAbortar, { once: true });
    const limpiar = () => {
      clearTimeout(reloj);
      signal.removeEventListener('abort', alAbortar);
    };
    hijo.on('error', () => {
      // Sin pid el proceso nunca arranco: no hay nada que esperar. Con pid, el error viene de kill; se espera a close.
      if (hijo.pid === undefined) {
        limpiar();
        rechazar(new Error(mensaje));
      }
    });
    hijo.on('close', (codigo) => {
      limpiar();
      if (codigo === 0 && !agotado && !signal.aborted) resolver();
      else rechazar(new Error(mensaje));
    });
  });
}

// Clona url en clonDir, crea rama desde origin/main y fija core.hooksPath a .githooks.
// Cada paso comprueba la senal antes de empezar; ninguna resolucion llega antes de que git termine.
export async function prepararClon({ url, clonDir, rama, env, signal }) {
  await ejecutarGit({
    args: ['clone', '--quiet', url, clonDir],
    env,
    signal,
    mensaje: 'no se pudo clonar el repositorio',
  });
  await ejecutarGit({
    args: ['-C', clonDir, 'checkout', '-q', '-b', rama, 'origin/main'],
    env,
    signal,
    mensaje: 'no se pudo crear la rama de trabajo',
  });
  await ejecutarGit({
    args: ['-C', clonDir, 'config', '--local', 'core.hooksPath', '.githooks'],
    env,
    signal,
    mensaje: 'no se pudo fijar core.hooksPath',
  });
}

// Crea raiz/<numero>-<pid>-<aleatorio>, ejecuta fn({ dir, senal, correrHijo }) y borra dir al terminar.
// Los manejadores de senal se instalan antes de crear nada y se quitan despues del borrado.
// Una senal aborta `senal`, mata el arbol de los hijos y lo que use dir (SIGTERM, y SIGKILL a los 5 s),
// borra dir y deja exitCode 128+signo. El mismo barrido se hace antes de borrar en la salida normal o con error.
export async function conDirDesechable({ raiz, numero }, fn) {
  const control = new AbortController();
  const hijos = new Set();
  const pidsVivos = new Set();
  let senalRecibida = null;
  let dir = null;
  let barrido = null;

  const alSenal = (nombre) => {
    if (senalRecibida === null) senalRecibida = nombre;
    if (control.signal.aborted) return;
    // Los descendientes se recogen antes de senalar: al morir su padre cambian de ppid.
    if (dir !== null) {
      const conocidos = new Map();
      buscarObjetivos({ conocidos, raices: pidsVivos });
      barrido = barrer({ dir, conocidos });
    }
    control.abort();
  };
  const manejadores = SENALES.map((nombre) => [nombre, () => alSenal(nombre)]);
  for (const [nombre, manejador] of manejadores) process.on(nombre, manejador);

  // Ejecuta un proceso y resuelve con su codigo solo cuando ha terminado del todo.
  const correrHijo = (bin, args, env) => {
    if (control.signal.aborted) return Promise.resolve(codigoDeSenal(senalRecibida));
    const promesa = new Promise((resolver) => {
      const hijo = spawn(bin, args, { stdio: 'inherit', env });
      if (hijo.pid !== undefined) pidsVivos.add(hijo.pid);
      hijo.on('error', () => {
        if (hijo.pid === undefined) resolver(1);
      });
      hijo.on('close', (codigo) => {
        pidsVivos.delete(hijo.pid);
        resolver(codigo ?? 1);
      });
    });
    hijos.add(promesa);
    return promesa;
  };

  try {
    await mkdir(raiz, { recursive: true, mode: 0o700 });
    dir = await mkdtemp(join(raiz, `${numero}-${process.pid}-`));
    return await fn({ dir, senal: control.signal, correrHijo });
  } finally {
    try {
      // Antes de borrar: esperar a los hijos y que no quede ningun proceso usando dir.
      await Promise.allSettled([...hijos]);
      await barrido;
      if (dir !== null) {
        await barrer({ dir });
        await borrarArbol(dir);
      }
    } finally {
      for (const [nombre, manejador] of manejadores) process.off(nombre, manejador);
      if (senalRecibida !== null) process.exitCode = codigoDeSenal(senalRecibida);
    }
  }
}
