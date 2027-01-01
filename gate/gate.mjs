#!/usr/bin/env node
// The merge gate, in three jobs that all run from main (.github/workflows/project-gate.yml):
//   prepare   fixed rules, nothing from the pull request is run
//   verify    runs the conditions on the code, without any secret
//   decide    review by Claude, then the merge, with the only key that can change main

import { appendFile, readFile } from 'node:fs/promises';
import { connect } from '../factory/github.mjs';
import { decide } from './decide.mjs';
import { merge } from './merge.mjs';
import { isStranger, pullRequest } from './pr.mjs';
import { prepare } from './prepare.mjs';
import { readAfterMerge, readForReview } from './preview.mjs';
import { review } from './review.mjs';

const { env } = process;
const repository = env.GITHUB_REPOSITORY;
const github = connect(env.GITHUB_TOKEN);
const source = { address: `${env.GITHUB_SERVER_URL}/${repository}.git`, token: env.GITHUB_TOKEN };
const { gate: settings, withoutApproval, testsWithoutApproval } = JSON.parse(await readFile(new URL('../settings.json', import.meta.url), 'utf8'));
const shared = { github, repository, url: `${env.GITHUB_SERVER_URL}/${repository}/actions/runs/${env.GITHUB_RUN_ID}` };

async function first(number) {
  const { result, brief } = await prepare(number, {
    ...shared,
    agentsAccountId: settings.agentsAccountId,
    state: env.STATE,
    hosting: env.HOSTING,
    withoutApproval,
    testsWithoutApproval,
    readAfterMerge: (request) => readAfterMerge({ ...request, ...source }),
  });
  if (brief) await appendFile(env.GITHUB_OUTPUT, `brief=${JSON.stringify(brief)}\n`);
  return result;
}

async function last(brief) {
  const key = env.GATE_KEY;
  if (!key) throw new Error('the key of the gate is missing.');
  return decide(brief, {
    ...shared,
    settings,
    key,
    download: (base, sha) => readForReview({ ...source, base, sha }),
    reviewer: review,
    verification: env.VERIFICATION,
    owner: env.GITHUB_REPOSITORY_OWNER,
    merge: (request) => merge({ ...request, key, address: `git@github.com:${repository}.git`, hostKeys: github.api('GET', 'meta').ssh_keys }),
  });
}

const brief = env.STEP === 'decide' ? JSON.parse(env.BRIEF) : null;
const number = brief?.number ?? Number(env.PR);
if (!Number.isInteger(number) || number < 1) {
  console.log('No pull request to handle.');
} else {
  try {
    console.log(`Pull request ${number}: ${await (brief ? last(brief) : first(number))}`);
  } catch (error) {
    // Never leave a pull request waiting without a word, except a stranger's: its commit may be one of ours.
    const pr = brief ? null : github.api('GET', `repos/${repository}/pulls/${number}`); // A stranger's never gets a brief.
    const sha = brief?.sha ?? pr.head.sha;
    if (brief || !isStranger(pr, settings.agentsAccountId)) pullRequest({ ...shared, number, sha }).setStatus('error', `The gate failed: ${error.message.split('\n')[0]}`);
    throw error;
  }
}
