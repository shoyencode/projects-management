#!/usr/bin/env node
// Entry point of the approvals by click: STEP is "click", "apply" or "stop".

import { readFile } from 'node:fs/promises';
import { connect } from '../factory/github.mjs';
import { applyDue, receive, stopAll } from './approval.mjs';

const { env } = process;
const { gate, approvals } = JSON.parse(await readFile(new URL('../settings.json', import.meta.url), 'utf8'));
const tools = {
  github: connect(env.FACTORY_TOKEN),
  local: connect(env.GITHUB_TOKEN),
  repository: env.GITHUB_REPOSITORY,
  owner: env.GITHUB_REPOSITORY_OWNER,
  agentsAccount: gate.agentsAccount,
  perDay: approvals.perDay,
  now: Date.now(),
};
const run = { id: env.GITHUB_RUN_ID, number: Number(env.GITHUB_RUN_NUMBER), url: `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}` };
const steps = { click: () => [receive(tools, env.CLICK, run)], apply: () => applyDue(tools), stop: () => stopAll(tools) };
console.log(steps[env.STEP]().join('\n') || 'Nothing waits.');
