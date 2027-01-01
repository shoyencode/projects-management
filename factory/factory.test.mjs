import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { fakeGitHub } from '../testing/fake-github.mjs';
import { GATE_POLICY, RULESETS } from './create-repo.mjs';
import { handle, readOutline, readRepo, readRequest } from './factory.mjs';

const HERE = 'repos/owner/factory';
const REPO = 'repos/owner/plants';
const SHEET = { number: 4, labels: [{ name: 'project' }], body: '## Validated outline\n\nA single page.\n\n## Follow-up\n\n- Reserve 1' };
const LINK = { user: { login: 'github-actions[bot]' }, body: 'Repository of the project\n\n<!-- factory: {"repo":"owner/plants"} -->' };
const context = {
  repository: 'owner/factory',
  attempt: '1',
  creation: {
    owner: 'owner',
    agentsAccount: 'agents',
    variables: { STATE: 'active' },
    secrets: { gate: { CLAUDE_CODE_OAUTH_TOKEN: 'secret-claude' }, staging: { HOST: 'secret-host' } },
  },
};

function setUp({ github = {}, comments = [] } = {}) {
  const hosting = [];
  return {
    hosting,
    agents: fakeGitHub(),
    local: fakeGitHub({ [`GET ${HERE}/issues/4`]: SHEET, [`GET ${HERE}/issues/4/comments.*`]: comments }),
    github: fakeGitHub({
      [`GET ${REPO}/interaction-limits`]: { limit: 'collaborators_only', expires_at: '2027-07-01T00:00:00Z' },
      'GET user': { id: 7, login: 'owner', name: 'Full Name' },
      [`GET ${REPO}/labels.*`]: [{ name: 'bug' }],
      [`GET ${REPO}/rulesets`]: [],
      [`GET ${REPO}/actions/policies`]: { policies: [] },
      [`GET ${REPO}/keys`]: [{ id: 3, title: 'gate' }, { id: 4, title: 'other' }],
      [`GET ${REPO}/environments/.*/deployment-branch-policies`]: { branch_policies: [] },
      [`GET ${REPO}/git/ref/heads/main`]: { object: { sha: 'empty' } },
      [`POST ${REPO}/git/(trees|commits)`]: { sha: 'new' },
      [`PUT ${REPO}/collaborators/agents`]: { id: 77 },
      ...github,
    }),
    host: {
      checkName: async (name) => hosting.push(`check ${name}`),
      address: async (name, target) => `https://${name}-${target}.example`,
      undoRemoval: 'Undo within 7 days.',
      remove: async (name) => {
        hosting.push(`remove ${name}`);
        return [name, `${name}-db (id 123)`];
      },
    },
  };
}
const request = { label: { name: 'new-repo' }, issue: { number: 9, labels: [], body: '- **Sheet**: #4\n- **Name**: `plants`\n- **Description**: Each plant’s water' } };
const state = (name, sender = 'agents') => ({ label: { name }, sender: { login: sender }, issue: { ...SHEET, labels: [{ name: 'project' }, { name }] } });
const messages = ({ local }, number) => local.calls.filter(({ path }) => path === `${HERE}/issues/${number}/comments`).map(({ body }) => body?.body).filter(Boolean);

test('reads a request, whatever the Markdown around it', () => {
  const expected = { sheet: 4, name: 'plants', description: 'Each plant’s water' };
  assert.deepEqual(readRequest(request.issue.body), expected);
  assert.deepEqual(readRequest('Sheet : https://github.com/owner/factory/issues/4\nName: plants\nDescription: Each plant’s water'), expected);
  assert.equal(readRequest('Sheet: #4\nName: plants\nDescription: <script>{x}</script> "ok"').description, 'script x /script ok');
  for (const body of ['Name: plants', 'Sheet: #4\nName: ../other\nDescription: a', 'Sheet: #4\nName: Plants\nDescription: a', 'Sheet: #4\nName: plants']) {
    assert.throws(() => readRequest(body), /is missing/);
  }
});

test('only takes "none" as a hosting', () => {
  const read = (line) => () => readRequest(`${request.issue.body}\n${line}`).hosting;
  // projects/main.md shows the line between backquotes.
  for (const line of ['Hosting: none', '- **Hosting**: None', '`Hosting: none`', '+ Hosting: none', '4. Hosting: `none`\r\n']) assert.equal(read(line)(), 'none', line);
  // Ignored, one of these would give the key of the host without a word.
  for (const line of ['Hosting: nothing', 'Hosting: cloudflare', 'Hosting: none for now', 'Hosting:', 'Hosting none', '`Hosting` = none', '_Hosting_: none', '__Hosting__: none']) assert.throws(read(line), /can only say "none"/, line);
  assert.equal(read('It needs no hosting: none at all')(), undefined);
});

test('only takes "private" or "public" as a visibility', () => {
  const read = (line) => () => readRequest(`${request.issue.body}\n${line}`).visibility;
  for (const line of ['Visibility: private', '- **Visibility**: Private', '`Visibility: private`', '4. Visibility: `private`\r\n']) assert.equal(read(line)(), 'private', line);
  assert.equal(read('Visibility: public')(), 'public');
  assert.equal(read('')(), undefined);
  // Ignored, one of these would publish the repository without a word.
  for (const line of ['Visibility: secret', 'Visibility: not public', 'Visibility: private for now', 'Visibility:', 'Visibility private', 'Visibility: public\nVisibility: private', 'Repository visibility: private', 'Private: yes', 'Visibilty: private', 'Visibilité : privé', 'a) Visibility: private']) {
    assert.throws(read(line), /Only one line can speak of the visibility/, line);
  }
  assert.throws(() => readRequest(`${request.issue.body}. Visibility: private`), /Only one line/);
  assert.equal(readRequest('Sheet: #4\nName: plants\nDescription: Private read-only dashboard').visibility, undefined);
});

test('asks for the line when the outline speaks of a private repository', async () => {
  const withOutline = (outline) => {
    const run = setUp();
    run.local = fakeGitHub({ [`GET ${HERE}/issues/4`]: { ...SHEET, body: `## Validated outline\n\n${outline}` } });
    return run;
  };
  for (const outline of ['Free Cloudflare plan, private repository.', '**Repository**: private at first', 'Private repo on GitHub', 'Repo: private', '**Visibility**: private']) {
    const run = withOutline(outline);
    await assert.rejects(handle(request, run, context), /speaks of a private repository/);
    assert.deepEqual(run.github.actions(), []);
    await handle(ask('Visibility: private'), withOutline(outline), context);
  }
  const described = { ...request, issue: { ...request.issue, body: 'Sheet: #4\nName: plants\nDescription: Plants, in a private repo' } };
  await assert.rejects(handle(described, setUp(), context), /speaks of a private repository/);
  for (const outline of ['Private dashboard, public repository.', 'Private report for members.']) await handle(request, withOutline(outline), context);
});

test('keeps the validated outline only', () => {
  assert.equal(readOutline(SHEET.body), 'A single page.');
  assert.equal(readOutline('Free text'), 'Free text');
});

test('creates a repository, files first and rules last', async () => {
  const run = setUp();
  await handle(request, run, context);
  const actions = run.github.actions();
  const rank = (action) => {
    const index = actions.indexOf(action);
    assert.notEqual(index, -1, `missing: ${action}`);
    return index;
  };
  assert.deepEqual(run.hosting, ['check plants']);
  assert.ok(rank('POST user/repos') < rank(`PUT ${REPO}/topics`));
  assert.ok(rank(`PATCH ${REPO}/git/refs/heads/main`) < rank(`POST ${REPO}/rulesets`));
  assert.ok(rank(`POST ${REPO}/rulesets`) < rank(`PUT ${REPO}/collaborators/agents`), 'agents only join a protected repository');
  assert.ok(rank('SECRET owner/plants/gate/CLAUDE_CODE_OAUTH_TOKEN') > rank(`POST ${REPO}/environments/gate/deployment-branch-policies`));
  assert.equal(run.github.calls.find(({ path }) => path === 'user/repos').body.private, false);
  assert.deepEqual(run.agents.actions(), ['PATCH user/repository_invitations/77']);
  assert.match(messages(run, 9)[0], /Repository ready: `owner\/plants`/);
  assert.equal(readRepo([{ user: { login: 'github-actions[bot]' }, body: messages(run, 4)[0] }]), 'owner/plants');
});

const ask = (line) => ({ ...request, issue: { ...request.issue, body: `${request.issue.body}\n${line}` } });
const PUBLIC_ONLY = /interaction-limits|actions\/policies|pull_request_creation_policy/;

test('closes a public repository to strangers before anything is written there, and lets its gate start before the agents join', async () => {
  const run = setUp();
  await handle(request, run, context);
  const actions = run.github.actions();
  assert.deepEqual(actions.slice(0, 3), ['POST user/repos', `PATCH ${REPO}`, `PUT ${REPO}/interaction-limits`]);
  const [, lock, limit] = run.github.calls.filter(({ method }) => method !== 'GET');
  assert.equal(lock.body.pull_request_creation_policy, 'collaborators_only');
  assert.equal(lock.body.security_and_analysis.secret_scanning_push_protection.status, 'enabled');
  assert.deepEqual(limit.body, { limit: 'collaborators_only', expiry: 'six_months' });
  const policy = actions.indexOf(`POST ${REPO}/actions/policies`);
  assert.ok(policy !== -1 && policy < actions.indexOf(`PUT ${REPO}/collaborators/agents`));
  assert.match(messages(run, 9)[0], /Public\. .*Two settings are left to the owner/);
});

test('signs the first commits with the account, never with the full name of the owner', async () => {
  const run = setUp();
  await handle(request, run, context);
  const commits = run.github.calls.filter(({ path, body }) => body?.message && path.startsWith(REPO));
  assert.deepEqual(commits.map(({ method, path }) => `${method} ${path}`), [`PUT ${REPO}/contents/README.md`, `POST ${REPO}/git/commits`]);
  for (const { body } of commits) {
    for (const person of [body.author, body.committer]) assert.deepEqual(person, { name: 'owner', email: '7+owner@users.noreply.github.com' });
  }
  // GitHub would sign this one itself, with the full name.
  assert.equal(run.github.calls.find(({ path }) => path === 'user/repos').body.auto_init, undefined);
});

test('allows in the policy every event that starts the gate of a project', async () => {
  const gate = await readFile(new URL('../template/.github/workflows/gate.yml', import.meta.url), 'utf8');
  const events = [...gate.match(/^on:\n([\s\S]*?)^\S/m)[1].matchAll(/^ {2}(\w+):/gm)].map(([, event]) => event);
  assert.deepEqual(GATE_POLICY.rules[0].parameters.allowed_events.toSorted(), events.toSorted());
});

test('goes on when the whole account already has a limit, and stops on any other refusal', async () => {
  const refuse = (code) => setUp({ github: { [`PUT ${REPO}/interaction-limits`]: () => { throw new Error(`GitHub: refused (HTTP ${code})`); } } });
  const limited = refuse(409);
  await handle(request, limited, context);
  assert.match(messages(limited, 9)[0], /Repository ready/);
  assert.match(messages(limited, 9)[0], /Only collaborators can write there, until 2027-07-01/);
  const weak = refuse(409);
  weak.github = fakeGitHub({ [`GET ${REPO}/interaction-limits`]: { limit: 'existing_users', expires_at: '2027-07-01T00:00:00Z' }, [`PUT ${REPO}/interaction-limits`]: () => { throw new Error('GitHub: refused (HTTP 409)'); } });
  await assert.rejects(handle(request, weak, context), /Strangers can write in owner\/plants/);
  const refused = refuse(403);
  await assert.rejects(handle(request, refused, context), /HTTP 403/);
  assert.ok(!refused.github.actions().some((action) => /git\/|collaborators/.test(action)), 'nothing is written in an open repository');
});

test('creates a private repository when asked, without what only a public one can have', async () => {
  const run = setUp();
  await handle(ask('Visibility: private'), run, context);
  assert.equal(run.github.calls.find(({ path }) => path === 'user/repos').body.private, true);
  assert.doesNotMatch(JSON.stringify(run.github.calls), PUBLIC_ONLY);
  assert.match(messages(run, 9)[0], /^Private\.$/m);
});

test('never changes the visibility of a repository that exists', async () => {
  const existing = (isPrivate) => setUp({
    github: { [`GET ${REPO}`]: { private: isPrivate, homepage: 'https://github.com/owner/factory/issues/4' }, [`GET ${REPO}/contents/.*`]: {}, [`GET ${REPO}/actions/policies`]: { policies: [{ name: 'Gate' }] } },
  });
  for (const line of ['', 'Visibility: public']) {
    const closed = existing(true);
    await handle(ask(line), closed, context);
    assert.doesNotMatch(JSON.stringify(closed.github.calls), PUBLIC_ONLY);
    assert.ok(!closed.github.calls.some(({ body }) => body?.private !== undefined || body?.visibility !== undefined));
    assert.match(messages(closed, 9)[0], /^Private\.$/m);
  }
  const open = existing(false);
  await handle(request, open, context);
  assert.ok(open.github.actions().includes(`PUT ${REPO}/interaction-limits`));
  assert.ok(!open.github.actions().includes(`POST ${REPO}/actions/policies`), 'the policy of the owner stays');
  const refused = existing(false);
  await assert.rejects(handle(ask('Visibility: private'), refused, context), /already public/);
  assert.deepEqual(refused.github.actions(), []);
});

const withoutHosting = { ...request, issue: { ...request.issue, body: `${request.issue.body}\nHosting: none` } };
const ENVIRONMENTS = `${REPO}/environments`;
const EXISTING = { [`GET ${REPO}`]: { homepage: 'https://github.com/owner/factory/issues/4' }, [`GET ${REPO}/contents/.*`]: {} };

test('gives a project with an application its key and its staging, as long as nothing says otherwise', async () => {
  const run = setUp();
  await handle(request, run, context);
  const actions = run.github.actions();
  assert.ok(actions.includes('SECRET owner/plants/staging/HOST'));
  assert.equal(actions.at(-1), `POST ${REPO}/actions/workflows/deploy.yml/dispatches`);
  assert.doesNotMatch(actions.join(), /HOSTING|environments\/.*\/secrets/);
});

test('gives a project without hosting no key of the host, starts no deployment, and still limits its environments', async () => {
  const run = setUp({ github: { [`GET ${ENVIRONMENTS}/staging/secrets.*`]: { secrets: [] } } });
  await handle(withoutHosting, run, context);
  const actions = run.github.actions();
  assert.doesNotMatch(JSON.stringify(run.github.calls), /secret-host|deploy\.yml\/dispatches/);
  assert.equal(run.github.calls.find(({ path }) => path === 'owner/plants/HOSTING').body, 'none');
  assert.ok(actions.includes('SECRET owner/plants/gate/CLAUDE_CODE_OAUTH_TOKEN'));
  assert.ok(actions.includes(`POST ${ENVIRONMENTS}/staging/deployment-branch-policies`));
  assert.ok(!actions.some((action) => action.startsWith('DELETE') && action.includes('/secrets/')));
  for (const number of [4, 9]) assert.match(messages(run, number)[0], /No hosting/);
  assert.doesNotMatch(messages(run, 9)[0], /undefined|Staging/);
  assert.equal(readRepo([{ user: { login: 'github-actions[bot]' }, body: messages(run, 4)[0] }]), 'owner/plants');
});

test('takes the hosting away from an existing project: the gate knows first, and only the key of the host goes', async () => {
  const run = setUp({ github: { ...EXISTING, [`GET ${ENVIRONMENTS}/staging/secrets.*`]: { secrets: [{ name: 'HOST' }, { name: 'OTHER' }] } } });
  await handle(withoutHosting, run, context);
  const actions = run.github.actions();
  assert.deepEqual(actions.filter((action) => action.includes('/secrets/')), [`DELETE ${ENVIRONMENTS}/staging/secrets/HOST`]);
  // The application is not removed: the sheet must not say that nothing is online.
  assert.match(messages(run, 4)[0], /An application already online stays there, without updates/);
  assert.ok(actions.indexOf('VARIABLE owner/plants/HOSTING') < actions.indexOf(`DELETE ${ENVIRONMENTS}/staging/secrets/HOST`));
});

test('gives the hosting back when the line is gone, to the owner only', async () => {
  const github = { ...EXISTING, [`GET ${REPO}/actions/variables/HOSTING`]: { value: 'none' } };
  // The last one is an old label of the owner, run again by someone else.
  for (const [sender, attempt] of [[undefined, '1'], [{ login: 'agents' }, '1'], [{ login: 'owner' }, '2'], [{ login: 'owner' }, undefined]]) {
    const refused = setUp({ github });
    await assert.rejects(handle({ ...request, sender }, refused, { ...context, attempt }), /Only the owner/);
    assert.doesNotMatch(refused.github.actions().join(), /HOSTING|SECRET|deploy\.yml/);
  }
  const run = setUp({ github });
  await handle({ ...request, sender: { login: 'owner' } }, run, context);
  const actions = run.github.actions();
  assert.ok(actions.includes(`DELETE ${REPO}/actions/variables/HOSTING`));
  assert.ok(actions.includes('SECRET owner/plants/staging/HOST'));
  assert.equal(actions.at(-1), `POST ${REPO}/actions/workflows/deploy.yml/dispatches`);
});

test('never shows a secret in an answer', async () => {
  const run = setUp();
  await handle(request, run, context);
  assert.doesNotMatch(JSON.stringify(run.local.calls), /secret-/);
});

test('can run again on its own repository, without rewriting the files', async () => {
  const run = setUp({
    github: { [`GET ${REPO}`]: { homepage: 'https://github.com/owner/factory/issues/4' }, [`GET ${REPO}/contents/.*`]: {}, [`GET ${REPO}/rulesets`]: [{ id: 5, name: 'Only the gate writes to main' }] },
  });
  await handle(request, run, context);
  const actions = run.github.actions();
  assert.ok(!actions.includes('POST user/repos'));
  assert.ok(!actions.includes(`PATCH ${REPO}/git/refs/heads/main`));
  assert.ok(actions.includes(`PUT ${REPO}/rulesets/5`));
  assert.deepEqual(actions.filter((action) => action.startsWith('DELETE')), [`DELETE ${REPO}/keys/3`], 'replaces its own key only');
});

test('refuses the name of another project', async () => {
  const run = setUp({ github: { [`GET ${REPO}`]: { topics: ['agent-team'], homepage: 'https://github.com/owner/factory/issues/2' } } });
  await assert.rejects(handle(request, run, context), /already exists/);
  assert.deepEqual(run.github.actions(), []);
});

test('leaves the other repositories of the owner alone', async () => {
  const run = setUp({ github: { [`GET ${REPO}`]: { topics: [] } }, comments: [LINK] });
  await assert.rejects(handle(request, run, context), /already exists/);
  await assert.rejects(handle(state('closed'), run, context), /leaving it alone/);
  assert.deepEqual(run.github.actions(), []);
});

test('refuses a request that points to something else than a project sheet', async () => {
  const run = setUp();
  run.local = fakeGitHub({ [`GET ${HERE}/issues/4`]: { ...SHEET, labels: [] } });
  await assert.rejects(handle(request, run, context), /not a project sheet/);
  assert.deepEqual(run.github.actions(), []);
});

test('pauses, then resumes the open pull requests', async () => {
  const routes = { [`GET ${REPO}`]: { topics: ['agent-team'] }, [`GET ${REPO}/pulls.*`]: [{ number: 12 }, { number: 13 }] };
  const paused = setUp({ github: routes, comments: [LINK] });
  await handle(state('paused'), paused, context);
  assert.deepEqual(paused.github.calls.filter(({ method }) => method !== 'GET').map(({ path, body }) => [path, body]), [['owner/plants/STATE', 'paused']]);
  // A gate that already read the state goes on: do not promise more.
  assert.deepEqual(messages(paused, 4), ['Project paused. A change already being checked can still merge, for about 10 minutes. The application stays online.']);

  const resumed = setUp({ github: routes, comments: [LINK] });
  await handle(state('active'), resumed, context);
  assert.deepEqual(resumed.github.calls.filter(({ path }) => path.includes('gate.yml')).map(({ body }) => body.inputs.pr), ['12', '13']);
});

test('starts a workflow again after a server error of GitHub, and never says that all is ready without it', async (t) => {
  t.mock.method(globalThis, 'setTimeout', (go) => go());
  for (const [event, comments, routes, workflow] of [
    [request, [], {}, 'deploy.yml'],
    [state('active'), [LINK], { [`GET ${REPO}`]: { topics: ['agent-team'] }, [`GET ${REPO}/pulls.*`]: [{ number: 12 }] }, 'gate.yml'],
  ]) {
    const start = `POST ${REPO}/actions/workflows/${workflow}/dispatches`;
    const tries = (run) => run.github.actions().filter((action) => action === start).length;
    let failures = 1;
    const answer = () => {
      if (failures-- > 0) throw new Error('GitHub, api: gh: Failed to run workflow dispatch (HTTP 500)');
      return null;
    };
    const run = setUp({ github: { ...routes, [start]: answer }, comments });
    await handle(event, run, context);
    assert.equal(tries(run), 2, workflow);
    assert.match(messages(run, 4).join(), /Repository of the project|Project active/);

    failures = Infinity;
    const down = setUp({ github: { ...routes, [start]: answer }, comments });
    await assert.rejects(handle(event, down, context), /HTTP 500/, workflow);
    assert.deepEqual([tries(down), messages(down, 4), messages(down, 9)], [4, [], []], workflow);
  }
});

test('closes a project: read-only, without a copy of its database', async () => {
  const run = setUp({ github: { [`GET ${REPO}`]: { topics: ['agent-team'] } }, comments: [LINK] });
  await handle(state('closed'), run, context);
  assert.deepEqual(run.github.actions(), ['VARIABLE owner/plants/STATE', `PATCH ${REPO}`]);
  assert.deepEqual(run.github.calls.at(-1).body, { archived: true });
});

test('does nothing for a project without a repository', async () => {
  const run = setUp();
  await handle(state('active'), run, context);
  assert.deepEqual([run.github.calls, messages(run, 4)], [[], []]);
});

test('ignores a repository link written by someone else', () => {
  assert.equal(readRepo([{ user: { login: 'agents' }, body: LINK.body.replace('plants', 'other') }, LINK]), 'owner/plants');
});

const PLANTS = { full_name: 'owner/plants', topics: ['agent-team'], homepage: 'https://github.com/owner/factory/issues/4' };

test('only deletes an application for the owner, without a copy, and says how to undo it', async () => {
  const github = { [`GET ${REPO}`]: { ...PLANTS, archived: true } };
  const refused = setUp({ github, comments: [LINK] });
  await assert.rejects(handle(state('delete-app', 'agents'), refused, context), /Only the owner/);
  assert.deepEqual([refused.hosting, refused.github.actions()], [[], []]);

  const run = setUp({ github, comments: [LINK] });
  await handle(state('delete-app', 'owner'), run, context);
  assert.deepEqual(run.hosting, ['remove plants']);
  assert.match(messages(run, 4)[0], /plants-db \(id 123\).*7 days/);
  assert.deepEqual(run.github.actions(), [`PATCH ${REPO}`, `PATCH ${REPO}`]);
  assert.deepEqual(run.github.calls.at(-1).body, { archived: true });
});

test('never deletes again when an old request of the owner is started again', async () => {
  for (const attempt of ['2', undefined]) {
    const run = setUp({ github: { [`GET ${REPO}`]: PLANTS }, comments: [LINK] });
    await assert.rejects(handle(state('delete-app', 'owner'), run, { ...context, attempt }), /started again/);
    assert.deepEqual([run.hosting, run.github.actions()], [[], []]);
  }
});

test('never deletes the application of another sheet, whatever the comment says', async () => {
  // Anyone who can write here can edit the comment of the factory. The last two answer with the right sheet, under another name.
  const other = { ...PLANTS, full_name: 'owner/other', homepage: 'https://github.com/owner/factory/issues/2', archived: true };
  for (const [repo, details] of [
    ['owner/other', other],
    ['agents/other', { ...PLANTS, full_name: 'agents/other' }],
    ['owner/other/../plants', PLANTS],
  ]) {
    const run = setUp({ github: { [`GET repos/${repo}`]: details }, comments: [{ ...LINK, body: LINK.body.replace('owner/plants', repo) }] });
    await assert.rejects(handle(state('delete-app', 'owner'), run, context), /does not belong to this sheet/, repo);
    assert.deepEqual([run.hosting, run.github.actions()], [[], []]);
  }
});

test('gives the gate its own key, and nobody else can change main', async () => {
  const run = setUp();
  await handle(request, run, context);
  const { body: key } = run.github.calls.find(({ method, path }) => method === 'POST' && path === `${REPO}/keys`);
  const { body: secret } = run.github.calls.find(({ path }) => path === 'owner/plants/gate/GATE_KEY');
  assert.match(key.key, /^ssh-ed25519 AAAAC3NzaC1lZDI1NTE5/);
  assert.equal(key.read_only, false);
  assert.match(secret, /BEGIN OPENSSH PRIVATE KEY/);
  assert.doesNotMatch(JSON.stringify(run.local.calls), /PRIVATE KEY/);

  const [gate, history] = RULESETS;
  assert.deepEqual([gate.rules, gate.bypass_actors.map(({ actor_type }) => actor_type)], [[{ type: 'update' }], ['DeployKey']]);
  assert.equal(history.bypass_actors, undefined);
});
