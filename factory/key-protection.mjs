#!/usr/bin/env node
// After each merge: are the keys of the tool and of the projects still for the workflows of main only?
// The only thing it repairs is the limit of a known environment. It deletes no environment and no key, and it writes
// an issue first: a repair makes the setting look healthy, although the keys may already have been read.

import { setTimeout } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { TOPIC } from './create-repo.mjs';
import { connect } from './github.mjs';

const OF_THE_TOOL = ['factory'];
const OF_A_PROJECT = ['gate', 'staging', 'production'];
const ROBOT = 'github-actions[bot]';
const TITLE = 'Key protection: a gap was found';
const CHANGED = '<!-- settings changed -->';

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
  return readList(github, `${path}/deployment-branch-policies`, 'branch_policies').map(({ id, name, type }) => {
    if (!Number.isInteger(id) || typeof name !== 'string' || !['branch', 'tag'].includes(type)) throw new Error(`Answer not understood for ${path}`);
    return { id, name, type };
  });
}

/** Who can reach an environment. Returns null if it does not exist, and stops on an answer that it does not understand. */
function readLimit(github, repo, name) {
  const path = `repos/${repo}/environments/${encodeURIComponent(name)}`;
  const settings = github.find(path);
  if (!settings) return null;
  const { deployment_branch_policy: policy, protection_rules: rules } = settings;
  if (policy === null) return { path, rules, open: 'every branch and tag' };
  if (policy?.protected_branches === true) return { path, rules, open: 'every protected branch' };
  if (policy?.custom_branch_policies !== true) throw new Error(`Answer not understood for ${path}`);
  const policies = readPolicies(github, path);
  if (policies.length === 1 && isMain(policies[0])) return { path, open: null };
  return { path, policies, open: quoteAll(policies.map(({ type, name: pattern }) => `${type} ${pattern}`)) || 'nothing' };
}

/** @param {{ ours?: boolean }} run remembers over the tries that this run switched the limit on, so that an empty list is its own. */
function limitToMain(github, repo, environment, run) {
  const { path, rules, policies: before, open } = readLimit(github, repo, environment);
  if (!open) return; // An earlier try did it, although GitHub answered with an error.
  if (open === 'nothing' && !run.ours) throw new Error('It was closed to everyone meanwhile, perhaps on purpose');
  let policies = before;
  if (!policies) {
    // GitHub may drop a waiting time or a reviewer that is not sent again: the factory sets none, so leave this one alone.
    if (!Array.isArray(rules) || rules.some(({ type }) => type !== 'branch_policy')) throw new Error('It has other protections, which a repair could remove');
    run.ours = true; // Before the call: GitHub may obey and still answer with an error.
    github.api('PUT', path, { deployment_branch_policy: { protected_branches: false, custom_branch_policies: true } });
    policies = readPolicies(github, path);
  }
  if (!policies.some(isMain)) {
    github.api('POST', `${path}/deployment-branch-policies`, { name: 'main', type: 'branch' });
    policies = readPolicies(github, path);
  }
  // With an empty list, no workflow could use the keys, this check included: main must be seen before the others go.
  if (!policies.some(isMain)) throw new Error('GitHub did not add main');
  for (const policy of policies) if (!isMain(policy)) github.api('DELETE', `${path}/deployment-branch-policies/${policy.id}`);
  if (readLimit(github, repo, environment)?.open !== null) throw new Error('Read again, it is still not limited');
}

async function repair(github, { repo, environment, before }, wait) {
  const where = `${quote(repo)}, environment ${quote(environment)}`;
  const done = { changed: true, text: `${where}: limited to \`main\` again, and read back.` };
  const run = {};
  let problem;
  for (const pause of [0, 5_000, 60_000]) {
    if (pause) await wait(pause);
    try {
      limitToMain(github, repo, environment, run);
      return done;
    } catch (error) {
      problem = error;
    }
  }
  let now = 'nobody knows what';
  try {
    now = readLimit(github, repo, environment).open;
  } catch {} // Said as unknown.
  if (now === null) return done; // GitHub obeyed at the last try, although it answered with an error.
  return { changed: now !== before, text: `${where}: **not repaired**, open to ${now}. ${quote(problem.message)}` };
}

/** The rule without which "main only" protects nothing: an agent could write to main. */
function isMainProtected(rules, isTool) {
  if (!isTool) return rules.some(({ type }) => type === 'update');
  return rules.some(({ type, parameters: asked }) => type === 'pull_request' && asked?.required_approving_review_count >= 1
    && asked.require_code_owner_review && asked.dismiss_stale_reviews_on_push);
}

/** Adds the gaps of one repository. "short": may be a short failure. "young": normal in a project being created. "keys": may have been read. Reads only. */
function inspect(github, { repo, isTool, archived }, { gaps, seen }) {
  const add = (what, text, more) => gaps.push({ repo, id: `${repo} ${what}`, text: `${quote(repo)}, ${what}: ${text}`, ...more });
  const attempt = (what, read) => {
    try {
      read();
    } catch (error) {
      add(what, `could not be read, so nothing is repaired there. ${quote(error.message)}`, { short: true });
    }
  };
  const known = isTool ? OF_THE_TOOL : OF_A_PROJECT;
  for (const environment of known) {
    const what = `environment ${quote(environment)}`;
    attempt(what, () => {
      const limit = readLimit(github, repo, environment);
      if (!limit) return add(what, 'missing. GitHub would create it again without any limit.', { short: true });
      const { open, path } = limit;
      if (!open) return seen.push(`${repo} ${environment}: main only, ${readKeys(github, `${path}/secrets`).length} keys`);
      // Perhaps closed on purpose, and no key can be read: told once.
      if (open === 'nothing') return add(what, 'open to nothing, so no workflow can use its keys. Told once, because it may be on purpose.', { once: true, young: true });
      const text = `open to ${open}, instead of \`main\` only.`;
      try {
        const keys = readKeys(github, `${path}/secrets`);
        const names = keys.length ? `Keys that may have been read: ${quoteAll(keys)}.` : 'It holds no key.';
        add(what, `${text} ${names}${archived ? ' The repository is archived, so it is not repaired.' : ''}`, { keys, repair: !archived && { repo, environment, before: open } });
      } catch (error) {
        add(what, `${text} The names of its keys could not be read, so it is not repaired. ${quote(error.message)}`, { keys: [`every key of ${environment}`] });
      }
    });
  }
  const others = [];
  attempt('other environments', () => {
    const { total_count: total, environments } = github.api('GET', `repos/${repo}/environments?per_page=100`);
    const names = environments.map(({ name }) => name);
    others.push(...names.filter((name) => !known.includes(name.toLowerCase())));
    const forgotten = known.filter((name) => !names.some((each) => each.toLowerCase() === name) && seen.some((each) => each.startsWith(`${repo} ${name}: `)));
    if (forgotten.length) throw new Error(`The list of GitHub forgets ${forgotten.join(', ')}`);
    if (total !== environments.length) throw new Error(`Too many environments: only ${environments.length} were looked at`);
  });
  for (const name of others) {
    const what = `environment ${quote(name)}`;
    attempt(what, () => {
      // Any branch creates an empty environment by naming it: only one that holds a key matters.
      const keys = readKeys(github, `repos/${repo}/environments/${encodeURIComponent(name)}/secrets`);
      if (!keys.length) return seen.push(`${repo} ${name}: no key`);
      const open = readLimit(github, repo, name)?.open ?? 'nothing';
      if (open === 'nothing') seen.push(`${repo} ${name}: closed to other branches, ${keys.length} keys`);
      else add(what, `not known, it holds ${quoteAll(keys)}, and it is open to ${open}. Only reported.`, { keys });
    });
  }
  attempt('keys outside any environment', () => {
    const keys = readKeys(github, `repos/${repo}/actions/secrets`);
    if (keys.length) add('keys outside any environment', `every branch can read ${quoteAll(keys)}. Only reported.`, { keys });
  });
  attempt('protection of `main`', () => {
    if (!isMainProtected(github.api('GET', `repos/${repo}/rules/branches/main`), isTool)) add('protection of `main`', 'no longer as it should be. Only reported.', { young: true });
  });
}

/** Everything that holds keys: this repository, then those of the factory. */
function look(github, tool) {
  const found = { places: [{ repo: tool, isTool: true }], gaps: [], seen: [] };
  try {
    for (let page = 1, last; !last; page += 1) {
      const repos = github.api('GET', `user/repos?affiliation=owner&per_page=100&page=${page}`);
      for (const { full_name: repo, owner, topics, archived } of repos) {
        if (owner.login === tool.split('/')[0] && repo !== tool && topics.includes(TOPIC)) found.places.push({ repo, archived });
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

function describe(found, done, gaps) {
  const exposed = [...new Set(gaps.flatMap(({ keys = [] }) => keys))];
  return [
    'Only the workflows of `main` may reach the keys of the tool and of the projects. The check that runs after each merge found this.',
    found,
    done,
    '## Left to the owner',
    exposed.length ? `**Replace these keys: ${quoteAll(exposed)}.** Someone may have read them before any repair, and healthy settings no longer show it.` : 'No key to replace, as far as this check can see.',
    'If an environment is now open to nothing, no workflow can use its keys. To open it: Settings, Environments, its name, then add the branch `main`.',
    'What is not repaired waits for a decision of the owner. Close this issue only when all of this is done: if the same gap is still there at the next merge, it opens again, except for what is told once. To check sooner, choose "Re-run failed jobs" in the run, never "Re-run all jobs", which moves the tag `stable` back.',
  ].join('\n\n');
}

/** @param {object} tools github: signed in as the owner, local: as this repository's robot, tool: its name, wait, log. @returns healthy or not. */
export async function protect({ github, local, tool, wait, log }, url) {
  let { places, gaps, seen } = look(github, tool);
  const before = new Set(gaps.map(({ id }) => id));
  if (before.size) {
    // A short failure of GitHub, or a project that the factory is creating right now, is no gap: it must be seen twice.
    const first = gaps;
    const reached = places.map(({ repo }) => repo);
    await wait(60_000);
    ({ places, gaps, seen } = look(github, tool));
    // But a key that was open may have been read, whatever the second look says. And no second look, no proof that it is gone.
    const named = new Set(gaps.flatMap(({ id, keys = [] }) => keys.map((key) => `${id} ${key}`)));
    const looked = new Set(['projects', ...places.map(({ repo }) => repo)]);
    const kept = first.filter(({ id, repo = id, keys = [] }) => !looked.has(repo) || keys.some((key) => !named.has(`${id} ${key}`)))
      .map(({ id, text, keys }) => ({ id, keys, text: `${text} One minute later, this was no longer all seen.` }));
    const told = new Set(kept.map(({ id }) => id));
    gaps = [...kept, ...gaps.filter(({ repo, id, short, young }) => {
      if (!short && !young) return true;
      if (told.has(id)) return false;
      if (before.has(id)) return true;
      // Seen once. A place that the first look did not reach is being created, unless the list of the projects had failed.
      return repo && !reached.includes(repo) ? before.has('projects') : young;
    })];
  }
  log(`Looked at: ${quoteAll(places.map(({ repo }) => repo))}`);
  log(seen.map((each) => `- ${quote(each)}`).join('\n')); // What is healthy too: silence would prove nothing.
  if (before.size && !gaps.length) log('A gap seen one minute earlier is gone.');
  if (!gaps.length) return true;

  const list = (items) => items.map(({ text }) => `- ${text}`).join('\n');
  const found = `## Found\n\n${list(gaps)}`;
  log(found); // Before the issue, which GitHub may refuse.
  const repairs = gaps.map((gap) => gap.repair).filter(Boolean);
  const issues = `repos/${tool}/issues`;
  const body = (done) => describe(found, `## Done\n\n${done}\n\nRun: ${url}`, gaps);
  const save = (number, done) => local.api('PATCH', `${issues}/${number}`, { state: 'open', body: body(done) });
  // The same gap goes back to its issue, even closed. After a repair, it is a new one: the record of the first stays.
  const known = local.api('GET', `${issues}?labels=improvement&state=all&sort=created&direction=desc&per_page=100`)
    .find((issue) => issue.user?.login === ROBOT && issue.title === TITLE && !issue.pull_request && issue.body?.includes(`${found}\n\n## Done`) && !issue.body.includes(CHANGED));
  if (known && gaps.every(({ once }) => once)) return true;
  const start = repairs.length ? `The repair starts now. If this text stays, it stopped halfway: look at the settings. ${CHANGED}` : 'Nothing was changed.';
  let issue;
  try {
    if (known) issue = save(known.number, start);
  } catch {} // It cannot open again: write a new one.
  issue ??= local.api('POST', issues, { title: TITLE, labels: ['improvement', 'proposal'], body: body(start) });
  if (!Number.isInteger(issue?.number)) throw new Error('The issue could not be opened: nothing is repaired.');
  log(`Issue: #${issue.number}`);

  const results = [];
  for (const each of repairs) results.push(await repair(github, each, wait));
  if (!results.length) return false;
  log(list(results));
  save(issue.number, `${list(results)}${results.some(({ changed }) => changed) ? `\n\n${CHANGED}` : ''}`);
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
