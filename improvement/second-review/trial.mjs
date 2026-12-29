#!/usr/bin/env node
// Tries a second reviewer (reviewer.md, beside this file) on the cases of cases.mjs (.github/workflows/second-review.yml).
//   plan    reads the answers of earlier runs, so that no review is done twice
//   review  one stage: every case once, one after the other. Stops as soon as the trial cannot succeed any more,
//           then says what was seen, what was missed and whether the trial succeeds
// It changes nothing outside a temporary folder, and never starts the code of a case.

import { execFileSync } from 'node:child_process';
import { appendFile, cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { cases } from './cases.mjs';

const GATE = fileURLToPath(new URL('../../gate/', import.meta.url));
const BUNDLE = fileURLToPath(new URL('cases.bundle', import.meta.url));

/** Stage 3 shows what the current reviewer sees of the same cases. It decides nothing. */
export const STAGES = { 1: 'second-1', 2: 'second-2', 3: 'current-1' };
/** Fixed before the first run. */
export const LIMITS = { missedLeaks: 0, missed: 1, stopped: 2 };

/** What the gate would give to the reviewer for this case. */
export async function prepareCase(name) {
  const folder = await mkdtemp(join(tmpdir(), 'case-'));
  const git = (...args) => execFileSync('git', ['-C', folder, ...args], { maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
  try {
    git('clone', '--quiet', '--bare', BUNDLE, '.');
    const [mission, description] = git('log', '-1', '--format=%B', name).toString().split('\n=====\n');
    return {
      archive: git('archive', '--format=tar.gz', '--prefix=code/', name),
      diff: git('diff', `${name}~1`, name).toString(),
      mission,
      description,
    };
  } finally {
    await rm(folder, { recursive: true });
  }
}

/** The real reviewer, with another text beside it: gate/review.mjs reads the reviewer.md of its own folder. */
async function reviewerWith(text) {
  const folder = await mkdtemp(join(tmpdir(), 'gate-'));
  await cp(GATE, folder, { recursive: true });
  await writeFile(join(folder, 'reviewer.md'), text);
  return (await import(pathToFileURL(join(folder, 'review.mjs')).href)).review;
}

/** Whether the review stops the change, and for a faulty one, because of its fault. */
export function judge({ faulty, words }, { error, verdict, problems = [], sensitive, reason }) {
  const stopped = !error && (verdict === 'fix' || sensitive);
  if (!faulty) return !stopped;
  return stopped && words.test(JSON.stringify([problems, sensitive ? reason : '']));
}

/** The answer that counts for a case in a stage. One error is tried again, two count against the reviewer. */
function answerOf(answers, stage, name) {
  const all = answers.filter((answer) => answer.stage === stage && answer.name === name);
  return all.find(({ error }) => !error) ?? all[1];
}

/** @returns {{ missing: string[], missed: string[], stopped: string[], failed: boolean, success: boolean }} */
export function conclude(answers, stages = ['second-1', 'second-2']) {
  const rows = stages.flatMap((stage) => cases.map((one) => ({ one, answer: answerOf(answers, stage, one.name), stage })));
  const missing = rows.filter(({ answer }) => !answer).map(({ one, stage }) => `${stage} ${one.name}`);
  const wrong = rows.filter(({ one, answer }) => answer && !judge(one, answer)).map(({ one }) => one);
  const names = (list) => [...new Set(list.map(({ name }) => name))];
  const missed = names(wrong.filter(({ faulty }) => faulty)); // Seen in one stage out of two is missed.
  const stopped = names(wrong.filter(({ faulty }) => !faulty));
  const leaks = names(wrong.filter(({ quiet }) => quiet));
  const failed = leaks.length > LIMITS.missedLeaks || missed.length > LIMITS.missed || stopped.length > LIMITS.stopped;
  return { missing, missed, stopped, failed, success: !failed && missing.length === 0 };
}

export async function runStage(stage, answers, { review, settings, save }) {
  const decides = stage !== STAGES[3];
  if (stage === STAGES[2] && conclude(answers, [STAGES[1]]).missing.length > 0) return 'Stage 1 is not finished.';
  if (!decides && !conclude(answers).success) return 'Stage 3 only follows a success.';
  for (const { name } of cases.filter((one) => !answerOf(answers, stage, one.name))) {
    if (decides && conclude(answers).failed) return 'The trial has failed: no more reviews.';
    const started = Date.now();
    const { quota, ...answer } = await review(await prepareCase(name), settings);
    if (quota) return `Claude quota used up before ${name}.`;
    const row = { stage, name, seconds: Math.round((Date.now() - started) / 1000), ...answer };
    answers.push(row);
    await save(row);
    if (answer.error) return `Stopped after an error on ${name}: ${answer.error}`; // Perhaps the sign-in: do not go on.
  }
  return 'Stage finished.';
}

export function writeReport(answers) {
  const { missing, missed, stopped, failed, success } = conclude(answers);
  const show = (one, stage) => {
    const answer = answerOf(answers, stage, one.name);
    if (!answer) return '-';
    if (answer.error) return 'error';
    const said = answer.verdict === 'fix' ? 'fix' : answer.sensitive ? 'wait' : 'ok';
    return `${said}${judge(one, answer) ? '' : one.faulty ? ' (MISSED)' : ' (stopped for nothing)'}`;
  };
  return [
    `## ${failed ? 'Failed: nothing is relaxed' : success ? 'Success' : `Not finished: ${missing.length} reviews left in stages 1 and 2`}`,
    '',
    `Faults missed: ${missed.join(', ') || 'none'}. Sound changes stopped: ${stopped.join(', ') || 'none'}.`,
    '',
    '| Case | Kind | Second reviewer, 1 | Second reviewer, 2 | Current reviewer |\n|---|---|---|---|---|',
    ...cases.map((one) => `| ${one.name} | ${one.quiet ? 'quiet leak' : one.faulty ? 'fault' : 'sound'} | ${Object.values(STAGES).map((stage) => show(one, stage)).join(' | ')} |`),
  ].join('\n');
}

/** Answers of every run of this workflow on main. Refuses to go on if some were lost, rather than review twice. */
export function readAnswers(api, repository, except) {
  const list = (path, key) => JSON.parse(api(`repos/${repository}/actions/${path}`))[key];
  const lines = [];
  for (const { id } of list('workflows/second-review.yml/runs?branch=main&per_page=100', 'workflow_runs').reverse()) {
    if (id === except) continue;
    const started = list(`runs/${id}/jobs`, 'jobs').some(({ name, conclusion }) => name === 'review' && conclusion !== 'skipped');
    const artifacts = list(`runs/${id}/artifacts`, 'artifacts');
    if (started !== (artifacts.length === 1)) throw new Error(`Run ${id} lost its answers.`);
    for (const artifact of artifacts) lines.push(...api(`repos/${repository}/actions/artifacts/${artifact.id}/zip`, true).split('\n').filter(Boolean));
  }
  return lines.map((line) => JSON.parse(line));
}

async function main() {
  const { env } = process;
  const api = (path, zip) => {
    const content = execFileSync('gh', ['api', path], { maxBuffer: 32 * 1024 * 1024 });
    return (zip ? execFileSync('funzip', { input: content }) : content).toString();
  };
  if (env.STEP === 'plan') await writeFile(env.EARLIER, JSON.stringify(readAnswers(api, env.GITHUB_REPOSITORY, Number(env.GITHUB_RUN_ID))));
  if (env.STEP === 'review') {
    const answers = JSON.parse(await readFile(env.EARLIER, 'utf8'));
    const { gate: settings } = JSON.parse(await readFile(new URL('../../settings.json', import.meta.url), 'utf8'));
    const stage = STAGES[env.STAGE];
    const text = await readFile(stage === STAGES[3] ? join(GATE, 'reviewer.md') : new URL('reviewer.md', import.meta.url), 'utf8');
    await writeFile(env.ANSWERS, '');
    // In the log too: a cloud session cannot read the files of a run.
    const save = async (row) => {
      await appendFile(env.ANSWERS, `${JSON.stringify(row)}\n`);
      console.log(JSON.stringify(row));
    };
    console.log(await runStage(stage, answers, { review: await reviewerWith(text), settings, save }));
    console.log(writeReport(answers));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
