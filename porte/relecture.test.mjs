import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { lireReponse, supprimerLiens } from './relecture.mjs';

const reponse = (champs) => JSON.stringify({ type: 'result', subtype: 'success', is_error: false, ...champs });
const probleme = { fichier: 'a.ts', ligne: 1, probleme: 'p', preuve: 'q', correction: 'c' };

test('reads a verdict', () => {
  const avis = { verdict: 'ok', problemes: [], sensible: false, raison: '', resume: 'Un bouton.' };
  assert.deepEqual(lireReponse(reponse({ structured_output: avis })), avis);
});

test('trusts the list of problems over the verdict', () => {
  const avis = { verdict: 'ok', problemes: [probleme], sensible: false, raison: '', resume: '' };
  assert.equal(lireReponse(reponse({ structured_output: avis })).verdict, 'a-corriger');
});

test('tells a used-up quota from a failure', () => {
  assert.ok(lireReponse(reponse({ is_error: true, result: "You've hit your session limit · resets 3pm" })).quota);
  assert.ok(lireReponse(reponse({ is_error: true, result: 'API Error: Request rejected (429)' })).quota);
  assert.equal(lireReponse(reponse({ is_error: true, result: 'Failed to authenticate. API Error: 401' })).erreur, 'Failed to authenticate. API Error: 401');
});

test('removes links that lead out of the reviewed code', { skip: process.platform === 'win32' }, async () => {
  const dossier = await mkdtemp(join(tmpdir(), 'liens-'));
  await mkdir(join(dossier, 'src'));
  await writeFile(join(dossier, 'src/a.ts'), '');
  await symlink('/proc/self/environ', join(dossier, 'src/piege'));
  await symlink('/etc', join(dossier, 'dossier'));
  await supprimerLiens(dossier);
  assert.deepEqual((await readdir(dossier, { recursive: true })).sort(), ['src', 'src/a.ts']);
});

test('never invents a verdict', () => {
  assert.ok(lireReponse('', 'npm error').erreur);
  assert.ok(lireReponse(reponse({ result: 'I refuse' })).erreur);
});
