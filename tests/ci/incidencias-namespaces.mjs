// Sondas reales de namespaces para las pruebas de aislamiento, red y sandbox del arreglo.
// Un binario presente no basta: en algunos entornos bwrap o pasta existen pero no pueden crear namespaces.
// Las pruebas de aislamiento se saltan solo si la sonda falla; sus aserciones no se convierten en skip.
import { spawnSync } from 'node:child_process';
import { argsPasta } from '../../scripts/incidencias/sandbox.mjs';

const MINIMO = { PATH: '/usr/bin', HOME: '/home/agent', LANG: 'C.UTF-8' };
const TIEMPO_SONDA_MS = 60000;

// Sonda de bwrap: el namespace de usuario, de red y de montaje tienen que crearse y ejecutar `true`.
export const ARGS_SONDA_BWRAP = ['--unshare-all', '--share-net', '--ro-bind', '/', '/', 'true'];

// Ejecuta un binario con la sonda y devuelve true solo si termina con codigo 0 dentro del tiempo.
function correcto(bin, args) {
  const r = spawnSync(bin, args, { env: MINIMO, stdio: 'ignore', timeout: TIEMPO_SONDA_MS });
  return !r.error && r.status === 0;
}

// True si el binario responde a --version.
export function binarioPresente(bin) {
  return correcto(bin, ['--version']);
}

// True si bwrap puede crear sus namespaces en este entorno.
export function bwrapCreaNamespaces() {
  return correcto('bwrap', ARGS_SONDA_BWRAP);
}

// True si pasta puede lanzar bwrap con sus namespaces de red dentro.
export function pastaCreaNamespaces() {
  return correcto('pasta', [...argsPasta(), 'bwrap', ...ARGS_SONDA_BWRAP]);
}

// Motivo para saltar una prueba que necesita bwrap, o null si puede ejecutarse.
export function motivoSaltoBwrap() {
  if (!binarioPresente('bwrap')) return 'bwrap no disponible';
  if (!bwrapCreaNamespaces()) return 'bwrap no puede crear namespaces en este entorno';
  return null;
}

// Motivo para saltar una prueba que necesita pasta y bwrap, o null si puede ejecutarse.
export function motivoSaltoPasta() {
  if (!binarioPresente('pasta') || !binarioPresente('bwrap')) return 'pasta o bwrap no disponibles';
  if (!pastaCreaNamespaces()) return 'pasta no puede crear namespaces en este entorno';
  return null;
}
