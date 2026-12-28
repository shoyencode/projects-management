import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { readConditions } from './conditions.mjs';

const VALID = { commands: ['npm run check'], maxLines: 400, maxReviews: 3, autoMerge: false };

test('reads the conditions every new project starts with', async () => {
  const text = await readFile(new URL('../template/conditions.json', import.meta.url), 'utf8');
  assert.equal(readConditions(text).autoMerge, false);
  assert.deepEqual(readConditions(JSON.stringify(VALID)), VALID);
});

test('never takes missing or unclear conditions for a success', () => {
  for (const text of ['', '{', '[]', '{}', 'null']) assert.throws(() => readConditions(text), /conditions\.json|null/);
  for (const mistake of [{ commands: [] }, { commands: [' '] }, { commands: 'npm test' }, { maxLines: 0 }, { maxReviews: '3' }, { autoMerge: 'yes' }]) {
    assert.throws(() => readConditions(JSON.stringify({ ...VALID, ...mistake })), /conditions\.json/, JSON.stringify(mistake));
  }
});
