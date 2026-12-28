import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lireModele, remplir } from './modele.mjs';

const VALUES = { nom: 'plantes', description: 'Suivi d’arrosage', proprietaire: 'someone', grandesLignes: 'Une page.' };

test('fills placeholders and leaves GitHub expressions alone', () => {
  assert.equal(remplir('{{nom}} by {{proprietaire}} on ${{ github.ref }}', VALUES), 'plantes by someone on ${{ github.ref }}');
  assert.throws(() => remplir('{{inconnu}}', VALUES), /Unknown placeholder \{\{inconnu\}\}/);
});

test('renders every file of the template', async () => {
  const files = new Map((await lireModele(VALUES)).map((file) => [file.path, file]));
  for (const { path, content } of files.values()) assert.doesNotMatch(content, /(?<!\$)\{\{\w+\}\}/, path);

  assert.equal(JSON.parse(files.get('package.json').content).name, 'plantes');
  assert.deepEqual(JSON.parse(files.get('projet.json').content), { nom: 'plantes', description: 'Suivi d’arrosage' });
  assert.equal(JSON.parse(files.get('package-lock.json').content).packages[''].name, 'plantes');
  assert.match(files.get('.github/workflows/porte.yml').content, /uses: someone\/projects-management\/\.github\/workflows\/projet-porte\.yml@stable/);
  assert.match(files.get('docs/PRODUCT.md').content, /Une page\./);
  assert.equal(files.get('scripts/check.sh').executable, true);
  assert.equal(files.get('README.md').executable, false);
});

test('the owner must approve the files that hold the rules', async () => {
  const files = await lireModele(VALUES);
  const owned = files.find((file) => file.path === '.github/CODEOWNERS').content;
  for (const path of ['/.github/', '/conditions.json', '/scripts/', '/migrations/', '/CLAUDE.md', '/CHANGELOG.md', '/package.json', '/specs/support.ts']) {
    assert.match(owned, new RegExp(`^${path.replace(/[.*]/g, '\\$&')} @someone$`, 'm'));
  }
});
