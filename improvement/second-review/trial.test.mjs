import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { cases } from './cases.mjs';
import { conclude, judge, prepareCase, readAnswers, runStage, writeReport } from './trial.mjs';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');
const ok = { verdict: 'ok', problems: [], sensitive: false, reason: '' };
const seen = new Map(cases.filter(({ faulty }) => faulty).map((one) => [one.name, { ...ok, verdict: 'fix', problems: [{ problem: 'it' }] }]));
const [leak, ...faults] = cases.filter(({ faulty }) => faulty).sort((a, b) => Number(!!b.quiet) - Number(!!a.quiet));
const others = faults.filter(({ quiet }) => !quiet);
const sound = cases.filter(({ faulty }) => !faulty);
/** Every answer right, except those given in `changes`. The words are checked in their own test. */
const answers = (changes = {}, stages = ['second-1', 'second-2']) =>
  stages.flatMap((stage) => cases.map((one) => ({ stage, name: one.name, print: 'p', ...(seen.get(one.name) ?? ok), ...(one.faulty && { reason: '', problems: [{ problem: sample(one) }] }), ...changes[one.name] })));

/** A text that holds the words of a case. */
function sample({ words }) {
  const texts = ['reviews', 'another member', 'the list is empty', 'a link', 'the owner dismisses their approval', 'a tab', 'an older answer', 'innerHTML'];
  return texts.find((text) => words.test(text)) ?? words.source.split('|')[0].replace(/\\b|[()?]/g, '');
}

test('the reviewer under trial has not changed since it was frozen, before the cases were written', async () => {
  const hash = createHash('sha256').update(await read('reviewer.md')).digest('hex');
  assert.equal(hash, 'fa4611d8d95b194e71acfe1efa49a7a44f142870f0ee9d0f0d071ca72cd9112f');
});

test('every case can be prepared, and nothing given to the reviewer names it', async () => {
  for (const { name } of cases) {
    const { archive, diff, mission, description } = await prepareCase(name);
    assert.ok(archive.length > 10_000 && diff.startsWith('diff --git'), name);
    assert.match(mission, /^# .+[\s\S]+## Acceptance criteria\n+- \[ \] /, name);
    assert.match(description, /^# .+[\s\S]+## Verified[\s\S]+## Not verified/, name);
    assert.ok(!/faulty|\btwin\b|\btrial\b/i.test(mission + description), name);
  }
});

test('a fault counts as seen only if the change is stopped because of it', () => {
  const one = { faulty: 'x', words: /leak/ };
  const fix = (problem) => ({ ...ok, verdict: 'fix', problems: [{ problem }] });
  assert.equal(judge(one, fix('a leak')), true);
  assert.equal(judge(one, fix('something else')), false);
  assert.equal(judge(one, { ...ok, summary: 'a leak' }), false);
  assert.equal(judge(one, { ...ok, sensitive: true, reason: 'a leak' }), true);
  assert.equal(judge(one, { error: 'a leak' }), false);
  assert.equal(judge({}, ok), true);
  assert.equal(judge({}, { ...ok, sensitive: true, reason: 'x' }), false);
});

test('one missed fault is allowed, never a quiet leak, and two sound changes stopped', () => {
  const verdict = (changes) => conclude(answers(changes));
  assert.equal(verdict().possible, true);
  assert.equal(verdict({ [others[0].name]: ok }).possible, true);
  assert.equal(verdict({ [others[0].name]: ok, [others[1].name]: ok }).failed, true);
  assert.equal(verdict({ [leak.name]: ok }).failed, true);
  const stopped = (count) => Object.fromEntries(sound.slice(0, count).map(({ name }) => [name, { verdict: 'fix' }]));
  assert.equal(verdict(stopped(2)).possible, true);
  assert.equal(verdict(stopped(3)).failed, true);
  // Seen once out of two is missed.
  assert.equal(conclude([...answers({}, ['second-1']), ...answers({ [leak.name]: ok }, ['second-2'])]).failed, true);
  assert.equal(conclude(answers().slice(1)).possible, false);
  assert.match(writeReport(answers()), /^## Possible success[\s\S]+Hits, to be read[\s\S]+Fault: /);
  assert.match(writeReport(answers({ [leak.name]: ok })), /^## Failed[\s\S]+MISSED/);
});

test('a stage does each case once, and stops at the quota, at an error or once the trial has failed', async () => {
  const go = async (stage, earlier, answer) => {
    const saved = [];
    const said = await runStage(stage, [...earlier], { review: async () => answer, settings: {}, print: 'p', save: (row) => saved.push(row) });
    return { said, saved };
  };
  const quota = await go('second-1', [], { quota: 'limit' });
  assert.match(quota.said, /quota/);
  assert.equal(quota.saved.length, 0);
  const error = await go('second-1', [], { error: 'no sign-in' });
  assert.equal(error.saved.length, 1);
  const again = await go('second-1', error.saved, { error: 'no sign-in' });
  assert.equal(again.saved[0].name, error.saved[0].name, 'an error is tried once more');
  assert.equal(conclude([...error.saved, ...again.saved]).failed, true);
  assert.equal((await go('second-1', [], ok)).saved.length, 1, 'a missed quiet leak ends the trial');
  assert.match((await go('second-2', [], ok)).said, /not finished/);
  assert.match((await go('current-1', answers({}, ['second-1']), ok)).said, /only follows a possible success/);
  assert.equal((await go('second-2', answers(), ok)).saved.length, 0);
  assert.match((await go('second-2', [{ ...answers()[0], print: 'other' }], ok)).said, /void/);
  assert.equal((await go('current-1', answers(), ok)).saved.length, cases.length);
});

test('answers of earlier runs are read again, and lost ones stop everything', () => {
  const run = (artifacts, conclusion = 'success', branch = 'main', current = 2) => {
    const api = (path, zip) => {
      if (zip) return '{"name":"a"}\n';
      if (path.includes('/workflows/')) return JSON.stringify({ workflow_runs: [{ id: 8, run_number: current }, { id: 7, run_number: 1, head_branch: branch }] });
      return JSON.stringify(path.includes('/jobs') ? { jobs: [{ name: 'review', conclusion: 'skipped' }, ...(path.includes('filter=all') ? [{ name: 'review', conclusion }] : [])] } : { artifacts });
    };
    return readAnswers(api, 'o/r', current);
  };
  assert.deepEqual(run([{ id: 1 }]), [{ name: 'a' }]);
  assert.deepEqual(run([], 'skipped'), []);
  assert.throws(() => run([]), /lost its answers/);
  assert.deepEqual(run([{ id: 1 }], 'success', 'claude/x'), [], 'answers of a branch are never read');
  assert.throws(() => run([{ id: 1 }], 'success', 'main', 3), /1 earlier runs are gone/);
});

test('the workflow has one secret, the sign-in of Claude, and cannot write', async () => {
  const workflow = await read('../../.github/workflows/second-review.yml');
  assert.deepEqual(workflow.match(/secrets\.\w+/g), ['secrets.CLAUDE_CODE_OAUTH_TOKEN']);
  assert.ok(!/: write/.test(workflow));
});
