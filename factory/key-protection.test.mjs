import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { fakeGitHub } from '../testing/fake-github.mjs';
import { readYaml } from '../testing/workflow.mjs';
import { openGitHub, protect } from './key-protection.mjs';

const TOOL = 'owner/tool';
const PLANTS = 'owner/plants';
const ISSUES = `repos/${TOOL}/issues`;
const FACTORY = `repos/${TOOL}/environments/factory`;
const ONLY = { protected_branches: false, custom_branch_policies: true };
const main = { id: 1, name: 'main', type: 'branch' };
const env = (list = [main], more = {}) => ({ policy: ONLY, list, secrets: ['KEY'], ...more });
const open = (more) => env([], { policy: null, ...more });
const TOOL_RULE = { type: 'pull_request', parameters: { required_approving_review_count: 1, require_code_owner_review: true, dismiss_stale_reviews_on_push: true } };
const project = { full_name: PLANTS, owner: { login: 'owner' }, topics: ['agent-team'], archived: false };
const refused = () => { throw new Error('Forbidden (HTTP 403)'); };

/** A GitHub that keeps its issues. `answers` come before its own. */
function world({ tool = {}, plants = {}, answers = {}, wait = () => {} } = {}) {
  const all = { [TOOL]: Object.defineProperties({ factory: env() }, Object.getOwnPropertyDescriptors(tool)), [PLANTS]: { gate: env(), staging: env(), production: env(), ...plants } };
  const issues = [];
  const logs = [];
  const repo = (path) => all[path.split('/').slice(1, 3).join('/')];
  const find = (path) => repo(path)[path.split('/')[4]] ?? (() => { throw new Error('Not Found (HTTP 404)'); })();
  const count = (field, items) => ({ total_count: items.length, [field]: items });
  const E = 'repos/[^/]+/[^/]+/environments';
  const github = fakeGitHub({
    ...answers,
    'GET user/repos.*page=1': Array(100).fill({ ...project, full_name: 'owner/other', topics: [] }),
    'GET user/repos.*': [project],
    [`GET ${E}\\?.*`]: (path) => count('environments', Object.entries(repo(path.replace('?', '/'))).filter(([, e]) => e).map(([name]) => ({ name }))),
    [`GET ${E}/[^/]+`]: (path) => ({ deployment_branch_policy: find(path).policy }),
    [`GET ${E}/[^/]+/deployment-branch-policies.*`]: (path) => count('branch_policies', find(path).list),
    [`GET ${E}/[^/]+/secrets.*`]: (path) => count('secrets', find(path).secrets.map((name) => ({ name }))),
    'GET repos/.*/actions/secrets.*': count('secrets', []),
    [`GET repos/${TOOL}/rules/branches/main`]: [TOOL_RULE],
    [`GET repos/${PLANTS}/rules/branches/main`]: [{ type: 'update' }],
    [`GET ${ISSUES}.*`]: () => structuredClone(issues),
    [`POST ${ISSUES}`]: (_, body) => { issues.unshift({ number: issues.length + 1, user: { login: 'github-actions[bot]' }, state: 'open', ...body }); return issues[0]; },
    [`PATCH ${ISSUES}/.*`]: (path, body) => Object.assign(issues.find(({ number }) => number === Number(path.split('/').at(-1))), body),
    ...answers, // Again: a key given twice keeps its first place and its last value.
  });
  const run = () => protect({ github, local: github, tool: TOOL, wait: async (time) => wait(time), log: (text) => logs.push(text) }, 'https://run');
  return { run, issues, logs, actions: github.actions };
}
/** Runs on a world with a gap, and returns it with the text of its issue. */
async function report(settings) {
  const here = world(settings);
  assert.equal(await here.run(), false);
  return { ...here, body: here.issues[0].body };
}
const star = { id: 7, name: '*', type: 'branch' };

test('says nothing when every key is for main only, or when a gap is seen only once', async () => {
  const here = world({ plants: { typo: open({ secrets: [] }), old: env() } });
  assert.equal(await here.run(), true);
  assert.deepEqual(here.logs, ['Looked at: `owner/tool`, `owner/plants`', 'Other environments that hold keys, closed to the other branches: `owner/plants old`']);
  let look = 1;
  const failing = (when) => () => (look === when ? refused() : { total_count: 0, secrets: [] });
  const twice = world({ answers: { [`GET repos/${TOOL}/actions/secrets.*`]: failing(1), [`GET repos/${PLANTS}/actions/secrets.*`]: failing(2) }, wait: () => { look = 2; } });
  assert.equal(await twice.run(), true);
  assert.deepEqual([here.actions(), twice.actions()], [[], []]);
});

test('names what is open, and the exposed keys, without changing anything', async () => {
  const tag = { id: 8, name: 'main', type: 'tag' };
  for (const factory of [open(), open({ policy: { protected_branches: true, custom_branch_policies: false } }), env([star]), env([main, star]), env([tag])]) {
    const here = await report({ tool: { factory } });
    assert.match(here.body, /`factory`: open to [^]*Replace these keys: `KEY`/);
    assert.deepEqual(here.actions(), [`POST ${ISSUES}`]);
  }
});

test('still names a key that was open at the first look only', async () => {
  for (const [later, gaps] of [[env(), 1], [env([], { policy: 'odd' }), 1], [env([]), 2], [open({ secrets: [] }), 2]]) {
    let factory = open();
    const { body, actions } = await report({ tool: { get factory() { return factory; } }, wait: () => { factory = later; } });
    assert.match(body, /`factory`: open to every branch and tag[^]*no longer all seen[^]*Replace these keys: `KEY`/);
    assert.equal(body.match(/^- /gm).length, gaps);
    assert.deepEqual(actions(), [`POST ${ISSUES}`]);
  }
  let look = 0; // The same outside any environment, and for an environment that is not known.
  const loose = { [`GET repos/${PLANTS}/actions/secrets.*`]: () => (look ? { total_count: 0, secrets: [] } : { total_count: 1, secrets: [{ name: 'LOOSE' }] }) };
  const { body } = await report({ answers: loose, tool: { get usine() { return look ? null : open({ secrets: ['OLD'] }); } }, wait: () => { look = 1; } });
  assert.match(body, /Replace these keys: `OLD`, `LOOSE`/);
  let list = [project]; // Without a second look at a project, its gap stays.
  const blind = await report({ plants: { gate: null }, answers: { 'GET user/repos.*': () => list ?? refused() }, wait: () => { list = null; } });
  assert.match(blind.body, /`gate`: missing/);
});

test('reports the rest', async () => {
  const weak = (more) => ({ [`GET repos/${TOOL}/rules/branches/main`]: [{ ...TOOL_RULE, parameters: { ...TOOL_RULE.parameters, ...more } }] });
  const a = [`GET repos/${TOOL}/environments/a/secrets.*`];
  const cases = [
    [{ tool: { a: open(), usine: open({ secrets: ['OLD'] }) }, answers: { [a]: refused } }, /`a`: could not be read[^]*`usine`: not known, it holds `OLD`, and it is open to every branch and tag[^]*Replace these keys: `OLD`/],
    [{ plants: { gate: null } }, /`gate`: missing/],
    [{ plants: { gate: env([]) } }, /`gate`: open to nothing[^]*Told once[^]*No key to replace[^]*except for what is told once/],
    [{ answers: { [`GET repos/${PLANTS}/actions/secrets.*`]: { total_count: 1, secrets: [{ name: 'LOOSE' }] } } }, /every branch can read `LOOSE`/],
    [{ answers: { [`GET repos/${PLANTS}/rules/branches/main`]: [{ type: 'deletion' }] } }, /protection of `main`: no longer/],
    [{ answers: weak({ required_approving_review_count: 0 }) }, /protection of `main`: no longer/],
    [{ answers: weak({ dismiss_stale_reviews_on_push: false }) }, /protection of `main`: no longer/],
    [{ answers: weak({ require_code_owner_review: false }) }, /protection of `main`: no longer/],
    [{ answers: { [`GET repos/${TOOL}/environments\\?.*`]: { total_count: 101, environments: [] } } }, /Too many environments/],
    [{ answers: { 'GET user/repos.*': [{ ...project, owner: { login: 'stranger' } }] }, plants: { gate: open() } }, /No project was found/],
  ];
  for (const [settings, expected] of cases) {
    const here = await report(settings);
    assert.match(here.body, expected);
  }
});

test('an answer that it could not read is never healthy', async () => {
  const policies = (answer) => ({ [`GET ${FACTORY}/deployment.*`]: answer });
  const cases = [
    { [`GET ${FACTORY}`]: refused }, policies(refused), { [`GET ${FACTORY}`]: { name: 'factory' } },
    { [`GET ${FACTORY}`]: { deployment_branch_policy: { protected_branches: false, custom_branch_policies: false } } },
    policies({ total_count: 2, branch_policies: [star] }), policies({ total_count: 1, branch_policies: [{ name: '*' }] }), policies({ message: 'odd' }),
  ];
  for (const answers of cases) {
    const here = await report({ answers });
    assert.match(here.body, /`factory`: could not be read/);
  }
  const unnamed = await report({ tool: { factory: open() }, answers: { [`GET ${FACTORY}/secrets.*`]: refused } });
  assert.match(unnamed.body, /open to every branch and tag[^]*names of its keys could not be read[^]*Replace these keys: `every key of factory`/);
  assert.throws(() => openGitHub('').api('GET', 'user'), /FACTORY_TOKEN is missing/);
});

test('shows the gap in the log when the issue cannot be written', async () => {
  for (const answer of [refused, {}]) {
    const mute = world({ tool: { factory: open() }, answers: { [`POST ${ISSUES}`]: answer } });
    await assert.rejects(mute.run(), /403|could not be opened/);
    assert.match(mute.logs.at(-1), /open to every branch/);
  }
});

test('opens the same issue again while the gap stays', async () => {
  const stays = await report({ tool: { factory: open() } });
  const reopened = async (change) => {
    Object.assign(stays.issues[0], { state: 'closed', ...change });
    await stays.run();
    return [stays.issues.length, stays.issues[0].state];
  };
  assert.deepEqual(await reopened(), [1, 'open']);
  assert.deepEqual(await reopened({ user: { login: 'agents' } }), [2, 'open']);
  assert.deepEqual(await reopened({ pull_request: {} }), [3, 'open']);
  assert.deepEqual(await reopened({ title: 'Other' }), [4, 'open']);
  const locked = await report({ plants: { gate: null }, answers: { 'PATCH .*': refused } });
  await locked.run(); // An issue that cannot open again: a new one.
  assert.equal(locked.issues.length, 2);

  const blocked = await report({ plants: { production: env([]) } }); // Perhaps on purpose: told once.
  blocked.issues[0].state = 'closed';
  assert.deepEqual([await blocked.run(), blocked.issues.length, blocked.issues[0].state], [true, 1, 'closed']);
});

test('names from outside cannot leave their quotes', async () => {
  const { body } = await report({ tool: { factory: env([main, { ...star, name: '`@all\n# x' }]) } });
  assert.match(body, /`branch {2}@all # x`/);
});

test('the check never holds the tag "stable" back', async () => {
  const { permissions, concurrency, jobs } = readYaml(await readFile(new URL('../.github/workflows/stable.yml', import.meta.url), 'utf8'));
  assert.deepEqual([permissions, concurrency, jobs.stable.needs, jobs.stable.steps.length], ['{}', undefined, undefined, 1]);
  assert.deepEqual([jobs.stable.concurrency.group, jobs.keys.concurrency.group], ['stable', 'key-protection']);
  assert.deepEqual([jobs.keys.permissions, jobs.keys.environment.name], [{ contents: 'read', issues: 'write' }, 'factory']);
});
