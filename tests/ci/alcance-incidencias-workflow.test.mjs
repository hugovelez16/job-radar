import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// El fichero se lee dentro de cada prueba para que la ausencia del workflow
// aparezca como fallo por ENOENT en cada caso, no al cargar el modulo.
const RUTA_WORKFLOW = new URL('../../.github/workflows/alcance-incidencias.yml', import.meta.url);
const RUTA_CI = new URL('../../.github/workflows/ci.yml', import.meta.url);
const leerWorkflow = () => readFileSync(RUTA_WORKFLOW, 'utf8');

describe('alcance-incidencias.yml: nombre', () => {
  it('declara el nombre del workflow', () => {
    assert.match(leerWorkflow(), /^name: Alcance de incidencias\s*$/m);
  });

  it('declara un job con nombre Alcance de incidencias', () => {
    assert.match(leerWorkflow(), /^\s+name: Alcance de incidencias\s*$/m);
  });
});

describe('alcance-incidencias.yml: disparador', () => {
  it('se dispara con pull_request_target', () => {
    assert.match(leerWorkflow(), /pull_request_target:/);
  });

  it('no usa pull_request como disparador', () => {
    assert.doesNotMatch(leerWorkflow(), /^\s{2}pull_request:/m);
  });

  for (const tipo of ['opened', 'reopened', 'synchronize', 'edited']) {
    it(`incluye el tipo de evento ${tipo}`, () => {
      assert.match(leerWorkflow(), new RegExp(`\\b${tipo}\\b`));
    });
  }

  it('no filtra por paths: el check se evalua siempre', () => {
    assert.doesNotMatch(leerWorkflow(), /^\s*paths(-ignore)?:/m);
  });
});

describe('alcance-incidencias.yml: permisos y seguridad', () => {
  it('declara permissions con contents read y pull-requests read', () => {
    const texto = leerWorkflow();
    assert.match(texto, /^permissions:\s*$/m);
    assert.match(texto, /^\s+contents:\s*read\s*$/m);
    assert.match(texto, /^\s+pull-requests:\s*read\s*$/m);
  });

  it('ningun permiso de escritura', () => {
    assert.doesNotMatch(leerWorkflow(), /:\s*write\b/);
  });

  it('no fija ref: ni referencia la cabeza del PR', () => {
    const texto = leerWorkflow();
    assert.doesNotMatch(texto, /\bref:/);
    assert.doesNotMatch(texto, /github\.event\.pull_request\.head/);
    assert.doesNotMatch(texto, /github\.head_ref/);
  });

  it('no usa secretos explicitos', () => {
    assert.doesNotMatch(leerWorkflow(), /secrets\./);
  });

  it('el checkout no deja credenciales persistidas', () => {
    const texto = leerWorkflow();
    assert.match(texto, /uses: actions\/checkout@[0-9a-f]{40}/);
    assert.match(texto, /persist-credentials:\s*false/);
  });

  it('todas las acciones uses van fijadas por SHA de 40 caracteres', () => {
    const usos = leerWorkflow().match(/uses:.*$/gm) ?? [];
    assert.ok(usos.length > 0, 'no hay acciones uses');
    for (const linea of usos) {
      assert.match(linea, /uses: [^@\s]+@[0-9a-f]{40}(\s|$)/, linea);
    }
  });
});

describe('alcance-incidencias.yml: ejecucion del script', () => {
  it('ejecuta el script del modulo', () => {
    assert.match(leerWorkflow(), /node \.github\/scripts\/alcance-incidencias\.mjs/);
  });

  it('declara las variables de entorno en un bloque env', () => {
    assert.match(leerWorkflow(), /^\s+env:\s*$/m);
  });

  it('pasa PR_NUMBER desde el evento del PR', () => {
    assert.match(leerWorkflow(), /PR_NUMBER:\s*\$\{\{\s*github\.event\.pull_request\.number\s*\}\}/);
  });

  it('pasa INCIDENCIAS_AUTOR desde la variable del repositorio', () => {
    assert.match(leerWorkflow(), /INCIDENCIAS_AUTOR:\s*\$\{\{\s*vars\.INCIDENCIAS_AUTOR\s*\}\}/);
  });

  it('pasa GITHUB_TOKEN desde github.token', () => {
    assert.match(leerWorkflow(), /GITHUB_TOKEN:\s*\$\{\{\s*github\.token\s*\}\}/);
  });
});

describe('ci.yml', () => {
  it('no menciona el check Alcance de incidencias (vive en su propio workflow)', () => {
    assert.doesNotMatch(readFileSync(RUTA_CI, 'utf8'), /Alcance de incidencias/);
  });
});
