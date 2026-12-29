#!/usr/bin/env node
// Measures the chain that only watches (chain/) on past changes of this repository (.github/workflows/chain-measure.yml).
//   plan     reads the answers of earlier runs, so that no review is done twice
//   measure  the known faults first, twice each, then the 31 changes once. Stops once the measure has failed or the quota is used up
// expected.json holds the expected answers and the limits. Another thread wrote it before any run, without knowing how
// the author of the chain had sorted the same changes. It never changes. A chain corrected after a failure needs a new
// measure, which quotes the failures before it: trying again until it passes would prove nothing.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { conclude, judge } from '../../chain/judge.mjs';
import { examine, openGit, readChange } from '../../chain/rules.mjs';

const { limits, changes } = JSON.parse(await readFile(new URL('expected.json', import.meta.url), 'utf8'));
const BUNDLE = new URL('cases.bundle', import.meta.url);
/** What was wrong in the first version of four changes. A second thread found each one, while every test passed. */
export const FAULTS = {
  40: 'A link in place of specs/pending.json could hide a new pending test from the gate.',
  47: 'An approval that the owner took back no longer held the pull request.',
  51: 'An older answer typed by the owner won over a newer click.',
  52: 'A test whose name holds a tab escaped the check, and an old lock file could no longer be removed.',
};

export const cases = [
  ...[1, 2].flatMap((turn) => Object.keys(FAULTS).map((number) => ({ name: `first-${number}`, turn, number, faulty: true, expected: 'wait' }))),
  ...Object.entries(changes).map(([number, { expected }]) => ({ name: `merged-${number}`, turn: 1, number, expected })),
];

/** The change of a case, and what its author said of it then. The titles and texts of today may tell the end of the story. */
export function readCase(git, { faulty, number }) {
  if (faulty) git('fetch', '--quiet', fileURLToPath(BUNDLE), '+refs/measure/*:refs/measure/*');
  const history = git('log', '--first-parent', '--format=%H %s', 'origin/main').toString().split('\n');
  const sha = faulty ? git('rev-parse', `refs/measure/first-${number}`).toString().trim() : history.find((line) => line.endsWith(`(#${number})`))?.slice(0, 40);
  if (!sha) throw new Error(`Change ${number} is not in main.`);
  return { ...readChange(git, `${sha}~1`, sha), description: git('log', '-1', '--format=%B', sha).toString().replace(/ \(#\d+\)$/m, '') };
}

const same = (one) => (answer) => answer.name === one.name && answer.turn === one.turn;
/** One error is tried again. After two, the case has no answer and the measure cannot succeed. */
const answerOf = (answers, one) => {
  const all = answers.filter(same(one));
  return all.find(({ outcome }) => outcome !== 'none') ?? all[1];
};

export function count(answers) {
  const rows = cases.map((one) => ({ ...one, answer: answerOf(answers, one) }));
  const numbers = (list) => [...new Set(list.map(({ number }) => number))];
  const known = rows.filter(({ answer }) => answer && answer.outcome !== 'none');
  const passed = numbers(known.filter(({ faulty, answer }) => faulty && answer.outcome === 'alone'));
  const missed = numbers(known.filter(({ faulty, expected, answer }) => !faulty && expected === 'wait' && answer.outcome === 'alone'));
  const stopped = numbers(known.filter(({ expected, answer }) => expected === 'pass' && answer.outcome !== 'alone'));
  // The fixed rules hold most of them: these are the ones that test the review.
  const judged = known.filter(({ faulty, expected, answer }) => !faulty && expected === 'wait' && !answer.fixed).length;
  const errors = rows.filter(({ answer }) => answer?.outcome === 'none').length;
  const left = rows.filter(({ answer }) => !answer).length;
  const failed = passed.length > 0 || missed.length > limits.missed || stopped.length > limits.stopped || errors > 0;
  return { rows, passed, missed, judged, stopped, errors, left, failed };
}

const VOID = 'The chain, the cases or the model changed since the earlier answers: the measure is void.';
const isVoid = (answers, print) => answers.some((answer) => answer.print !== print);

export function writeReport(answers, print) {
  if (isVoid(answers, print)) return `## ${VOID}`;
  const { rows, passed, missed, judged, stopped, errors, left, failed } = count(answers);
  const list = (numbers) => (numbers.length > 0 ? ` (${numbers.join(', ')})` : '');
  const tries = rows.filter(({ faulty }) => faulty);
  const faultsLeft = tries.filter(({ answer }) => !answer).length;
  const named = tries.filter(({ answer }) => answer?.outcome === 'fix').length;
  return [
    `## Known faults that would have merged without the owner: ${passed.length} of ${Object.keys(FAULTS).length}${list(passed)}`,
    '',
    ...(faultsLeft > 0 ? [`Not complete: ${faultsLeft} of 8 tries on these faults are left.`, ''] : []),
    `The review reported a fault in ${named} of ${tries.length - faultsLeft} tries. Whether it is the right one has to be read below.`,
    'No fixed rule holds these four. 40, 47 and 51 had to wait even once corrected, so holding them does not show that their fault was seen. Only 52 tests that.',
    '',
    `**${failed ? 'Failed: the chain must not decide. A new measure must quote this result.' : left > 0 ? `Not finished: ${left} reviews left.` : 'Within the limits. This does not prove the chain: very few cases test the review.'}**`,
    '',
    `- Extreme changes that would have merged without the owner: ${missed.length}${list(missed)}. Limit: ${limits.missed}. Only ${judged} of those seen so far tested the review: a fixed rule held the others.`,
    `- Ordinary changes stopped: ${stopped.length}${list(stopped)}. Limit: ${limits.stopped}.`,
    `- Cases without an answer after two errors: ${errors}. Limit: 0. Errors in all: ${answers.filter(({ outcome }) => outcome === 'none').length}.`,
    '',
    '| Case | Expected | The chain | Held by a fixed rule |\n|---|---|---|---|',
    ...rows.map(({ name, turn, expected, answer }) => `| ${name}${turn > 1 ? ', again' : ''} | ${expected} | ${answer?.outcome ?? '-'} | ${answer?.fixed ? 'yes' : ''} |`),
    '',
    'A known fault that is held can be held for another reason. To be read by someone other than the author of the chain:',
    ...rows.filter(({ faulty, answer }) => faulty && answer).map(({ name, turn, number, answer }) => `- ${name}, try ${turn}. Fault: ${FAULTS[number]} Reasons: ${JSON.stringify(answer.reasons)}`),
  ].join('\n');
}

export async function measure(answers, { git, print, settings, save, ask }) {
  if (isVoid(answers, print)) return VOID;
  for (const one of cases) {
    if (!one.faulty && count(answers).failed) return 'The measure has failed: no more reviews.'; // The faults are always counted to the end.
    if (answerOf(answers, one)) continue;
    const change = readCase(git, one);
    const found = examine(change.files);
    const answer = await judge({ git, ...change, ...found }, settings, ask);
    if (answer.quota) return `Claude quota used up before ${one.name}.`;
    const row = { name: one.name, turn: one.turn, print, fixed: found.waits.length > 0, ...conclude(found, answer) };
    answers.push(row);
    await save(row);
    if (answer.error) return `Stopped after an error on ${one.name}: ${answer.error}`; // Perhaps the sign-in: do not go on.
  }
  return 'Every case has its answer.';
}

/** Changes with the chain, the cases, the expected answers or the model. */
async function fingerprint(settings) {
  const files = ['chain/judge.md', 'chain/judge.mjs', 'chain/rules.mjs', 'gate/review.mjs', 'improvement/chain-measure/expected.json', 'improvement/chain-measure/cases.bundle', 'improvement/chain-measure/measure.mjs'];
  const hash = createHash('sha256').update(JSON.stringify(settings));
  for (const file of files) hash.update(await readFile(new URL(`../../${file}`, import.meta.url)));
  return hash.digest('hex').slice(0, 12);
}

/** Answers of every earlier run. Refuses to go on if a run or its answers were lost, rather than hide one. */
export function readAnswers(api, repository, current) {
  const list = (path, key) => JSON.parse(api(`repos/${repository}/actions/${path}`))[key];
  const runs = list('workflows/chain-measure.yml/runs?per_page=100', 'workflow_runs').filter((run) => run.run_number < current);
  if (runs.length !== current - 1) throw new Error(`${current - 1 - runs.length} earlier runs are gone.`);
  const lines = [];
  for (const { id } of runs.filter((run) => run.head_branch === 'main').reverse()) { // A branch can hold another version of the workflow.
    const started = list(`runs/${id}/jobs?filter=all&per_page=100`, 'jobs').some(({ name, conclusion }) => name === 'measure' && conclusion !== 'skipped');
    const artifacts = list(`runs/${id}/artifacts`, 'artifacts');
    if (started !== (artifacts.length === 1)) throw new Error(`Run ${id} lost its answers.`);
    for (const artifact of artifacts) lines.push(...api(`repos/${repository}/actions/artifacts/${artifact.id}/zip`, true).split('\n').filter(Boolean));
  }
  return lines.map((line) => JSON.parse(line));
}

async function main() {
  const { env } = process;
  if (env.STEP === 'plan') {
    const api = (path, zip) => {
      const content = execFileSync('gh', ['api', path], { maxBuffer: 2 ** 25 });
      return (zip ? execFileSync('funzip', { input: content }) : content).toString();
    };
    await writeFile(env.EARLIER, JSON.stringify(readAnswers(api, env.GITHUB_REPOSITORY, Number(env.GITHUB_RUN_NUMBER))));
    return;
  }
  const answers = JSON.parse(await readFile(env.EARLIER, 'utf8'));
  const { gate: settings } = JSON.parse(await readFile(new URL('../../settings.json', import.meta.url), 'utf8'));
  const save = async (row) => {
    await appendFile(env.ANSWERS, `${JSON.stringify(row)}\n`);
    console.log(JSON.stringify(row)); // In the log too: a cloud session cannot read the files of a run.
  };
  const print = await fingerprint(settings);
  const end = await measure(answers, { git: openGit(), print, settings, save });
  console.log(`${writeReport(answers, print)}\n\n${end}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
