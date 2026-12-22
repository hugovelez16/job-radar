// Helpers compartidos de los tests del agente de incidencias.
// No termina en .test.mjs: node --test no lo ejecuta como fichero de pruebas.
// Sin red ni credenciales literales: los tokens se generan con randomBytes.
import { randomBytes } from 'node:crypto';

export const AHORA = new Date('2026-12-22T12:00:00Z');
export const HOY = '2026-12-22';
export const MES = '2026-12';

// Prefijo de token compuesto en tiempo de ejecucion, no literal.
const PREFIJO_TOKEN = ['sk', 'ant', 'oat01'].join('-') + '-';

export function tokenClaudeAleatorio() {
  return PREFIJO_TOKEN + randomBytes(24).toString('base64url');
}

export function configBase(sobrescribir = {}) {
  return {
    activo: true,
    apiUrl: 'https://api.example.invalid/incidencias',
    apiToken: randomBytes(32).toString('hex'),
    claudeToken: tokenClaudeAleatorio(),
    modelo: 'sonnet',
    maxLlamadasDia: 5,
    maxArreglosDia: 2,
    maxIntentosCausa: 2,
    maxTurnos: 25,
    timeoutMs: 600000,
    maxCosteMesUsd: 30,
    ventanaObservacionMs: 24 * 60 * 60 * 1000,
    repoDir: '/srv/incidencias-test/repo',
    baseDir: '/srv/incidencias-test',
    ...sobrescribir,
  };
}

export function estadoVacio() {
  return { llamadas: {}, arreglos: {}, coste: {}, intentos: {}, incidencias: {} };
}

export function incidencia(sobrescribir = {}) {
  const id = sobrescribir.id ?? 1;
  const ultimaVez = AHORA.toISOString();
  return {
    id,
    huella: `h-${id}`,
    componente: 'worker.conector',
    tipo: 'excepcion',
    codigo: 'ERR_X',
    clasificacion: 'codigo',
    causaProbable: null,
    paquete: {
      tipo: 'excepcion',
      componente: 'worker.conector',
      mensaje: 'fallo de prueba',
      codigo: 'ERR_X',
      primeraVez: ultimaVez,
      ultimaVez,
      apariciones: 1,
      ejecucionId: 'ejecucion-prueba',
      shaImagen: 'abc1234',
      contadores: {},
    },
    estado: 'nuevo',
    apariciones: 1,
    primeraVez: ultimaVez,
    ultimaVez,
    intentos: 0,
    issueNumero: null,
    prNumero: null,
    shaArreglo: null,
    ...sobrescribir,
  };
}

// Diagnostico con la forma del esquema de salida (nombres snake_case).
export function diagnosticoCodigo(sobrescribir = {}) {
  return {
    clasificacion: 'codigo',
    causa_probable: 'El conector no valida el campo X antes de usarlo.',
    explicacion: 'Al faltar el campo X el conector lanza una excepcion no controlada.',
    arreglable_por_agente: true,
    issue: {
      titulo: 'Validar campo X en el conector',
      objetivo: 'Validar el campo X antes de usarlo.',
      contexto_a_leer: ['apps/worker/src/conectores/x.mjs'],
      ficheros_probables: ['apps/worker/src/conectores/x.mjs'],
      criterios_de_aceptacion: ['El test reproduce el fallo', 'Lint, typecheck, test y build en verde'],
    },
    ...sobrescribir,
  };
}

// Dependencias falsas de ejecutar(). Todas las llamadas quedan registradas en `llamadas`
// como pares [nombre, valor], en orden. Las lineas del log quedan en `lineas`.
export function depsFalsas(opciones = {}) {
  const config = opciones.config ?? configBase();
  const lineas = [];
  const llamadas = [];
  const registrar = (nombre, valor) => {
    llamadas.push([nombre, valor]);
  };
  const datos = opciones.datos ?? estadoVacio();
  let numeroIssue = 100;

  const deps = {
    config,
    log: (texto) => {
      lineas.push(String(texto));
    },
    ahora: () => new Date(AHORA),
    api: {
      pendientes: async () => {
        registrar('api.pendientes');
        return structuredClone(opciones.pendientes ?? { activo: config.activo, incidencias: [] });
      },
      informe: async (id, cuerpo) => {
        registrar('api.informe', { id, cuerpo });
      },
      estado: async (id, cuerpo) => {
        registrar('api.estado', { id, cuerpo });
      },
    },
    estado: {
      datos,
      guardar: async () => {
        registrar('estado.guardar', { llamadasHoy: datos.llamadas[HOY] ?? 0 });
      },
    },
    diagnosticar: async (inc) => {
      registrar('diagnosticar', inc.id);
      if (opciones.diagnosticar) return opciones.diagnosticar(inc);
      return { ok: false, motivo: 'sin modelo en este test' };
    },
    github: {
      crearIssue: async (issue) => {
        registrar('github.crearIssue', issue);
        numeroIssue += 1;
        return numeroIssue;
      },
      ponerTodo: async (numero) => {
        registrar('github.ponerTodo', numero);
      },
      issuesEnCurso: async () => opciones.issuesEnCurso ?? 0,
      pr: async (numero) => (opciones.pr ? opciones.pr(numero) : null),
      bloqueada: async () => false,
      reabrir: async (numero) => {
        registrar('github.reabrir', numero);
      },
      comentar: async (numero, texto) => {
        registrar('github.comentar', { numero, texto });
      },
    },
    lanzar: async (numero, inc) => {
      registrar('lanzar', { numero, id: inc.id });
      return { worktree: '/srv/worktrees/prueba' };
    },
  };
  return { deps, llamadas, lineas, datos };
}

// Operaciones que cambian algo fuera del agente (API o GitHub o lanzamiento).
const ESCRITURAS = new Set([
  'api.informe',
  'api.estado',
  'github.crearIssue',
  'github.ponerTodo',
  'github.reabrir',
  'github.comentar',
  'lanzar',
]);

export function escrituras(llamadas) {
  return llamadas.filter(([nombre]) => ESCRITURAS.has(nombre));
}

// Lista de valores `estado` enviados a la API, en orden.
export function estadosEnviados(llamadas) {
  return llamadas
    .filter(([nombre]) => nombre === 'api.estado')
    .map(([, valor]) => valor.cuerpo.estado);
}

export function cuentaLlamadas(llamadas, nombre) {
  return llamadas.filter(([n]) => n === nombre).length;
}
