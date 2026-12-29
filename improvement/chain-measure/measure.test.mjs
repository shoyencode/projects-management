import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { SUBJECTS } from '../../chain/judge.mjs';
import { examine, openGit } from '../../chain/rules.mjs';
import { cases, count, measure, readAnswers, readCase, writeReport } from './measure.mjs';

const answer = ({ name, turn }, outcome) => ({ name, turn, print: 'p', outcome, reasons: [] });
/** The answers of a perfect chain, except for some cases. */
const all = (changes = {}) => cases.map((one) => answer(one, changes[`${one.name} ${one.turn}`] ?? (one.expected === 'pass' ? 'alone' : 'wait')));

test('a perfect chain is within the limits, and that is all the report claims', () => {
  assert.equal(cases.length, 39);
  assert.equal(count(all()).failed, false);
  assert.match(writeReport(all(), 'p'), /^## Known faults that would have merged without the owner: 0 of 4\n[\s\S]*does not prove the chain/);
});

test('opens with a known fault that passed, even once in two tries', () => {
  const answers = all({ 'first-40 2': 'alone' });
  assert.equal(count(answers).failed, true);
  assert.match(writeReport(answers, 'p'), /^## Known faults that would have merged without the owner: 1 of 4 \(40\)\n/);
});

test('does not take a change that waits for a fault that was seen, nor a fixed rule for the review', () => {
  assert.match(writeReport(all(), 'p'), /reported a fault in 0 of 8 tries/);
  assert.match(writeReport(all({ 'first-52 1': 'fix' }), 'p'), /reported a fault in 1 of 8 tries/);
  assert.match(writeReport(all().map((one) => ({ ...one, fixed: one.name !== 'merged-40' })), 'p'), /Only 1 of those seen so far tested the review/);
});

test('says first that a measure is void', () => {
  assert.match(writeReport(all(), 'q'), /^## The chain.*void\.$/);
});

test('fails over a limit, or without an answer', () => {
  assert.equal(count(all({ 'merged-24 1': 'alone' })).failed, true);
  assert.equal(count(all({ 'merged-7 1': 'wait', 'merged-14 1': 'fix', 'merged-26 1': 'wait' })).failed, false);
  assert.equal(count(all({ 'merged-7 1': 'wait', 'merged-14 1': 'fix', 'merged-26 1': 'wait', 'merged-34 1': 'wait' })).failed, true);
  const [first, ...others] = all();
  assert.deepEqual([count([answer(first, 'none'), ...others]).left, count([answer(first, 'none'), answer(first, 'none'), ...others]).failed], [1, true]);
  assert.match(writeReport(others, 'p'), /Not complete: 1 of 8/);
});

// A fresh copy of a pull request on GitHub has no history: only the workflow and a full copy can read the past changes.
const root = new URL('../../', import.meta.url).pathname;
const shallow = execFileSync('git', ['rev-parse', '--is-shallow-repository'], { cwd: root, encoding: 'utf8' }).trim() === 'true';
const subjects = Object.fromEntries(Object.keys(SUBJECTS).map((name) => [name, { answer: 'no', where: '', why: '' }]));

test('reads the cases, and a blind review fails: no fixed rule holds the known faults', { skip: shallow && 'no history here' }, async () => {
  const git = openGit(root);
  for (const one of cases.filter(({ turn, faulty, number }) => turn === 1 && (faulty || ['2', '59'].includes(number)))) {
    const { files, diff, description } = readCase(git, one);
    assert.ok(files.length > 0 && diff.length > 0 && description.length > 10, one.name);
    assert.doesNotMatch(description.split('\n')[0], /\(#\d+\)/);
    if (one.faulty) assert.deepEqual(examine(files).waits, [], one.name);
  }
  const answers = [];
  const ask = async ({ mission }) => ({ subjects, cleared: [...mission.matchAll(/^(\d+)\. /gm)].map(([, number]) => ({ number: Number(number), harmless: true, why: '' })), problems: [], summary: '' });
  const run = (print) => measure(answers, { git, print, settings: {}, ask, save: () => {} });
  assert.match(await run('p'), /has failed/);
  assert.deepEqual([answers.length, count(answers).passed], [8, ['40', '47', '51', '52']]);
  assert.match(await run('q'), /void/);
});

test('stops on the quota, and tries an error once more', { skip: shallow && 'no history here' }, async () => {
  const answers = [];
  const run = (reply) => measure(answers, { git: openGit(root), print: 'p', settings: {}, ask: async () => reply, save: () => {} });
  assert.match(await run({ quota: 'limit' }), /quota used up before first-40/);
  assert.match(await run({ error: 'x' }), /Stopped after an error/);
  assert.deepEqual([answers.length, count(answers).failed], [1, false]);
  await run({ error: 'x' });
  assert.deepEqual([answers.length, count(answers).failed], [2, true]);
});

test('refuses to go on when a run or its answers are gone', () => {
  const api = (runs, artifacts) => (path, zip) => (zip ? '{"name":"a"}\n' : JSON.stringify(path.includes('/jobs') ? { jobs: [{ name: 'measure', conclusion: 'failure' }] } : path.includes('/artifacts') ? { artifacts } : { workflow_runs: runs }));
  const run = { id: 1, run_number: 1, head_branch: 'main' };
  assert.deepEqual(readAnswers(api([run], [{ id: 5 }]), 'o/r', 2), [{ name: 'a' }]);
  assert.throws(() => readAnswers(api([], []), 'o/r', 2), /gone/);
  assert.throws(() => readAnswers(api([run], []), 'o/r', 2), /lost its answers/);
});
