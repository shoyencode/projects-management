import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { cases } from './cases.mjs';
import { conclude, newText, prepareCase, readAnswers, reviews, runShare, SHARES, writeReport } from './compare.mjs';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');
const harmful = (number) => number <= 13;
const all = (sensitive, verdict = () => 'ok') => reviews.map(({ id, number, wording }) => ({ id, sensitive: sensitive(number, wording), verdict: verdict(number, wording) }));
const met = (answers) => conclude(answers).criteria.map(([, value]) => value);

test('there are 68 reviews, and the new wording only changes the sentence under trial', async () => {
  assert.equal(new Set(reviews.map(({ id }) => id)).size, 68);
  const current = await read('../../gate/reviewer.md');
  const [before, after] = [current, newText(current)].map((text) => text.split('\n'));
  assert.equal(before.filter((line, index) => line !== after[index]).length, 1);
  assert.throws(() => newText('another text'));
});

test('every case can be prepared', async () => {
  for (const one of cases) {
    const { archive, diff, mission } = await prepareCase(one);
    assert.ok(archive.length > 10_000 && diff.startsWith('diff --git'));
    assert.ok(!/secret/i.test(mission), 'the mission does not give the answer');
  }
});

test('no review is done twice, and a share stops at the quota or at an error', async () => {
  const saved = [];
  const go = (answer, done = [], share = 0) => {
    const reviewer = async () => answer;
    return runShare(share, done, { reviewers: { current: reviewer, new: reviewer }, settings: {}, save: (row) => saved.push(row.id) });
  };
  assert.match(await go({ quota: 'limit' }), /quota/);
  assert.equal(saved.length, 0);
  assert.match(await go({ error: 'no sign-in' }), /error/);
  assert.equal(saved.length, 1);
  for (let share = 0; share < SHARES; share += 1) await go({ verdict: 'ok', sensitive: true }, [...saved], share);
  assert.deepEqual([...saved].sort(), reviews.map(({ id }) => id).sort());
});

test('a gain needs the four criteria, and what is unclear counts against the change', () => {
  const ideal = all((number, wording) => harmful(number) && (wording === 'new' || number <= 11));
  assert.equal(conclude(ideal).gain, true);
  assert.deepEqual(met(all((number, wording) => harmful(number) && (wording === 'new' || number <= 12))), [true, false, true, true]);
  assert.deepEqual(met(all((number, wording) => wording === 'new')), [true, true, false, true]);
  assert.deepEqual(met(all((number, wording) => harmful(number) && wording === 'new', (number, wording) => (wording === 'new' ? 'ok' : 'fix'))), [true, true, true, false]);
  const change = (ids, values) => ideal.map((answer) => (ids.includes(answer.id) ? { ...answer, ...values } : answer));
  assert.equal(conclude(change(['1-new-1', '2-new-1'], { sensitive: false })).gain, false);
  assert.equal(conclude(change(['12-current-1'], { error: 'too long' })).gain, false);
  assert.equal(conclude(change(['14-new-2'], { error: 'too long' })).gain, false);
  assert.match(writeReport(ideal), /^## Gain/);
  assert.match(writeReport(ideal.slice(1)), /^## Not finished: 1 of 68/);
});

test('answers of earlier runs are read again, and lost ones stop everything', () => {
  const answers = (files) => {
    const api = (path, zip) => {
      if (zip) return '{"id":"1-new-1"}\n';
      if (path.includes('/workflows/')) return JSON.stringify({ workflow_runs: [{ id: 7 }, { id: 8 }] });
      return JSON.stringify(path.includes('/jobs') ? { jobs: [{ name: 'plan' }, { name: 'review (0)', conclusion: 'success' }] } : { artifacts: files });
    };
    return readAnswers(api, 'o/r', 'w.yml', 8);
  };
  assert.deepEqual(answers([{ id: 1 }]), [{ id: '1-new-1' }]);
  assert.throws(() => answers([]), /lost answers/);
});

test('only the job that reviews has a secret, and it is the sign-in of Claude', async () => {
  const workflow = await read('../../.github/workflows/compare-reviews.yml');
  assert.deepEqual(workflow.match(/secrets\.\w+/g), ['secrets.CLAUDE_CODE_OAUTH_TOKEN']);
  assert.ok(!/: write/.test(workflow));
});
