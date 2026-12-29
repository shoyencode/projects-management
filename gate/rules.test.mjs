import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readTemplate } from '../factory/template.mjs';
import { examine } from './rules.mjs';

const CODEOWNERS = '# note\n/.github/ @owner\n/migrations/ @owner\n/package.json @owner\n/tsconfig*.json @owner\n/*.config.ts @owner\n';
const DESCRIPTION = 'Closes #4\n\n## What changes\nA button.\n\n## Verified\n`npm run check` passes.\n\n## Not verified\nNothing.\n';
const pr = (changes) => ({
  files: [{ path: 'src/App.tsx', lines: 20 }],
  description: DESCRIPTION,
  pendingBefore: [],
  pendingAfter: [],
  testsBefore: [],
  tests: [],
  codeowners: CODEOWNERS,
  robot: false,
  maxLines: 400,
  ...changes,
});
const files = (...paths) => paths.map((path) => ({ path, lines: 10 }));

test('lets a small ordinary change through', () => {
  assert.deepEqual(examine(pr()), { refusals: [], sensitive: [] });
});

test('asks for the owner on reserved files, wherever the pattern points', () => {
  for (const path of ['.github/workflows/ci.yml', 'migrations/0001_a.sql', 'package.json', 'tsconfig.app.json', 'vite.config.ts']) {
    assert.equal(examine(pr({ files: files(path) })).sensitive.length, 1, path);
  }
  for (const path of ['src/package.json', 'worker/vite.config.ts', 'src/migrations.ts', 'docs/github.md', 'migrations-old/a.sql', 'packageXjson', 'package.json5', 'src/.a']) {
    assert.equal(examine(pr({ files: files(path) })).sensitive.length, 0, path);
  }
});

test('reserves hidden files and folders like the others, for every line of the template', async () => {
  const template = (await readTemplate({ name: 'a', description: 'a', owner: 'owner', outline: 'a' })).find(({ path }) => path === '.github/CODEOWNERS').content;
  const lines = template.split('\n').filter((line) => line && !line.startsWith('#'));
  assert.ok(lines.length > 10);
  for (const line of lines) {
    const pattern = line.split(' ')[0].slice(1);
    // A folder: its files, or a link in its place. Otherwise the file itself, or a folder of that name.
    const names = pattern.endsWith('/') ? [pattern.slice(0, -1)] : ['a', '.a', 'a\nb'].map((name) => pattern.replaceAll('*', name));
    const paths = names.flatMap((name) => [name, ...['a', '.a', '.a/b', 'a/.b', 'a\nb'].map((inside) => `${name}/${inside}`)]);
    for (const path of paths) assert.equal(examine(pr({ files: files(path), codeowners: line })).sensitive.length, 1, `${line}: ${path}`);
  }
});

test('asks for the owner on a large change, without counting the lock file', () => {
  assert.equal(examine(pr({ files: [{ path: 'src/a.ts', lines: 401 }] })).sensitive.length, 1);
  assert.equal(examine(pr({ files: [{ path: 'src/a.ts', lines: 400 }, { path: 'package-lock.json', lines: 9000 }] })).sensitive.length, 0);
});

test('refuses acceptance tests and code in the same pull request', () => {
  assert.match(examine(pr({ files: files('specs/a.spec.ts', 'src/App.tsx') })).refusals[0], /Make two of them/);
  assert.deepEqual(examine(pr({ files: files('specs/a.spec.ts', 'specs/pending.json', 'docs/PRODUCT.md'), pendingAfter: ['A'] })).refusals, []);
});

test('treats every file of specs/ but the waiting list as a test, which waits for the owner unless it is a *.spec.ts', () => {
  // The first two are loaded in place of support.ts and pending.json, the others by the tests themselves or by Playwright.
  for (const path of ['specs/support.js', 'specs/pending.json.ts', 'specs/films.ts', 'specs/tsconfig.json', 'specs/node_modules/a/index.js', 'specs/home.spec.js']) {
    for (const code of ['src/App.tsx', 'worker/api.ts', 'package.json']) assert.match(examine(pr({ files: files(path, code) })).refusals[0], /Make two of them/, path);
    assert.deepEqual(examine(pr({ files: files(path, 'specs/a.spec.ts') })), { refusals: [], sensitive: [`reserved files (${path})`] });
  }
  const ordinary = [['specs/a.spec.ts', 'specs/pending.json', 'docs/DECISIONS.md'], ['src/App.tsx', 'specs/pending.json']];
  for (const paths of ordinary) assert.deepEqual(examine(pr({ files: files(...paths) })), { refusals: [], sensitive: [] });
});

test('asks for the owner when the outline or the rules of the agents change, in every project', async () => {
  const codeowners = (await readTemplate({ name: 'a', description: 'a', owner: 'owner', outline: 'a' })).find(({ path }) => path === '.github/CODEOWNERS').content;
  const waits = (path) => examine(pr({ files: files(path), codeowners })).sensitive.length > 0;
  for (const path of ['docs/PRODUCT.md', 'CLAUDE.md', 'src/CLAUDE.md', 'src/pages/CLAUDE.local.md', 'AGENTS.md', 'worker/agents.md', 'src/.claude/skills/a/SKILL.md', 'src/.claude']) assert.ok(waits(path), path);
  for (const path of ['docs/LEARNINGS.md', 'docs/DECISIONS.md', 'README.md', 'src/PRODUCT.md', 'src/claude.ts', 'docs/ABOUT-CLAUDE.md', 'specs/home.spec.ts', 'specs/pending.json']) assert.ok(!waits(path), path);
});

test('asks for the owner when an acceptance test is gone, not when one is added, changed or moved', () => {
  const home = "import { test } from './support';\ntest('Shows', async () => {});\n\ntest(\"Says it's empty\", async () => {});\n";
  const examined = (after, before = { 'specs/home.spec.ts': home }) => {
    const [testsBefore, tests] = [before, after].map((side) => Object.entries(side).map(([path, content]) => ({ path, content })));
    return examine(pr({ files: files('specs/home.spec.ts'), testsBefore, tests })).sensitive;
  };
  const gone = {
    'file deleted': {},
    'moved where Playwright does not look': { 'specs/node_modules/home.spec.ts': home },
    'kept under a name that is not run': { 'specs/home.ts': home },
    'one test deleted': { 'specs/home.spec.ts': home.replace(/test\("Says.*/, '') },
    'one test in a comment': { 'specs/home.spec.ts': home.replace('test("', '// test("') },
    'one test in a long comment': { 'specs/home.spec.ts': home.replace('test("', '/*\ntest("').concat('*/') },
    'one test skipped': { 'specs/home.spec.ts': home.replace('test("', 'test.skip("') },
    'one test replaced': { 'specs/home.spec.ts': home.replace("Says it's empty", 'Something else') },
  };
  for (const [name, after] of Object.entries(gone)) assert.match(examined(after).join(), /^acceptance test deleted or renamed \("/, name);
  assert.deepEqual(examined({}), ['acceptance test deleted or renamed ("Shows" and 1 more)']);

  const kept = {
    'nothing changed': { 'specs/home.spec.ts': home },
    'one test added': { 'specs/home.spec.ts': `${home}test('New', async () => {});\n` },
    'one test changed': { 'specs/home.spec.ts': home.replace('{}', "{ await page.goto('https://a.b/'); }") },
    'another way to write the same title': { 'specs/home.spec.ts': home.replace(`"Says it's empty"`, "\n  'Says it\\'s empty'") },
    'moved to files that run': { 'specs/a/home.spec.ts': home.replace(/test\("Says.*/, ''), 'specs/empty.spec.ts': home.replace(/test\('Shows.*/, '') },
  };
  for (const [name, after] of Object.entries(kept)) assert.deepEqual(examined(after), [], name);

  // Before the reserved files, whose names could push it out of the status of GitHub.
  const both = examine(pr({ files: files('specs/support.ts'), testsBefore: [{ path: 'specs/home.spec.ts', content: home }] })).sensitive;
  assert.deepEqual(both.map((reason) => reason.split(' ')[0]), ['acceptance', 'reserved']);

  // The same title in two files makes two tests. A title that is not written out is known by its name, or by its file.
  assert.equal(examined({ 'specs/a.spec.ts': home }, { 'specs/a.spec.ts': home, 'specs/b.spec.ts': home }).length, 1);
  for (const content of ['for (const title of titles) test(title, async () => {});', "import { test as it } from './support';\nit('Shows', async () => {});"]) {
    assert.equal(examined({}, { 'specs/a.spec.ts': content }).length, 1, content);
    assert.deepEqual(examined({ 'specs/a.spec.ts': content }, { 'specs/a.spec.ts': content }), [], content);
  }
});

test('refuses an acceptance test that uses a file from outside specs/, which could change along with the code', () => {
  const refusals = (content, path = 'specs/a.spec.ts') => examine(pr({ tests: [{ path, content }] })).refusals;
  for (const content of [
    "import { title } from '../docs/home';",
    "// @ts-ignore\nimport '../src/title.js';",
    'const { title } = await import(`../src/${name}`);',
    "import title from './../src/title';",
    "import root from '..';",
    "const file = '../docs/title.txt';",
    "readFileSync(new URL('../docs/title.txt', import.meta.url));",
    "import app from '../app.json.ts';",
  ]) assert.match(refusals(content)[0], /only use packages/, content);
  assert.equal(refusals("import '../../docs/home';", 'specs/pages/films.ts').length, 1);

  for (const content of [
    "import app from '../app.json' with { type: 'json' };",
    "import { test } from './support';\nimport AxeBuilder from '@axe-core/playwright';",
    "page.getByText('Name').locator('..').locator('../..');",
    "await expect(page.getByText('...')).toBeVisible();",
  ]) assert.deepEqual(refusals(content), [], content);
  assert.deepEqual(refusals("import '../support';\nimport '../../app.json';", 'specs/pages/a.spec.ts'), []);

  assert.match(examine(pr({ tests: [{ path: 'specs/a.spec.ts' }] })).refusals[0], /not a link/);
});

test('lets code shorten the waiting list, never extend it', () => {
  const code = files('src/App.tsx', 'specs/pending.json');
  assert.deepEqual(examine(pr({ files: code, pendingBefore: ['A', 'B'], pendingAfter: ['B'] })).refusals, []);
  assert.match(examine(pr({ files: code, pendingBefore: ['A'], pendingAfter: ['A', 'B'] })).refusals[0], /Added: B\./);
});

test('refuses a description without a mission or an honest report', () => {
  assert.match(examine(pr({ description: DESCRIPTION.replace('Closes #4', '') })).refusals[0], /names no mission/);
  assert.match(examine(pr({ description: DESCRIPTION.replace('Nothing.', '<!-- to fill in -->') })).refusals[0], /Not verified/);
  assert.equal(examine(pr({ description: '' })).refusals.length, 3);
  assert.deepEqual(examine(pr({ description: '', robot: true })).refusals, []);
});
