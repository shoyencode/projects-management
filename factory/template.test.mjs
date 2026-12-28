import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { readConditions } from '../gate/conditions.mjs';
import { fill, readTemplate } from './template.mjs';

const VALUES = { name: 'plants', description: 'Know when each plant’s water is due', owner: 'someone', outline: 'A single page.' };

test('fills placeholders and leaves GitHub expressions alone', () => {
  assert.equal(fill('{{name}} by {{owner}} on ${{ github.ref }}', VALUES), 'plants by someone on ${{ github.ref }}');
  assert.throws(() => fill('{{unknown}}', VALUES), /Unknown placeholder \{\{unknown\}\}/);
});

test('renders every file of the template', async () => {
  const files = new Map((await readTemplate(VALUES)).map((file) => [file.path, file]));
  for (const { path, content } of files.values()) assert.doesNotMatch(content, /(?<!\$)\{\{\w+\}\}/, path);

  assert.equal(JSON.parse(files.get('package.json').content).name, 'plants');
  assert.deepEqual(JSON.parse(files.get('app.json').content), { name: 'plants', description: 'Know when each plant’s water is due' });
  assert.equal(JSON.parse(files.get('package-lock.json').content).packages[''].name, 'plants');
  assert.match(files.get('.github/workflows/gate.yml').content, /uses: someone\/projects-management\/\.github\/workflows\/project-gate\.yml@stable/);
  assert.match(files.get('docs/PRODUCT.md').content, /A single page\./);
  assert.equal(files.get('scripts/check.sh').executable, true);
  assert.equal(files.get('README.md').executable, false);
});

test('the owner must approve the files that hold the rules', async () => {
  const files = await readTemplate(VALUES);
  const owned = files.find((file) => file.path === '.github/CODEOWNERS').content;
  for (const path of ['/.github/', '/conditions.json', '/scripts/', '/migrations/', '/CLAUDE.md', '/CHANGELOG.md', '/package.json', '/specs/support.ts']) {
    assert.match(owned, new RegExp(`^${path.replace(/[.*]/g, '\\$&')} @someone$`, 'm'));
  }
});

test('a new project merges its ordinary pull requests on its own, within the limits', async () => {
  const files = await readTemplate(VALUES);
  const { commands, maxLines, autoMerge } = readConditions(files.find((file) => file.path === 'conditions.json').content);
  assert.equal(autoMerge, true);
  assert.equal(maxLines, 400);
  assert.ok(commands.includes('npm run check'));
});

test('the workflows of a project call files that exist here, under the right names', async () => {
  const files = new Map((await readTemplate(VALUES)).map((file) => [file.path, file.content]));
  const own = (name) => files.get(`.github/workflows/${name}.yml`);
  const shared = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
  for (const name of ['gate', 'deploy']) {
    const called = await shared(own(name).match(/projects-management\/(\S+)@stable/)[1]);
    const inputs = [...own(name).split('\n    with:\n')[1].matchAll(/^ {6}(\w+):/gm)].map(([, input]) => input);
    assert.ok(inputs.length > 0, name);
    for (const input of inputs) assert.match(called, new RegExp(`^ {6}${input}:$`, 'm'), `${name}: ${input}`);
    for (const [, folder] of called.matchAll(/projects-management\/([\w-]+)@stable/g)) await shared(`${folder}/action.yml`);
  }
  // The approval of the owner reaches the gate through the name of its workflow: a typo would silence it.
  assert.ok(own('gate').includes(`workflows: [${own('approval').match(/^name: (\S+)$/m)[1]}]`));
});
