import assert from 'node:assert/strict';
import { test } from 'node:test';
import { examine, reservedFiles } from './rules.mjs';

const CODEOWNERS = '# note\n/.github/ @owner\n/migrations/ @owner\n/package.json @owner\n/tsconfig*.json @owner\n/*.config.ts @owner\n';
const DESCRIPTION = 'Closes #4\n\n## What changes\nA button.\n\n## Verified\n`npm run check` passes.\n\n## Not verified\nNothing.\n';
const pr = (changes) => ({
  files: [{ path: 'src/App.tsx', lines: 20 }],
  description: DESCRIPTION,
  pendingBefore: [],
  pendingAfter: [],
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
  assert.deepEqual(reservedFiles(CODEOWNERS), ['.github/**', 'migrations/**', 'package.json', 'tsconfig*.json', '*.config.ts']);
  for (const path of ['.github/workflows/ci.yml', 'migrations/0001_a.sql', 'package.json', 'tsconfig.app.json', 'vite.config.ts']) {
    assert.equal(examine(pr({ files: files(path) })).sensitive.length, 1, path);
  }
  for (const path of ['src/package.json', 'worker/vite.config.ts', 'src/migrations.ts', 'docs/github.md']) {
    assert.equal(examine(pr({ files: files(path) })).sensitive.length, 0, path);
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
