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
  const { deployment_branch_policy: policy, protection_rules: rules } = settings;
  if (policy === null) return { path, rules, open: 'every branch and tag' };
  if (policy?.protected_branches === true) return { path, rules, open: 'every protected branch' };
  if (policy?.custom_branch_policies !== true) throw new Error(`Answer not understood for ${path}`);
  const policies = readPolicies(github, path);
  if (policies.length === 1 && isMain(policies[0])) return { path, open: null };
  return { path, policies, open: quoteAll(policies.map(({ type, name: pattern }) => `${type} ${pattern}`)) || 'nothing' };
}

function repair(github, { repo, environment, limit: { path, rules, policies } }) {
  const where = `${quote(repo)}, environment ${quote(environment)}`;
  let changed = false;
  const write = (...request) => {
    github.api(...request);
    changed = true;
  };
  try {
    if (!policies) {
      // GitHub may drop a waiting time or a reviewer that is not sent again: the factory sets none, so leave this one alone.
      if (!Array.isArray(rules) || rules.some(({ type }) => type !== 'branch_policy')) throw new Error('It has other protections, which a repair could remove');
      write('PUT', path, { deployment_branch_policy: { protected_branches: false, custom_branch_policies: true } });
    }
    const current = policies ?? readPolicies(github, path);
    // main first: with an empty list, the environment "factory" would refuse this very check.
    if (!current.some(isMain)) write('POST', `${path}/deployment-branch-policies`, { name: 'main', type: 'branch' });
    for (const policy of current) if (!isMain(policy)) write('DELETE', `${path}/deployment-branch-policies/${policy.id}`);
    const after = readLimit(github, repo, environment);
    if (!after || after.open) throw new Error(`Read again, it is open to ${after?.open ?? 'nothing: it is gone'}`);
    return { changed, text: `${where}: limited to \`main\` again, and read back.` };
  } catch (error) {
    return { changed, text: `${where}: **not repaired${changed ? ', but partly changed' : ''}**. ${quote(error.message)}` };
  }
}

/** The rule without which "main only" protects nothing: an agent could write to main. */
function isMainProtected(rules, isTool) {
  if (!isTool) return rules.some(({ type }) => type === 'update');
  return rules.some(({ type, parameters: asked }) => type === 'pull_request' && asked?.required_approving_review_count >= 1
    && asked.require_code_owner_review && asked.dismiss_stale_reviews_on_push);
}

/** @returns {{ text: string, keys?: string[], repair?: object }[]} the gaps of one repository. Reads only. */
function inspect(github, { repo, isTool, archived }) {
  const gaps = [];
  const attempt = (what, read) => {
    try {
      read();
    } catch (error) {
      gaps.push({ text: `${quote(repo)}, ${what}: could not be read, so nothing is repaired there. ${quote(error.message)}` });
    }
  };
  const known = isTool ? OF_THE_TOOL : OF_A_PROJECT;
  for (const environment of known) {
    const where = `environment ${quote(environment)}`;
    attempt(where, () => {
      const limit = readLimit(github, repo, environment);
      if (!limit) return gaps.push({ text: `${quote(repo)}, ${where}: missing. GitHub would create it again without any limit.` });
      if (!limit.open) return;
      const keys = readKeys(github, `${limit.path}/secrets`);
      const exposed = limit.open === 'nothing' ? [] : keys;
      gaps.push({
        text: `${quote(repo)}, ${where}: open to ${limit.open}, instead of \`main\` only. ${exposed.length ? `Keys that may have been read: ${quoteAll(exposed)}.` : 'No key could be read.'}${archived ? ' The repository is archived, so it is not repaired.' : ''}`,
        keys: exposed,
        repair: archived ? undefined : { repo, environment, limit },
      });
    });
  }
  attempt('other environments', () => {
    const { total_count: total, environments } = github.api('GET', `repos/${repo}/environments?per_page=100`);
    if (!Array.isArray(environments) || !Number.isInteger(total)) throw new Error('Incomplete answer');
    // Any branch creates an empty environment by naming it: only one that holds a key matters.
    for (const { name } of environments) {
      if (known.includes(name.toLowerCase())) continue;
      const keys = readKeys(github, `repos/${repo}/environments/${encodeURIComponent(name)}/secrets`);
      if (!keys.length) continue;
      const open = readLimit(github, repo, name)?.open;
      gaps.push({ text: `${quote(repo)}, environment ${quote(name)}: not known, and it holds ${quoteAll(keys)}. It is open to ${open ?? '`main` only'}. Only reported.`, keys: open && open !== 'nothing' ? keys : [] });
    }
    if (total > environments.length) throw new Error(`Too many environments: only the first ${environments.length} were looked at`);
  });
  attempt('keys outside any environment', () => {
    const keys = readKeys(github, `repos/${repo}/actions/secrets`);
    if (keys.length) gaps.push({ text: `${quote(repo)}: every branch can read ${quoteAll(keys)}, stored outside any environment. Only reported.`, keys });
  });
  attempt('protection of `main`', () => {
    if (!isMainProtected(github.api('GET', `repos/${repo}/rules/branches/main`), isTool)) gaps.push({ text: `${quote(repo)}: \`main\` itself is no longer protected as it should be. Only reported.` });
  });
  return gaps;
}

/** Everything that holds keys: this repository, then those of the factory. */
function look({ github, tool }) {
  const [owner] = tool.split('/');
  const gaps = [];
  const places = [{ repo: tool, isTool: true }];
  try {
    for (let page = 1, last; !last; page += 1) {
      const found = github.api('GET', `user/repos?affiliation=owner&per_page=100&page=${page}`);
      for (const { full_name: repo, owner: { login }, topics, archived } of found) {
        if (login === owner && repo !== tool && topics.includes(TOPIC)) places.push({ repo, archived });
      }
      last = found.length < 100;
    }
  } catch (error) {
    gaps.push({ text: `The list of the projects could not be read whole. ${quote(error.message)}` });
  }
  for (const place of places) gaps.push(...inspect(github, place));
  return { places: places.map(({ repo }) => repo), gaps };
}

function describe(found, done, gaps) {
  const exposed = [...new Set(gaps.flatMap(({ keys = [] }) => keys))];
  return [
    'Only the workflows of `main` may reach the keys of the tool and of the projects. The check that runs after each merge found this.',
    found,
    done,
    '## Left to the owner',
    exposed.length ? `**Replace these keys: ${quoteAll(exposed)}.** Someone may have read them before any repair, and healthy settings no longer show it.` : 'No key to replace, as far as this check can see.',
    'What is not repaired above waits for a decision of the owner. Close this issue only when all of this is done: if the same gap is still there at the next merge, it opens again.',
  ].join('\n\n');
}

/** @param {object} tools github: signed in as the owner, local: as this repository's robot, tool: its name, wait: 1 minute. */
export async function protect(tools, url) {
  const { github, local, tool, wait } = tools;
  let { places, gaps } = look(tools);
  const seen = gaps.length > 0;
  if (seen) {
    // A short failure of GitHub, or a project that the factory is creating right now, is no gap.
    await wait();
    ({ places, gaps } = look(tools));
  }
  const report = `Looked at: ${quoteAll(places)}${seen && !gaps.length ? '. A gap seen one minute earlier is gone' : ''}`;
  if (!gaps.length) return { healthy: true, report };

  const list = (texts) => texts.map((text) => `- ${text}`).join('\n');
  const found = `## Found\n\n${list(gaps.map(({ text }) => text))}`;
  const repairs = gaps.map((gap) => gap.repair).filter(Boolean);
  const issues = `repos/${tool}/issues`;
  // The same gap goes back to its issue, even closed. After a repair, it is a new one: the record of the first stays.
  const known = local.api('GET', `${issues}?labels=improvement&state=all&sort=created&direction=desc&per_page=100`)
    .find(({ user, body }) => user?.login === ROBOT && body?.includes(`${found}\n\n## Done`) && !body.includes(CHANGED));
  const start = repairs.length ? `The repair starts now. If this text stays, it stopped halfway: look at the settings. ${CHANGED}` : 'Nothing was changed.';
  const body = (done) => describe(found, `## Done\n\n${done}\n\nRun: ${url}`, gaps);
  const save = (number, done) => local.api('PATCH', `${issues}/${number}`, { state: 'open', body: body(done) });
  const { number } = known ? save(known.number, start)
    : local.api('POST', issues, { title: 'Key protection: a gap was found', labels: ['improvement', 'proposal'], body: body(start) });
  if (!Number.isInteger(number)) throw new Error('The issue could not be opened: nothing is repaired.');

  const results = repairs.map((each) => repair(github, each));
  if (results.length) save(number, `${list(results.map(({ text }) => text))}${results.some(({ changed }) => changed) ? `\n\n${CHANGED}` : ''}`);
  return { healthy: false, report: [report, found, list(results.map(({ text }) => text)), `Issue: #${number}`].filter(Boolean).join('\n\n') };
}

async function main() {
  const { FACTORY_TOKEN, GITHUB_TOKEN, GITHUB_REPOSITORY: tool, RUN_URL } = process.env;
  const refuse = () => { throw new Error('The key FACTORY_TOKEN is missing'); };
  // Without a token, gh would take the one of the robot, which sees almost nothing.
  const github = FACTORY_TOKEN ? connect(FACTORY_TOKEN) : { api: refuse, find: refuse };
  const { healthy, report } = await protect({ github, local: connect(GITHUB_TOKEN), tool, wait: () => setTimeout(60_000) }, RUN_URL);
  console.log(report);
  if (!healthy) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
