import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { readAnswer, removeLinks } from './review.mjs';

const output = (fields) => JSON.stringify({ type: 'result', subtype: 'success', is_error: false, ...fields });
const problem = { file: 'a.ts', line: 1, problem: 'p', proof: 'q', fix: 'f' };

test('reads a verdict', () => {
  const answer = { verdict: 'ok', problems: [], sensitive: false, reason: '', summary: 'A button.' };
  assert.deepEqual(readAnswer(output({ structured_output: answer })), answer);
});

test('trusts the list of problems over the verdict', () => {
  const answer = { verdict: 'ok', problems: [problem], sensitive: false, reason: '', summary: '' };
  assert.equal(readAnswer(output({ structured_output: answer })).verdict, 'fix');
});

test('tells a used-up quota from a failure', () => {
  assert.ok(readAnswer(output({ is_error: true, result: "You've hit your session limit · resets 3pm" })).quota);
  assert.ok(readAnswer(output({ is_error: true, result: 'API Error: Request rejected (429)' })).quota);
  assert.equal(readAnswer(output({ is_error: true, result: 'Failed to authenticate. API Error: 401' })).error, 'Failed to authenticate. API Error: 401');
});

test('removes links that lead out of the reviewed code', { skip: process.platform === 'win32' }, async () => {
  const folder = await mkdtemp(join(tmpdir(), 'links-'));
  await mkdir(join(folder, 'src'));
  await writeFile(join(folder, 'src/a.ts'), '');
  await symlink('/proc/self/environ', join(folder, 'src/trap'));
  await symlink('/etc', join(folder, 'folder'));
  await removeLinks(folder);
  assert.deepEqual((await readdir(folder, { recursive: true })).sort(), ['src', 'src/a.ts']);
});

test('never invents a verdict', () => {
  assert.ok(readAnswer('', 'npm error').error);
  assert.ok(readAnswer(output({ result: 'I refuse' })).error);
});
