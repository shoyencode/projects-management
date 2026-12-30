import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { fakeGitHub } from '../testing/fake-github.mjs';
import { readYaml } from '../testing/workflow.mjs';
import { protect } from './key-protection.mjs';

const TOOL = 'owner/tool';
const PLANTS = 'owner/plants';
const ISSUES = `repos/${TOOL}/issues`;
const FACTORY = `repos/${TOOL}/environments/factory`;
const GATE = `repos/${PLANTS}/environments/gate`;
const ONLY = { protected_branches: false, custom_branch_policies: true };
const main = { id: 1, name: 'main', type: 'branch' };
const env = (list = [main], more = {}) => ({ policy: ONLY, list, secrets: ['KEY'], rules: [], ...more });
const open = (more) => env([], { policy: null, ...more });
const TOOL_RULE = { type: 'pull_request', parameters: { required_approving_review_count: 1, require_code_owner_review: true, dismiss_stale_reviews_on_push: true } };
const project = { full_name: PLANTS, owner: { login: 'owner' }, topics: ['agent-team'], archived: false };
const refused = () => { throw new Error('Forbidden (HTTP 403)'); };

/** A GitHub that obeys: what is written is what is read next. `answers` come before its own. */
function world({ tool = {}, plants = {}, answers = {} } = {}) {
  const all = { [TOOL]: { factory: env(), ...tool }, [PLANTS]: { gate: env(), staging: env(), production: env(), ...plants } };
  const issues = [];
  const repo = (path) => all[path.split('/').slice(1, 3).join('/')];
  const find = (path) => repo(path)[path.split('/')[4]] ?? (() => { throw new Error('Not Found (HTTP 404)'); })();
  const count = (field, items) => ({ total_count: items.length, [field]: items });
  const E = 'repos/[^/]+/[^/]+/environments';
  const github = fakeGitHub({
    ...answers,
    'GET user/repos.*': [project, { ...project, full_name: 'owner/other', topics: [] }],
    [`GET ${E}\\?.*`]: (path) => count('environments', Object.entries(repo(path.replace('?', '/'))).filter(([, e]) => e).map(([name]) => ({ name }))),
    [`GET ${E}/[^/]+`]: (path) => ({ deployment_branch_policy: find(path).policy, protection_rules: find(path).rules }),
    [`GET ${E}/[^/]+/deployment-branch-policies.*`]: (path) => count('branch_policies', find(path).list),
    [`GET ${E}/[^/]+/secrets.*`]: (path) => count('secrets', find(path).secrets.map((name) => ({ name }))),
    'GET repos/.*/actions/secrets.*': count('secrets', []),
    [`GET repos/${TOOL}/rules/branches/main`]: [TOOL_RULE],
    [`GET repos/${PLANTS}/rules/branches/main`]: [{ type: 'update' }],
    [`PUT ${E}/[^/]+`]: (path, body) => { find(path).policy = body.deployment_branch_policy; },
    [`POST ${E}/.*`]: (path, body) => { find(path).list.push({ id: 90, ...body }); },
    [`DELETE ${E}/.*`]: (path) => { find(path).list = find(path).list.filter(({ id }) => id !== Number(path.split('/').at(-1))); },
    [`GET ${ISSUES}.*`]: () => structuredClone(issues),
    [`POST ${ISSUES}`]: (_, body) => { issues.unshift({ number: issues.length + 1, user: { login: 'github-actions[bot]' }, state: 'open', ...body }); return issues[0]; },
    [`PATCH ${ISSUES}/.*`]: (path, body) => Object.assign(issues.find(({ number }) => number === Number(path.split('/').at(-1))), body),
    ...answers, // Again: a key given twice keeps its first place and its last value.
  });
  const run = () => protect({ github, local: github, tool: TOOL, wait: async () => {} }, 'https://run');
  return { run, all, issues, actions: github.actions, changes: () => github.actions().filter((line) => !line.includes(ISSUES)) };
}

test('says nothing and changes nothing when every key is for main only', async () => {
  const here = world({ plants: { typo: open({ secrets: [] }) } });
  assert.deepEqual(await here.run(), { healthy: true, report: 'Looked at: `owner/tool`, `owner/plants`' });
  assert.deepEqual(here.actions(), []);
  // Looked at twice: a short failure is no gap.
  here.all[PLANTS].gate = null;
  const run = here.run();
  here.all[PLANTS].gate = env();
  assert.match((await run).report, /is gone/);
  assert.deepEqual(here.actions(), []);
});

test('puts the limit back, after writing the issue, and names the exposed keys', async () => {
  const branch = { id: 7, name: 'claude/*', type: 'branch' };
  const tag = { id: 8, name: 'main', type: 'tag' };
  for (const broken of [open(), open({ policy: { protected_branches: true, custom_branch_policies: false } }), open({ list: [branch] }), env([main, branch]), env([tag]), env([])]) {
    const here = world({ tool: { factory: broken } });
    const exposed = broken.policy !== ONLY || broken.list.length > 0;
    assert.equal((await here.run()).healthy, false);
    const { policy, list } = here.all[TOOL].factory;
    assert.deepEqual([policy, list.map(({ name, type }) => `${type} ${name}`)], [ONLY, ['branch main']]);
    assert.deepEqual([here.actions()[0], here.actions().at(-1)], [`POST ${ISSUES}`, `PATCH ${ISSUES}/1`]);
    assert.ok(here.changes().every((line) => line.includes(FACTORY)));
    assert.match(here.issues[0].body, /limited to `main` again, and read back/);
    assert.equal(/Replace these keys: `KEY`/.test(here.issues[0].body), exposed);
    assert.equal((await here.run()).healthy, true);
  }
});

test('allows main before it removes the others, and leaves an environment with other protections', async () => {
  const here = world({ plants: { gate: env([{ id: 7, name: '*', type: 'branch' }]) } });
  await here.run();
  assert.deepEqual(here.changes(), [`POST ${GATE}/deployment-branch-policies`, `DELETE ${GATE}/deployment-branch-policies/7`]);
  const waits = world({ plants: { gate: open({ rules: [{ type: 'wait_timer', wait_timer: 5 }] }) } });
  await waits.run();
  assert.match(waits.issues[0].body, /`gate`: \*\*not repaired\*\*\. `It has other protections/);
  assert.deepEqual(waits.changes(), []);
});

test('only reports the rest', async () => {
  const weak = { ...TOOL_RULE, parameters: { ...TOOL_RULE.parameters, required_approving_review_count: 0 } };
  const cases = [
    [{ tool: { usine: open({ secrets: ['OLD'] }) } }, /`usine`: not known, and it holds `OLD`\. It is open to every branch and tag[^]*Replace these keys: `OLD`/],
    [{ tool: { usine: env([main], { secrets: ['OLD'] }) } }, /`usine`: not known[^]*open to `main` only[^]*No key to replace/],
    [{ plants: { gate: null } }, /`gate`: missing/],
    [{ answers: { [`GET repos/${PLANTS}/actions/secrets.*`]: { total_count: 1, secrets: [{ name: 'LOOSE' }] } } }, /every branch can read `LOOSE`/],
    [{ answers: { [`GET repos/${PLANTS}/rules/branches/main`]: [{ type: 'deletion' }] } }, /`main` itself/],
    [{ answers: { [`GET repos/${TOOL}/rules/branches/main`]: [weak] } }, /`main` itself/],
    [{ answers: { 'GET user/repos.*': [{ ...project, archived: true }] }, plants: { gate: open() } }, /archived, so it is not repaired/],
  ];
  for (const [settings, expected] of cases) {
    const here = world(settings);
    await here.run();
    for (const text of [expected, /Nothing was changed/]) assert.match(here.issues[0].body, text);
    assert.deepEqual(here.changes(), []);
  }
});

test('never repairs on an answer that it could not read', async () => {
  const policies = (answer) => ({ [`GET ${FACTORY}/deployment.*`]: answer });
  const cases = [
    { [`GET ${FACTORY}`]: refused },
    policies(refused),
    { [`GET ${FACTORY}/secrets.*`]: refused },
    { [`GET ${FACTORY}`]: { name: 'factory' } },
    { [`GET ${FACTORY}`]: { deployment_branch_policy: { protected_branches: false, custom_branch_policies: false } } },
    policies({ total_count: 2, branch_policies: [{ id: 7, name: '*' }] }),
    policies({ total_count: 1, branch_policies: [{ name: '*' }] }),
    policies({ message: 'odd' }),
  ];
  for (const answers of cases) {
    const here = world({ answers, tool: { factory: env([]) } });
    await here.run();
    assert.match(here.issues[0].body, /`factory`: could not be read, so nothing is repaired there/);
    assert.deepEqual(here.changes(), []);
  }
  const list = world({ answers: { 'GET user/repos.*': refused }, tool: { factory: open() } });
  await list.run(); // One failed answer does not stop the repair of what was read.
  assert.match(list.issues[0].body, /list of the projects could not be read[^]*limited to `main` again/);
});

test('repairs nothing when the issue cannot be written, and says when a repair fails', async () => {
  const mute = world({ tool: { factory: open() }, answers: { [`POST ${ISSUES}`]: refused } });
  await assert.rejects(mute.run(), /403/);
  assert.deepEqual(mute.changes(), []);
  const partly = world({ plants: { gate: open(), staging: open() }, answers: { [`POST ${GATE}/.*`]: refused } });
  await partly.run();
  assert.match(partly.issues[0].body, /`gate`: \*\*not repaired, but partly changed\*\*[^]*`staging`: limited to `main` again/);
});

test('opens the same issue again while the gap stays, and a new one for each repair', async () => {
  const stays = world({ tool: { factory: open() }, answers: { 'PUT .*': refused } });
  await stays.run();
  stays.issues[0].state = 'closed';
  await stays.run();
  assert.deepEqual([stays.issues.length, stays.issues[0].state], [1, 'open']);
  stays.issues[0].user.login = 'agents';
  await stays.run();
  assert.equal(stays.issues.length, 2);
  const again = world({ tool: { factory: open() } });
  await again.run();
  again.all[TOOL].factory = open();
  await again.run();
  assert.equal(again.issues.length, 2);
});

test('the check never holds the tag "stable" back', async () => {
  const { permissions, concurrency, jobs } = readYaml(await readFile(new URL('../.github/workflows/stable.yml', import.meta.url), 'utf8'));
  assert.deepEqual([permissions, concurrency, jobs.stable.needs, jobs.stable.steps.length], ['{}', undefined, undefined, 1]);
  assert.deepEqual([jobs.stable.concurrency.group, jobs.keys.concurrency.group], ['stable', 'key-protection']);
  assert.deepEqual([jobs.keys.permissions, jobs.keys.environment.name], [{ contents: 'read', issues: 'write' }, 'factory']);
});
