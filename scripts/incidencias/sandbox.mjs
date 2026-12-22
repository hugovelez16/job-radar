// Argumentos de bwrap para el diagnostico y el arreglo (ADR-0007).
// El HOME real nunca se monta. El token de Claude no va en argv: llega por el entorno de spawn.
import { homedir } from 'node:os';
import { resolve } from 'node:path';

// Binds de sistema: /usr completo, rutas de /etc para TLS y nombres, y enlaces de compatibilidad.
// El DNS (resolv.conf) se pasa aparte: el stub 127.0.0.53 del host no vale dentro de un netns.
function bindsSistema(resolvConf) {
  return [
    '--ro-bind', '/usr', '/usr',
    '--ro-bind-try', '/etc/ssl', '/etc/ssl',
    '--ro-bind-try', '/etc/pki', '/etc/pki',
    '--ro-bind-try', resolvConf, '/etc/resolv.conf',
    '--ro-bind-try', '/etc/hosts', '/etc/hosts',
    '--ro-bind-try', '/etc/nsswitch.conf', '/etc/nsswitch.conf',
    '--ro-bind-try', '/run/systemd/resolve', '/run/systemd/resolve',
    '--symlink', 'usr/bin', '/bin',
    '--symlink', 'usr/lib', '/lib',
    '--symlink', 'usr/lib64', '/lib64',
  ];
}

// True si `ruta` es `dir` o esta dentro de `dir`.
export function dentroDe(ruta, dir) {
  const base = resolve(dir);
  const absoluta = resolve(ruta);
  return absoluta === base || absoluta.startsWith(base.endsWith('/') ? base : `${base}/`);
}

// Argumentos de bwrap para el diagnostico: sin red salvo la de la API de Claude, solo lectura.
// El entorno (CLAUDE_CODE_OAUTH_TOKEN, PATH, HOME, LANG) lo pasa el spawn, no estos argumentos.
export function argsSandboxDiagnostico({ claudeBin, copiaDir, ajustesPath, comando }) {
  return [
    '--die-with-parent',
    '--new-session',
    '--unshare-all',
    '--share-net',
    ...bindsSistema('/etc/resolv.conf'),
    '--proc', '/proc',
    '--dev', '/dev',
    '--tmpfs', '/tmp',
    '--tmpfs', '/home/agent',
    '--ro-bind', claudeBin, '/opt/claude',
    '--ro-bind', copiaDir, '/repo',
    '--ro-bind', ajustesPath, '/cfg/settings.json',
    '--chdir', '/repo',
    '/opt/claude',
    ...comando,
  ];
}

// Prefijo de pasta para el arreglo: red propia sin puertos reenviados, sin mapear la pasarela (loopback del host).
// Debe ir delante de bwrap: --share-net de bwrap comparte esa red. Si no hay pasta, no se lanza el arreglo.
// -f (--foreground) es necesario: sin el, pasta se pone en segundo plano y devuelve antes de que acabe el comando.
export function argsPasta() {
  return ['-f', '--config-net', '-t', 'none', '-u', 'none', '-T', 'none', '-U', 'none', '--no-map-gw', '--'];
}

// Argumentos de bwrap para el arreglo. Solo se montan el clon desechable y el HOME desechable.
// No se monta ningun repositorio del host, ni el clon dedicado, ni el worktree de Orca.
export function argsSandboxArreglo({ claudeBin, nodeBin, nodeModulesDir, homeDir, clonDir, comando }) {
  const home = homedir();
  if (dentroDe(home, clonDir) || dentroDe(home, homeDir)) {
    throw new Error('el clon o el HOME del arreglo no pueden ser el HOME real ni contenerlo');
  }
  return [
    '--die-with-parent',
    '--unshare-all',
    '--share-net',
    ...bindsSistema('/run/systemd/resolve/resolv.conf'),
    '--proc', '/proc',
    '--dev', '/dev',
    '--tmpfs', '/tmp',
    '--bind', homeDir, '/home/agent',
    '--bind', clonDir, clonDir,
    '--ro-bind', claudeBin, '/opt/claude',
    '--ro-bind', nodeBin, '/opt/node/bin/node',
    '--ro-bind', nodeModulesDir, '/opt/node/lib/node_modules',
    '--symlink', '../lib/node_modules/npm/bin/npm-cli.js', '/opt/node/bin/npm',
    '--symlink', '../lib/node_modules/npm/bin/npx-cli.js', '/opt/node/bin/npx',
    '--chdir', clonDir,
    '/opt/claude',
    ...comando,
  ];
}

// Entorno del proceso de arreglo: exactamente estas cinco variables.
export function entornoArreglo({ claudeToken }) {
  return {
    PATH: '/opt/node/bin:/usr/bin',
    HOME: '/home/agent',
    LANG: 'C.UTF-8',
    GH_CONFIG_DIR: '/home/agent/gh',
    CLAUDE_CODE_OAUTH_TOKEN: claudeToken,
  };
}
