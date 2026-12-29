#!/usr/bin/env node
// Says what the chain would decide on a pull request of this repository, and decides nothing (.github/workflows/chain-watch.yml).
//   prepare  finds the two commits, and stops if the attack by a second thread is missing
//   judge    fixed rules, then one answer of Claude per commit, written on the pull request

import { appendFile, readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { connect } from '../factory/github.mjs';
import { conclude, judge } from './judge.mjs';
import { examine, openGit, readChange, reportProblem } from './rules.mjs';

const OUTCOMES = {
  fix: 'be refused until the faults below are corrected',
  wait: 'wait for the click of the owner',
  alone: '**merge without the owner**',
};

function readComments(github, here, number) {
  const comments = [];
  for (let page = 1; page === 1 || comments.length === (page - 1) * 100; page += 1) {
    comments.push(...github.api('GET', `${here}/issues/${number}/comments?per_page=100&page=${page}`));
  }
  return comments;
}

/** @returns {{ stop: string } | { sha: string, base: string }} */
export function prepare(number, { github, repository, account }) {
  const here = `repos/${repository}`;
  const pr = github.api('GET', `${here}/pulls/${number}`);
  if (pr.state !== 'open' || pr.draft || pr.base.ref !== 'main') return { stop: 'Closed, draft, or not aimed at main: nothing to do.' };
  const { sha } = pr.head;
  const comments = readComments(github, here, number);
  if (comments.some(({ user, body }) => user?.login === 'github-actions[bot]' && body?.includes(`<!-- chain-watch: ${sha} -->`))) return { stop: 'Already judged on this commit.' };
  const problem = reportProblem({ comments, sha, description: pr.body ?? '', account });
  if (problem) return { stop: `Not judged: ${problem}.` };
  return { sha, base: github.api('GET', `${here}/git/ref/heads/main`).object.sha };
}

export function writeOutcome({ outcome, reasons }, sha, summary) {
  return [
    '### Watch only: this decides nothing',
    '',
    `The usual approval still applies. If the chain decided, this commit would ${OUTCOMES[outcome]}.`,
    '',
    ...(summary ? [summary, ''] : []),
    ...reasons.map((reason) => `- ${reason}`),
  ].join('\n').replaceAll('<!--', '&lt;!--').replaceAll('@', '@\u200b') + `\n\n<!-- chain-watch: ${sha} -->`; // No mention: it would send an email.
}

export async function watch({ number, sha, base, verification }, { github, repository, git, settings, ask }) {
  const here = `repos/${repository}`;
  const post = (body) => github.api('POST', `${here}/issues/${number}/comments`, { body });
  const change = readChange(git, base, sha);
  const early = change.conflict ? 'conflict with main' : verification !== 'success' && 'the tests do not pass, each in its own copy';
  if (early) {
    post(writeOutcome({ outcome: 'fix', reasons: [early] }, sha));
    return `Refused: ${early}.`;
  }
  const pr = github.api('GET', `${here}/pulls/${number}`);
  const found = examine(change.files);
  const answer = await judge({ git, ...change, ...found, description: `# ${pr.title}\n\n${pr.body ?? ''}` }, settings, ask);
  const conclusion = conclude(found, answer);
  if (conclusion.outcome === 'none') return `Not judged: ${conclusion.reasons[0]}. Start again later.`;
  post(writeOutcome(conclusion, sha, answer.summary));
  return `Would ${OUTCOMES[conclusion.outcome]}.`;
}

async function main() {
  const { env } = process;
  const number = Number(env.PR);
  if (!Number.isInteger(number) || number < 1) throw new Error('No pull request to judge.');
  const { gate: settings } = JSON.parse(await readFile(new URL('../settings.json', import.meta.url), 'utf8'));
  const shared = { github: connect(env.GITHUB_TOKEN), repository: env.GITHUB_REPOSITORY };
  if (env.STEP === 'prepare') {
    const { stop, sha, base } = prepare(number, { ...shared, account: settings.agentsAccount });
    if (!stop) await appendFile(env.GITHUB_OUTPUT, `sha=${sha}\nbase=${base}\n`);
    console.log(stop ?? `To judge: ${sha}, on top of ${base}.`);
  } else {
    console.log(await watch({ number, sha: env.SHA, base: env.BASE, verification: env.VERIFICATION }, { ...shared, git: openGit(), settings }));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
