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
const GATE = `repos/${PLANTS}/environments/gate`;
const ONLY = { protected_branches: false, custom_branch_policies: true };
const main = { id: 1, name: 'main', type: 'branch' };
const env = (list = [main], more = {}) => ({ policy: ONLY, list, secrets: ['KEY'], rules: [], ...more });
const open = (more) => env([], { policy: null, ...more });
const TOOL_RULE = { type: 'pull_request', parameters: { required_approving_review_count: 1, require_code_owner_review: true, dismiss_stale_reviews_on_push: true } };
const project = { full_name: PLANTS, owner: { login: 'owner' }, topics: ['agent-team'], archived: false };
const refused = () => { throw new Error('Forbidden (HTTP 403)'); };

/** A GitHub that obeys: what is written is what is read next. `answers` come before its own. */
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
  const run = () => protect({ github, local: github, tool: TOOL, wait: async (time) => wait(time), log: (text) => logs.push(text) }, 'https://run');
  const limit = (repository, name) => (all[repository][name].policy ? all[repository][name].list.map((each) => `${each.type} ${each.name}`).join() : 'everything');
  return { run, all, issues, logs, limit, actions: github.actions, changes: () => github.actions().filter((line) => !line.includes(ISSUES)) };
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
  assert.equal(here.logs[0], 'Looked at: `owner/tool`, `owner/plants`');
  assert.match(here.logs[1], /`owner\/tool factory: main only, 1 keys`[^]*`owner\/plants typo: no key`[^]*`owner\/plants old: closed to other branches, 1 keys`/);
  let look = 1;
  const failing = (when) => () => (look === when ? refused() : { total_count: 0, secrets: [] });
  const twice = world({ answers: { [`GET repos/${TOOL}/actions/secrets.*`]: failing(1), [`GET repos/${PLANTS}/actions/secrets.*`]: failing(2) }, wait: () => { look = 2; } });
  assert.equal(await twice.run(), true);
  // But a project that the first look could not list is seen once only: its gap counts.
  look = 1;
  const late = await report({ answers: { 'GET user/repos.*': () => (look === 1 ? refused() : [project]), [`GET repos/${PLANTS}/rules/branches/main`]: [] }, wait: () => { look = 2; } });
  assert.match(late.body, /plants`, protection of `main`: no longer/);
  // A project created between the two looks, whose rules are not there yet.
  const second = { [`GET repos/${TOOL}/actions/secrets.*`]: failing(1), [`GET repos/${PLANTS}/rules/branches/main`]: () => (look === 2 ? [] : [{ type: 'update' }]) };
  const other = { ...project, full_name: TOOL.replace('tool', 'other') };
  look = 1;
  const born = world({ answers: { ...second, [`GET repos/${other.full_name}/rules/branches/main`]: [{ type: 'update' }], 'GET user/repos.*': () => (look === 1 ? [other] : [other, project]) }, wait: () => { look = 2; born.all[PLANTS].gate = env([]); } });
  born.all[other.full_name] = { gate: env(), staging: env(), production: env() };
  assert.equal(await born.run(), true);
  // One that was healthy at the first look is not being created: what it lost since counts.
  look = 1;
  const lost = world({ answers: { ...second, [`GET repos/${TOOL}/rules/branches/main`]: () => (look === 2 ? [] : [TOOL_RULE]) }, wait: () => { look = 2; lost.all[PLANTS].gate = env([]); } });
  assert.equal(await lost.run(), false);
  assert.match(lost.issues[0].body, /tool`, protection of `main`[^]*`gate`: open to nothing[^]*plants`, protection of `main`/);
  assert.deepEqual([here.actions(), twice.actions(), born.actions()], [[], [], []]);
});

test('puts the limit back, after writing the issue, and names the exposed keys', async () => {
  const tag = { id: 8, name: 'main', type: 'tag' };
  for (const factory of [open(), open({ policy: { protected_branches: true, custom_branch_policies: false } }), open({ list: [star] }), env([main, star]), env([tag])]) {
    const here = await report({ tool: { factory } });
    assert.equal(here.limit(TOOL, 'factory'), 'branch main');
    assert.deepEqual([here.actions()[0], here.actions().at(-1)], [`POST ${ISSUES}`, `PATCH ${ISSUES}/1`]);
    assert.ok(here.changes().every((line) => line.includes(FACTORY)));
    assert.match(here.body, /limited to `main` again, and read back[^]*Replace these keys: `KEY`/);
    assert.equal(await here.run(), true);
  }
});

test('never removes the others before main is really there, and tries again after an error', async () => {
  const here = await report({ plants: { gate: env([star]) } });
  assert.deepEqual(here.changes(), [`POST ${GATE}/deployment-branch-policies`, `DELETE ${GATE}/deployment-branch-policies/7`]);
  const ignored = await report({ plants: { gate: env([star]) }, answers: { [`POST ${GATE}/.*`]: null } });
  assert.match(ignored.body, /`gate`: \*\*not repaired\*\*, open to `branch \*`\. `GitHub did not add main`/);
  assert.equal(ignored.limit(PLANTS, 'gate'), 'branch *');

  let tries = 0;
  const shaky = world({ plants: { gate: open() }, answers: { [`POST ${GATE}/.*`]: (_, body) => { tries += 1; if (tries < 3) refused(); shaky.all[PLANTS].gate.list.push({ id: 9, ...body }); } } });
  await shaky.run();
  assert.equal(shaky.limit(PLANTS, 'gate'), 'branch main');
  const stuck = await report({ plants: { gate: open(), staging: open() }, answers: { [`POST ${GATE}/.*`]: refused } });
  assert.match(stuck.body, /`gate`: \*\*not repaired\*\*, open to nothing[^]*`staging`: limited to `main` again[^]*Settings, Environments/);
  // Someone empties the list while the issue is written: left as it is.
  const emptied = world({ plants: { gate: env([star]) }, answers: { [`POST ${ISSUES}`]: () => { emptied.all[PLANTS].gate.list = []; return { number: 1 }; }, 'PATCH .*': null } });
  await emptied.run();
  assert.deepEqual(emptied.changes(), []);
  assert.match(emptied.logs.at(-1), /not repaired[^]*closed to everyone meanwhile/);
  const lost = world({ plants: { gate: open() }, answers: { [`PUT ${GATE}`]: () => { lost.all[PLANTS].gate.policy = ONLY; refused(); } } });
  await lost.run(); // GitHub obeyed, but answered with an error.
  assert.equal(lost.limit(PLANTS, 'gate'), 'branch main');
  tries = 0;
  const gate = env([main, star]); // GitHub obeys at the last try, but answers with an error.
  const late = await report({ plants: { gate }, answers: { [`DELETE ${GATE}/.*`]: () => { tries += 1; if (tries === 3) gate.list = [main]; refused(); } } });
  assert.match(late.body, /`gate`: limited to `main` again/);
  const deaf = await report({ plants: { gate: env([main, star]) }, answers: { 'DELETE .*': null } });
  assert.match(deaf.body, /`gate`: \*\*not repaired\*\*[^]*still not limited/);
});

test('still names a key that was open at the first look only', async () => {
  for (const [later, gaps] of [[env(), 1], [env([], { policy: 'odd' }), 1], [env([]), 1]]) {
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

test('only reports the rest', async () => {
  const weak = (more) => ({ [`GET repos/${TOOL}/rules/branches/main`]: [{ ...TOOL_RULE, parameters: { ...TOOL_RULE.parameters, ...more } }] });
  const a = [`GET repos/${TOOL}/environments/a/secrets.*`];
  const cases = [
    [{ tool: { a: open(), usine: open({ secrets: ['OLD'] }) }, answers: { [a]: refused } }, /`a`: could not be read[^]*`usine`: not known, it holds `OLD`, and it is open to every branch and tag[^]*Replace these keys: `OLD`/],
    [{ plants: { gate: null } }, /`gate`: missing/],
    [{ plants: { gate: env([]) } }, /`gate`: open to nothing[^]*Told once[^]*No key to replace[^]*except for what is told once/],
    [{ plants: { gate: open({ rules: [{ type: 'wait_timer', wait_timer: 5 }] }) } }, /`gate`: \*\*not repaired\*\*, open to every branch and tag\. `It has other protections/],
    [{ answers: { [`GET repos/${PLANTS}/actions/secrets.*`]: { total_count: 1, secrets: [{ name: 'LOOSE' }] } } }, /every branch can read `LOOSE`/],
    [{ answers: { [`GET repos/${PLANTS}/rules/branches/main`]: [{ type: 'deletion' }] } }, /protection of `main`: no longer/],
    [{ answers: weak({ required_approving_review_count: 0 }) }, /protection of `main`: no longer/],
    [{ answers: weak({ dismiss_stale_reviews_on_push: false }) }, /protection of `main`: no longer/],
    [{ answers: weak({ require_code_owner_review: false }) }, /protection of `main`: no longer/],
    [{ answers: { [`GET repos/${TOOL}/environments\\?.*`]: { total_count: 101, environments: [{ name: 'factory' }] } } }, /Too many environments/],
    [{ answers: { [`GET repos/${TOOL}/environments\\?.*`]: { total_count: 0, environments: [] } } }, /The list of GitHub forgets factory/],
    [{ answers: { 'GET user/repos.*': [{ ...project, archived: true }] }, plants: { gate: open() } }, /archived, so it is not repaired/],
    [{ answers: { 'GET user/repos.*': [{ ...project, owner: { login: 'stranger' } }] }, plants: { gate: open() } }, /No project was found/],
  ];
  for (const [settings, expected] of cases) {
    const here = await report(settings);
    assert.match(here.body, expected);
    assert.deepEqual(here.changes(), []);
  }
});

test('never repairs on an answer that it could not read', async () => {
  const policies = (answer) => ({ [`GET ${FACTORY}/deployment.*`]: answer });
  const cases = [
    { [`GET ${FACTORY}`]: refused }, policies(refused), { [`GET ${FACTORY}`]: { name: 'factory' } },
    { [`GET ${FACTORY}`]: { deployment_branch_policy: { protected_branches: false, custom_branch_policies: false } } },
    policies({ total_count: 2, branch_policies: [star] }), policies({ total_count: 1, branch_policies: [{ name: '*' }] }), policies({ total_count: 1, branch_policies: [{ id: 1, name: 'main' }] }), policies({ message: 'odd' }),
  ];
  for (const answers of cases) {
    const here = await report({ answers });
    assert.match(here.body, /`factory`: could not be read, so nothing is repaired there/);
    assert.deepEqual(here.changes(), []);
  }
  const unnamed = await report({ tool: { factory: open() }, answers: { [`GET ${FACTORY}/secrets.*`]: refused } });
  assert.match(unnamed.body, /open to every branch and tag[^]*names of its keys could not be read[^]*Replace these keys: `every key of factory`/);
  assert.deepEqual(unnamed.changes(), []);
  assert.throws(() => openGitHub('').api('GET', 'user'), /FACTORY_TOKEN is missing/);
});

test('repairs nothing when the issue cannot be written, but shows the gap in the log', async () => {
  for (const answer of [refused, {}]) {
    const mute = world({ tool: { factory: open() }, answers: { [`POST ${ISSUES}`]: answer } });
    await assert.rejects(mute.run(), /403|could not be opened/);
    assert.deepEqual(mute.changes(), []);
    assert.match(mute.logs.at(-1), /open to every branch/);
  }
});

test('opens the same issue again while the gap stays, and a new one for each repair', async () => {
  const stays = await report({ tool: { factory: open() }, answers: { 'PUT .*': refused } });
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

  const again = await report({ tool: { factory: open() } });
  again.all[TOOL].factory = open();
  await again.run();
  assert.equal(again.issues.length, 2);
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
