// Fallo D5: pr() ignora PR de fork y, si hay autor configurado, solo acepta ese autor.
// gh falso: no hay red ni credenciales.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crearGithub } from '../../scripts/incidencias/io.mjs';

const SHA = 'b'.repeat(40);

function prsFalsos() {
  return [
    // PR de la identidad dedicada, mismo repositorio.
    {
      number: 10,
      state: 'MERGED',
      headRefName: 'fix/7-incidencia-1',
      mergeCommit: { oid: SHA },
      mergedAt: '2026-12-21T10:00:00Z',
      author: { login: 'identidad-agente' },
      isCrossRepository: false,
    },
    // PR desde un fork: nunca cuenta, aunque la rama tenga el patron.
    {
      number: 11,
      state: 'OPEN',
      headRefName: 'fix/7-incidencia-1',
      mergeCommit: null,
      mergedAt: null,
      author: { login: 'identidad-agente' },
      isCrossRepository: true,
    },
    // PR de otro autor en el mismo repositorio, mas reciente.
    {
      number: 12,
      state: 'OPEN',
      headRefName: 'fix/7-incidencia-1',
      mergeCommit: null,
      mergedAt: null,
      author: { login: 'otra-persona' },
      isCrossRepository: false,
    },
  ];
}

function githubCon(autor) {
  const baseDir = mkdtempSync(join(tmpdir(), 'inc-github-'));
  const llamadas = [];
  const ejecutar = async (bin, args) => {
    llamadas.push({ bin, args });
    return JSON.stringify(prsFalsos());
  };
  return { github: crearGithub({ baseDir, autor, ejecutar }), llamadas, baseDir };
}

test('D5: pr() pide isCrossRepository y author a gh', async () => {
  const { github, llamadas, baseDir } = githubCon(null);
  try {
    await github.pr(7);
    const json = llamadas[0].args[llamadas[0].args.indexOf('--json') + 1];
    assert.match(json, /isCrossRepository/);
    assert.match(json, /author/);
  } finally {
    rmSync(baseDir, { recursive: true, force: true });
  }
});

test('D5: sin autor configurado, ignora el fork y toma el PR mas reciente no-fork', async () => {
  const { github, baseDir } = githubCon(null);
  try {
    const pr = await github.pr(7);
    assert.equal(pr.numero, 12);
  } finally {
    rmSync(baseDir, { recursive: true, force: true });
  }
});

test('D5: con INCIDENCIAS_AUTOR, solo acepta PR de ese autor y sin fork', async () => {
  const { github, baseDir } = githubCon('identidad-agente');
  try {
    const pr = await github.pr(7);
    assert.equal(pr.numero, 10);
    assert.equal(pr.estado, 'MERGED');
    assert.equal(pr.shaMerge, SHA);
  } finally {
    rmSync(baseDir, { recursive: true, force: true });
  }
});

test('D5: si solo hay forks o de otros autores, pr() devuelve null', async () => {
  const { github, baseDir } = githubCon('alguien-sin-prs');
  try {
    assert.equal(await github.pr(7), null);
  } finally {
    rmSync(baseDir, { recursive: true, force: true });
  }
});
