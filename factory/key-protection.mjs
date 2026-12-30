#!/usr/bin/env node
// After each merge: are the keys of the tool and of the projects still for the workflows of main only?
// It only reads, and writes an issue: healthy settings do not show that a key was read before.

import { setTimeout } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { TOPIC } from './create-repo.mjs';
import { connect } from './github.mjs';

const OF_THE_TOOL = ['factory'];
const OF_A_PROJECT = ['gate', 'staging', 'production'];
const ROBOT = 'github-actions[bot]';
const TITLE = 'Key protection: a gap was found';

/** Names and errors come from outside: one line, that cannot leave its quotes. */
const quote = (text) => `\`${String(text).replace(/[\p{C}\u2028\u2029`]/gu, ' ').slice(0, 200)}\``;
const quoteAll = (names) => names.map(quote).join(', ');

/** A whole list, or an error: half of an answer must never look healthy. */
function readList(github, path, field) {
  const answer = github.api('GET', `${path}?per_page=100`);
  if (!Array.isArray(answer?.[field]) || answer.total_count !== answer[field].length) throw new Error(`Incomplete answer for ${path}`);
  return answer[field];
}
const readKeys = (github, path) => readList(github, path, 'secrets').map(({ name }) => name);
const isMain = ({ name, type }) => name === 'main' && type === 'branch';

function readPolicies(github, path) {
  return readList(github, `${path}/deployment-branch-policies`, 'branch_policies').map(({ id, name, type = 'branch' }) => {
    if (!Number.isInteger(id) || typeof name !== 'string') throw new Error(`Answer not understood for ${path}`);
    return { id, name, type };
  });
}

/** Who can reach an environment. Returns null if it does not exist, and stops on an answer that it does not understand. */
function readLimit(github, repo, name) {
  const path = `repos/${repo}/environments/${encodeURIComponent(name)}`;
  const settings = github.find(path);
  if (!settings) return null;
  const { deployment_branch_policy: policy } = settings;
  if (policy === null) return { path, open: 'every branch and tag' };
  if (policy?.protected_branches === true) return { path, open: 'every protected branch' };
  if (policy?.custom_branch_policies !== true) throw new Error(`Answer not understood for ${path}`);
  const policies = readPolicies(github, path);
  if (policies.length === 1 && isMain(policies[0])) return { path, open: null };
  return { path, open: quoteAll(policies.map(({ type, name: pattern }) => `${type} ${pattern}`)) || 'nothing' };
}

/** The rule without which "main only" protects nothing: an agent could write to main. */
function isMainProtected(rules, isTool) {
  if (!isTool) return rules.some(({ type }) => type === 'update');
  return rules.some(({ type, parameters: asked }) => type === 'pull_request' && asked?.required_approving_review_count >= 1
    && asked.require_code_owner_review && asked.dismiss_stale_reviews_on_push);
}

/** Adds the gaps of one repository. "short": may be a short failure. "keys": may have been read. Reads only. */
function inspect(github, { repo, isTool }, { gaps, closed }) {
  const add = (what, text, more) => gaps.push({ repo, id: `${repo} ${what}`, text: `${quote(repo)}, ${what}: ${text}`, ...more });
  const attempt = (what, read) => {
    try {
      read();
    } catch (error) {
      add(what, `could not be read. ${quote(error.message)}`, { short: true });
    }
  };
  const known = isTool ? OF_THE_TOOL : OF_A_PROJECT;
  for (const environment of known) {
    const what = `environment ${quote(environment)}`;
    attempt(what, () => {
      const limit = readLimit(github, repo, environment);
      if (!limit) return add(what, 'missing. GitHub would create it again without any limit.', { short: true });
      const { open, path } = limit;
      if (!open) return;
      // Perhaps closed on purpose, and no key can be read: told once.
      if (open === 'nothing') return add(what, 'open to nothing, so no workflow can use its keys. Told once, because it may be on purpose.', { once: true });
      const text = `open to ${open}, instead of \`main\` only.`;
      try {
        const keys = readKeys(github, `${path}/secrets`);
        const names = keys.length ? `Keys that may have been read: ${quoteAll(keys)}.` : 'It holds no key.';
        add(what, `${text} ${names}`, { keys });
      } catch (error) {
        add(what, `${text} The names of its keys could not be read. ${quote(error.message)}`, { keys: [`every key of ${environment}`] });
      }
    });
  }
  const others = [];
  attempt('other environments', () => {
    const { total_count: total, environments } = github.api('GET', `repos/${repo}/environments?per_page=100`);
    others.push(...environments.map(({ name }) => name).filter((name) => !known.includes(name.toLowerCase())));
    if (total !== environments.length) throw new Error(`Too many environments: only ${environments.length} were looked at`);
  });
  for (const name of others) {
    const what = `environment ${quote(name)}`;
    attempt(what, () => {
      // Any branch creates an empty environment by naming it: only one that holds a key matters.
      const keys = readKeys(github, `repos/${repo}/environments/${encodeURIComponent(name)}/secrets`);
      if (!keys.length) return;
      const open = readLimit(github, repo, name)?.open ?? 'nothing';
      if (open === 'nothing') closed.push(`${repo} ${name}`);
      else add(what, `not known, it holds ${quoteAll(keys)}, and it is open to ${open}.`, { keys });
    });
  }
  attempt('keys outside any environment', () => {
    const keys = readKeys(github, `repos/${repo}/actions/secrets`);
    if (keys.length) add('keys outside any environment', `every branch can read ${quoteAll(keys)}.`, { keys });
  });
  attempt('protection of `main`', () => {
    if (!isMainProtected(github.api('GET', `repos/${repo}/rules/branches/main`), isTool)) add('protection of `main`', 'no longer as it should be.');
  });
}

/** Everything that holds keys: this repository, then those of the factory. */
function look(github, tool) {
  const found = { places: [{ repo: tool, isTool: true }], gaps: [], closed: [] };
  try {
    for (let page = 1, last; !last; page += 1) {
      const repos = github.api('GET', `user/repos?affiliation=owner&per_page=100&page=${page}`);
      for (const { full_name: repo, owner, topics } of repos) {
        if (owner.login === tool.split('/')[0] && repo !== tool && topics.includes(TOPIC)) found.places.push({ repo });
      }
      last = repos.length < 100;
    }
    if (found.places.length === 1) throw new Error('No project was found');
  } catch (error) {
    found.gaps.push({ id: 'projects', short: true, text: `The list of the projects could not be read whole. ${quote(error.message)}` });
  }
  for (const place of found.places) inspect(github, place, found);
  return found;
}

function describe(found, url, gaps) {
  const exposed = [...new Set(gaps.flatMap(({ keys = [] }) => keys))];
  return [
    'Only the workflows of `main` may reach the keys of the tool and of the projects. The check that runs after each merge found this.',
    found,
    `Run: ${url}`,
    '## Left to the owner',
    exposed.length ? `**Replace these keys: ${quoteAll(exposed)}.** Someone may have read them before the limit is put back, and healthy settings no longer show it.` : 'No key to replace, as far as this check can see.',
    'To put a limit back: Settings, Environments, its name, "Selected branches and tags", then only the branch `main`. This check changes no setting. Close this issue only when all of this is done: if the same gap is still there at the next merge, it opens again, except for what is told once. To check sooner, choose "Re-run failed jobs" in the run, never "Re-run all jobs", which moves the tag `stable` back.',
  ].join('\n\n');
}

/** @param {object} tools github: signed in as the owner, local: as this repository's robot, tool: its name, wait, log. @returns healthy or not. */
export async function protect({ github, local, tool, wait, log }, url) {
  let { places, gaps, closed } = look(github, tool);
  const seen = new Set(gaps.map(({ id }) => id));
  if (seen.size) {
    // A short failure of GitHub, or a project that the factory is creating right now, is no gap: it must be seen twice.
    const first = gaps;
    await wait(60_000);
    ({ places, gaps, closed } = look(github, tool));
    // But a key that was open may have been read, whatever the second look says. And no second look, no proof that it is gone.
    const named = new Set(gaps.flatMap(({ id, keys = [] }) => keys.map((key) => `${id} ${key}`)));
    const looked = new Set(['projects', ...places.map(({ repo }) => repo)]);
    const kept = first.filter(({ id, repo = id, keys = [] }) => !looked.has(repo) || keys.some((key) => !named.has(`${id} ${key}`)))
      .map(({ id, text, keys }) => ({ id, keys, text: `${text} One minute later, this was no longer all seen.` }));
    const told = new Set(kept.map(({ id }) => id));
    gaps = [...kept, ...gaps.filter(({ id, short }) => !short || (seen.has(id) && !told.has(id)))];
  }
  log(`Looked at: ${quoteAll(places.map(({ repo }) => repo))}`);
  if (closed.length) log(`Other environments that hold keys, closed to the other branches: ${quoteAll(closed)}`);
  if (seen.size && !gaps.length) log('A gap seen one minute earlier is gone.');
  if (!gaps.length) return true;

  const list = (items) => items.map(({ text }) => `- ${text}`).join('\n');
  const found = `## Found\n\n${list(gaps)}`;
  log(found); // Before the issue, which GitHub may refuse.
  const issues = `repos/${tool}/issues`;
  const body = describe(found, url, gaps);
  // The same gap goes back to its issue, even closed.
  const known = local.api('GET', `${issues}?labels=improvement&state=all&sort=created&direction=desc&per_page=100`)
    .find((issue) => issue.user?.login === ROBOT && issue.title === TITLE && !issue.pull_request && issue.body?.includes(`${found}\n\nRun: `));
  if (known && gaps.every(({ once }) => once)) return true;
  let issue;
  try {
    if (known) issue = local.api('PATCH', `${issues}/${known.number}`, { state: 'open', body });
  } catch {} // It cannot open again: write a new one.
  issue ??= local.api('POST', issues, { title: TITLE, labels: ['improvement', 'proposal'], body });
  if (!Number.isInteger(issue?.number)) throw new Error('The issue could not be opened.');
  log(`Issue: #${issue.number}`);
  return false;
}

/** Without a token, gh would take the one of the robot, which sees almost nothing. */
export function openGitHub(token) {
  const refuse = () => { throw new Error('The key FACTORY_TOKEN is missing'); };
  return token ? connect(token) : { api: refuse, find: refuse };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { FACTORY_TOKEN, GITHUB_TOKEN, GITHUB_REPOSITORY: tool, RUN_URL } = process.env;
  const tools = { github: openGitHub(FACTORY_TOKEN), local: connect(GITHUB_TOKEN), tool, wait: setTimeout, log: console.log };
  if (!await protect(tools, RUN_URL)) process.exitCode = 1;
}
