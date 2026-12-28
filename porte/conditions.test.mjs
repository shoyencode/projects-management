import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { lireConditions } from './conditions.mjs';

const VALIDES = { commandes: ['npm run check'], lignesMax: 400, relecturesMax: 3, fusionAuto: false };

test('reads the conditions every new project starts with', async () => {
  const text = await readFile(new URL('../modele/conditions.json', import.meta.url), 'utf8');
  assert.equal(lireConditions(text).fusionAuto, false);
  assert.deepEqual(lireConditions(JSON.stringify(VALIDES)), VALIDES);
});

test('never takes missing or unclear conditions for a success', () => {
  for (const text of ['', '{', '[]', '{}', 'null']) assert.throws(() => lireConditions(text), /conditions\.json|null/);
  for (const erreur of [{ commandes: [] }, { commandes: [' '] }, { commandes: 'npm test' }, { lignesMax: 0 }, { relecturesMax: '3' }, { fusionAuto: 'oui' }]) {
    assert.throws(() => lireConditions(JSON.stringify({ ...VALIDES, ...erreur })), /conditions\.json/, JSON.stringify(erreur));
  }
});
