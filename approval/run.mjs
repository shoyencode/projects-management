#!/usr/bin/env node
// Entry point of the approvals by click.

import { readFile } from 'node:fs/promises';
import { connect } from '../factory/github.mjs';
import { receive } from './approval.mjs';

const { env } = process;
const { gate, approvals } = JSON.parse(await readFile(new URL('../settings.json', import.meta.url), 'utf8'));
// Without it, gh would quietly sign in as the robot of this repository.
if (!env.APPROVAL_TOKEN) throw new Error('The secret APPROVAL_TOKEN is missing: see "Replacing an expired token" in README.md.');
const tools = {
  github: connect(env.APPROVAL_TOKEN),
  local: connect(env.GITHUB_TOKEN),
  repository: env.GITHUB_REPOSITORY,
  owner: env.GITHUB_REPOSITORY_OWNER,
  agentsAccount: gate.agentsAccount,
  perDay: approvals.perDay,
  now: Date.now(),
};
const run = { number: Number(env.GITHUB_RUN_NUMBER), url: `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}` };
console.log(receive(tools, env.CLICK, run));
