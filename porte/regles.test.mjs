import assert from 'node:assert/strict';
import { test } from 'node:test';
import { examiner, fichiersReserves } from './regles.mjs';

const CODEOWNERS = '# note\n/.github/ @owner\n/migrations/ @owner\n/package.json @owner\n/tsconfig*.json @owner\n/*.config.ts @owner\n';
const DESCRIPTION = 'Closes #4\n\n## Ce qui change\nUn bouton.\n\n## Vérifié\n`npm run check` passe.\n\n## Pas vérifié\nRien.\n';
const pr = (changes) => ({
  fichiers: [{ path: 'src/App.tsx', lignes: 20 }],
  description: DESCRIPTION,
  attenteAvant: [],
  attenteApres: [],
  codeowners: CODEOWNERS,
  robot: false,
  lignesMax: 400,
  ...changes,
});
const fichiers = (...paths) => paths.map((path) => ({ path, lignes: 10 }));

test('lets a small ordinary change through', () => {
  assert.deepEqual(examiner(pr()), { refus: [], sensible: [] });
});

test('asks for the owner on reserved files, wherever the pattern points', () => {
  assert.deepEqual(fichiersReserves(CODEOWNERS), ['.github/**', 'migrations/**', 'package.json', 'tsconfig*.json', '*.config.ts']);
  for (const path of ['.github/workflows/ci.yml', 'migrations/0001_a.sql', 'package.json', 'tsconfig.app.json', 'vite.config.ts']) {
    assert.equal(examiner(pr({ fichiers: fichiers(path) })).sensible.length, 1, path);
  }
  for (const path of ['src/package.json', 'worker/vite.config.ts', 'src/migrations.ts', 'docs/github.md']) {
    assert.equal(examiner(pr({ fichiers: fichiers(path) })).sensible.length, 0, path);
  }
});

test('asks for the owner on a large change, without counting the lock file', () => {
  assert.equal(examiner(pr({ fichiers: [{ path: 'src/a.ts', lignes: 401 }] })).sensible.length, 1);
  assert.equal(examiner(pr({ fichiers: [{ path: 'src/a.ts', lignes: 400 }, { path: 'package-lock.json', lignes: 9000 }] })).sensible.length, 0);
});

test('refuses acceptance tests and code in the same pull request', () => {
  assert.match(examiner(pr({ fichiers: fichiers('specs/a.spec.ts', 'src/App.tsx') })).refus[0], /Fais deux PR/);
  assert.deepEqual(examiner(pr({ fichiers: fichiers('specs/a.spec.ts', 'specs/en-attente.json', 'docs/PRODUCT.md'), attenteApres: ['A'] })).refus, []);
});

test('lets code shorten the waiting list, never extend it', () => {
  const code = fichiers('src/App.tsx', 'specs/en-attente.json');
  assert.deepEqual(examiner(pr({ fichiers: code, attenteAvant: ['A', 'B'], attenteApres: ['B'] })).refus, []);
  assert.match(examiner(pr({ fichiers: code, attenteAvant: ['A'], attenteApres: ['A', 'B'] })).refus[0], /Ajouté : B\./);
});

test('refuses a description without a mission or an honest report', () => {
  assert.match(examiner(pr({ description: DESCRIPTION.replace('Closes #4', '') })).refus[0], /aucune mission/);
  assert.match(examiner(pr({ description: DESCRIPTION.replace('Rien.', '<!-- à remplir -->') })).refus[0], /Pas vérifié/);
  assert.equal(examiner(pr({ description: '' })).refus.length, 3);
  assert.deepEqual(examiner(pr({ description: '', robot: true })).refus, []);
});
