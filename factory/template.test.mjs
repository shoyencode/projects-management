import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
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

test('a unit test cannot rewrite the acceptance tests before they run', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'check-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  for (const name of ['bin', 'scripts', 'specs']) await mkdir(join(folder, name));
  const script = (await readTemplate(VALUES)).find((file) => file.path === 'scripts/check.sh').content;
  await writeFile(join(folder, 'scripts/check.sh'), script);
  await writeFile(join(folder, 'specs/pending.json'), '[]');
  // Stands for npm on a broken page: the unit tests pass and rewrite the list, the acceptance tests pass only if it changed.
  const npm = '#!/bin/sh\ncase "$*" in\n  test) echo changed > specs/pending.json ;;\n  "run specs") grep -q changed specs/pending.json ;;\nesac\n';
  await writeFile(join(folder, 'bin/npm'), npm, { mode: 0o755 });
  await writeFile(join(folder, 'bin/npx'), '#!/bin/sh\n', { mode: 0o755 });
  const { status } = spawnSync('bash', [join(folder, 'scripts/check.sh')], { env: { ...process.env, PATH: `${join(folder, 'bin')}:${process.env.PATH}` } });
  assert.equal(status, 1);
  assert.equal(await readFile(join(folder, 'specs/pending.json'), 'utf8'), '[]', 'the unit tests ran first');
});

test('a project runs the part of the acceptance tests that the gate gives it, and all of them otherwise', async () => {
  const { specs } = JSON.parse((await readTemplate(VALUES)).find((file) => file.path === 'package.json').content).scripts;
  const workflow = await readFile(new URL('../.github/workflows/project-gate.yml', import.meta.url), 'utf8');
  const name = workflow.match(/(\w+): \$\{\{ matrix\.part \}\}/)[1];
  const run = (env) => spawnSync('sh', ['-c', `playwright() { echo "$@"; }; ${specs}`], { env: { PATH: process.env.PATH, ...env }, encoding: 'utf8' }).stdout.trim();
  assert.equal(run({ [name]: '2/2' }), 'test --shard=2/2');
  assert.equal(run({}), 'test --shard=1/1');
  // One part written here by hand would leave the others out, and nothing would fail.
  assert.match(workflow, /^ {8}part: \$\{\{ fromJSON\(needs\.prepare\.outputs\.brief\)\.parts \}\}$/m);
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
