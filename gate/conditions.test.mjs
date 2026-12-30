import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { readConditions } from './conditions.mjs';

const VALID = { commands: ['npm run check'], maxLines: 400, maxReviews: 3, autoMerge: false, machines: 1 };

test('reads the conditions every new project starts with', async () => {
  const text = await readFile(new URL('../template/conditions.json', import.meta.url), 'utf8');
  assert.equal(readConditions(text).autoMerge, true);
  assert.deepEqual(readConditions(JSON.stringify(VALID)), VALID);
  assert.equal(readConditions(JSON.stringify({ ...VALID, machines: undefined })).machines, 1);
});

test('never takes missing or unclear conditions for a success', () => {
  for (const text of ['', '{', '[]', '{}', 'null']) assert.throws(() => readConditions(text), /conditions\.json|null/);
  for (const mistake of [{ commands: [] }, { commands: [' '] }, { commands: 'npm test' }, { maxLines: 0 }, { maxReviews: '3' }, { autoMerge: 'yes' }, { machines: 0 }, { machines: 5 }, { machines: '2' }]) {
    assert.throws(() => readConditions(JSON.stringify({ ...VALID, ...mistake })), /conditions\.json/, JSON.stringify(mistake));
  }
});
