import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { AGENTS, DEPENDABOT, OWNER, STRANGERS } from '../testing/accounts.mjs';
import { fakeGitHub } from '../testing/fake-github.mjs';
import { createRepository } from '../testing/pending-repository.mjs';
import { prepare } from './prepare.mjs';
import { readAfterMerge } from './preview.mjs';

const HERE = 'repos/owner/app';
const DESCRIPTION = 'Closes #4\n\n## Verified\nEverything.\n\n## Not verified\nNothing.\n';
const CONDITIONS = { commands: ['npm run check'], maxLines: 400, maxReviews: 3, autoMerge: true };
const bytesOf = (value) => (Buffer.isBuffer(value) ? value : Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)));
const hash = (bytes) => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
const LINK = Symbol('link');
const link = (target) => ({ [LINK]: target });

/** The Git objects of a commit, as GitHub gives them, from a map of paths to contents or links. */
function objects(commit, contents) {
  const routes = {};
  const trees = { [commit]: [] };
  for (const [path, value] of Object.entries(contents)) {
    const [name, folder] = path.split('/').reverse();
    const id = folder ? `${commit}-${folder}` : commit;
    if (!trees[id]) {
      trees[id] = [];
      trees[commit].push({ path: folder, mode: '040000', type: 'tree', sha: id });
    }
    const bytes = bytesOf(value[LINK] ?? value);
    trees[id].push({ path: name, mode: value[LINK] ? '120000' : '100644', type: 'blob', sha: hash(bytes) });
    routes[`GET ${HERE}/git/blobs/${hash(bytes)}`] = { encoding: 'base64', content: bytes.toString('base64') };
  }
  for (const [id, tree] of Object.entries(trees)) routes[`GET ${HERE}/git/trees/${id}`] = { tree, truncated: false };
  return routes;
}

async function replace(path, target) {
  await rm(path);
  await symlink(target, path);
}

/** A change as the tests write it, in the form that Git's answer takes in preview.mjs. */
const change = (file) => {
  const { filename, previous_filename: previous, status, changes = 5 } = typeof file === 'string' ? { filename: file } : file;
  return [...(previous ? [{ path: previous, lines: 0, removed: true }] : []), { path: filename, lines: changes, removed: status === 'removed' }];
};

async function run({ pr = {}, files = ['src/App.tsx'], state = 'active', hosting, withoutApproval, testsWithoutApproval, conditions = CONDITIONS, reviews = [], main = {}, branch = {}, routes = {}, merged = { normal: true, content: '[]' }, readAfterMerge = async () => ({ tests: [], files: files.flatMap(change), ...merged }) } = {}) {
  const github = fakeGitHub({
    [`GET ${HERE}/pulls/7`]: { state: 'open', draft: false, mergeable: true, body: DESCRIPTION, user: AGENTS, head: { sha: 'abc' }, ...pr, base: { ref: 'main', repo: { owner: OWNER }, ...pr.base } },
    [`GET ${HERE}/git/ref/heads/main`]: { object: { sha: 'base' } },
    ...objects('base', { 'conditions.json': conditions, '.github/CODEOWNERS': '/package.json @owner\n/conditions.json @owner\n', ...main }),
    ...objects('abc', branch),
    [`GET ${HERE}/issues/4`]: { title: 'Button', body: 'Criterion: a button.' },
    [`GET ${HERE}/issues/7`]: { title: 'feat: button', body: DESCRIPTION, pull_request: {} },
    ...routes,
    [`GET ${HERE}/pulls/7/reviews.*`]: reviews,
  });
  const { result, brief } = await prepare(7, { github, repository: 'owner/app', agentsAccountId: AGENTS.id, state, hosting, withoutApproval, testsWithoutApproval, url: 'https://example.com', readAfterMerge });
  const sent = (path) => github.calls.filter((call) => call.method === 'POST' && call.path === `${HERE}/${path}`).map(({ body }) => body);
  return { result, brief, statuses: sent('statuses/abc').map((status) => status.state), reviews: sent('pulls/7/reviews').map(({ body }) => body) };
}

test('prepares an ordinary change, on the commit of main that will be checked', async () => {
  const { brief, statuses } = await run();
  assert.deepEqual(brief, { number: 7, sha: 'abc', base: 'base', commands: ['npm run check'], parts: ['1/1'], maxReviews: 3, sensitive: [], targets: ['staging'] });
  assert.deepEqual(statuses, ['pending']);
});

test('splits the acceptance tests between the machines that main asks for, and leaves none out', async () => {
  const { brief } = await run({ conditions: { ...CONDITIONS, machines: 2 }, branch: { 'conditions.json': CONDITIONS } });
  assert.deepEqual(brief.parts, ['1/2', '2/2']);
});

test('reads the conditions on main, never in the pull request', async () => {
  const { brief } = await run({ files: ['conditions.json'], branch: { 'conditions.json': { ...CONDITIONS, commands: ['true'] } } });
  assert.deepEqual(brief.commands, ['npm run check']);
  assert.match(brief.sensitive[0], /conditions\.json/);
});

test('stops when the conditions are missing', async () => {
  await assert.rejects(run({ conditions: '' }), /missing or unreadable/);
});

test('does nothing for a draft, a closed pull request, another branch, a pause or a conflict', async () => {
  for (const pr of [{ draft: true }, { state: 'closed' }, { base: { ref: 'other' } }]) {
    const ignored = await run({ pr });
    assert.deepEqual([ignored.brief, ignored.statuses], [undefined, []]);
  }
  const paused = await run({ state: 'paused' });
  assert.deepEqual([paused.brief, paused.statuses], [undefined, ['pending']]);
  const conflict = await run({ pr: { mergeable: false } });
  assert.deepEqual([conflict.brief, conflict.statuses], [undefined, ['failure']]);
});

test('refuses the pull request of a stranger before anything else, and says it once', async () => {
  for (const user of STRANGERS) {
    // Paused, broken rules, conflict: who opened it comes first.
    for (const more of [{}, { state: 'paused' }, { pr: { user, mergeable: false, body: '' } }]) {
      const refused = await run({ pr: { user }, withoutApproval: ['owner/app'], hosting: 'none', readAfterMerge: () => assert.fail('its code was read'), ...more });
      assert.deepEqual([refused.brief, refused.statuses], [undefined, []]); // The commit may be one of ours.
      assert.match(refused.reviews[0], /Refused: only the owner, the agents and Dependabot/);
      const again = await run({ pr: { user, head: { sha: 'new' } }, reviews: [{ user: { login: 'github-actions[bot]' }, body: refused.reviews[0] }] });
      assert.deepEqual([again.brief, again.reviews], [undefined, []]);
    }
  }
});

test('handles the pull requests of the owner, the agents and Dependabot, by number and not by name', async () => {
  for (const user of [OWNER, AGENTS, DEPENDABOT, { ...AGENTS, login: 'renamed' }]) assert.ok((await run({ pr: { user } })).brief, user.login);
});

test('knows the number of the account of the agents, and the gate gives it to its first step', async () => {
  const { gate } = JSON.parse(await readFile(new URL('../settings.json', import.meta.url), 'utf8'));
  assert.ok(Number.isInteger(gate.agentsAccountId));
  assert.match(await readFile(new URL('gate.mjs', import.meta.url), 'utf8'), /agentsAccountId: settings\.agentsAccountId,/);
});

test('refuses broken rules before running anything, and says it once per commit', async () => {
  const refused = await run({ pr: { body: 'Closes #4' } });
  assert.deepEqual([refused.brief, refused.statuses], [undefined, ['failure']]);
  assert.match(refused.reviews[0], /Broken rules/);
  const again = await run({ pr: { body: 'Closes #4' }, reviews: [{ user: { login: 'github-actions[bot]' }, body: refused.reviews[0] }] });
  assert.deepEqual([again.statuses, again.reviews], [['failure'], []]);
});

test('refuses a mission that does not exist, or that is a pull request', async () => {
  for (const mission of ['Closes #999', 'refs #999', 'Closes #7']) {
    const refused = await run({ pr: { body: DESCRIPTION.replace('Closes #4', mission) } });
    assert.deepEqual([refused.brief, refused.statuses], [undefined, ['failure']], mission);
    assert.match(refused.reviews[0], /Broken rules\n\n- The mission #\d+ is not an issue of this repository/);
  }
  // Dependabot has no mission, and quotes the descriptions of others.
  for (const body of ['Bumps vite.', 'Closes #999']) assert.ok((await run({ pr: { body, user: DEPENDABOT } })).brief);
  // No answer is not a missing mission: the gate fails, without a verdict.
  const routes = { [`GET ${HERE}/issues/4`]: () => { throw new Error('HTTP 502'); } };
  await assert.rejects(run({ routes }), /502/);
});

test('sees a test that was moved away', async () => {
  assert.equal((await run({ files: [{ filename: 'src/old.ts', previous_filename: 'specs/home.spec.ts' }] })).brief, undefined);
  assert.match((await run({ files: [{ filename: 'docs/films.ts', previous_filename: 'specs/films.ts' }] })).brief.sensitive[0], /specs\/films\.ts/);
});

test('takes the changed files from the commits, never from the number of the pull request', async (t) => {
  const { address, base, sha } = await createRepository(t, (at) => writeFile(at('package.json'), '{}'));
  // Another branch while the gate reads, then back: the list of GitHub looks harmless.
  const routes = { [`GET ${HERE}/pulls/7/files.*`]: [{ filename: 'docs/notes.md', changes: 1 }] };
  const both = { main: { 'package.json': {} }, branch: { 'package.json': {} } };
  const { brief } = await run({ ...both, routes, readAfterMerge: ({ path }) => readAfterMerge({ address, base, sha, path }) });
  assert.match(brief.sensitive[0], /package\.json/);
  // No list, no merge.
  await assert.rejects(run({ routes, merged: { normal: true, content: '[]', files: undefined } }));
});

test('only counts the pending titles that the merge would add', async () => {
  const main = { 'specs/pending.json': ['A'] };
  const list = (titles) => ({ normal: true, content: JSON.stringify(titles) });
  // main removed B after the branch was created, as in Cinedex 18: the merge does not bring it back.
  assert.ok((await run({ main, merged: list(['A']) })).brief);
  const added = await run({ main, merged: list(['A', 'C']) });
  assert.equal(added.brief, undefined);
  assert.match(added.reviews[0], /Added: C\./);
  // Touching a test along with the code stays refused, even when main moved on.
  const files = ['src/App.tsx', 'specs/home.spec.ts'];
  assert.match((await run({ files, main, merged: list(['A']) })).reviews[0], /changes acceptance tests along with the code/);
  const conflict = await run({ main, merged: { conflict: true } });
  assert.deepEqual([conflict.brief, conflict.statuses], [undefined, ['failure']]);
});

test('refuses a list of pending tests that is a link, or in a linked folder', async (t) => {
  const pending = join('specs', 'pending.json');
  for (const [name, change] of Object.entries({
    // Git reads the link as an empty list, a program reads the title behind it.
    'link named like an empty list': async (at) => {
      await writeFile(at('specs', '[]'), '["new"]');
      await replace(at(pending), '[]');
    },
    'two links in a row': async (at) => {
      await writeFile(at('specs', 'real.json'), '["new"]');
      await symlink('real.json', at('specs', '[]'));
      await replace(at(pending), '[]');
    },
    'linked folder': async (at) => {
      await rename(at('specs'), at('other'));
      await symlink('other', at('specs'));
    },
  })) {
    const { address, base, sha } = await createRepository(t, change);
    const main = { 'specs/pending.json': [] };
    const refused = await run({ main, readAfterMerge: ({ path }) => readAfterMerge({ address, base, sha, path }) });
    assert.deepEqual([refused.brief, refused.statuses], [undefined, ['failure']], name);
    assert.match(refused.reviews[0], /must be a normal file/, name);
  }
});

test('refuses the file that npm would read instead of the lock file, but lets it be removed', async () => {
  assert.match((await run({ files: ['npm-shrinkwrap.json'] })).reviews[0], /Remove it/);
  assert.ok((await run({ files: [{ filename: 'npm-shrinkwrap.json', status: 'removed' }] })).brief);
});

test('reads the acceptance tests as they would be once merged, on both sides', async (t) => {
  const outside = (at) => writeFile(at('specs', 'a.spec.ts'), "import { title } from '../docs/home';\n");
  const { address, base, sha } = await createRepository(t, outside);
  const refused = await run({ files: ['specs/a.spec.ts'], readAfterMerge: ({ path }) => readAfterMerge({ address, base, sha, path }) });
  assert.equal(refused.brief, undefined);
  assert.match(refused.reviews[0], /specs\/a\.spec\.ts uses "\.\.\/docs\/home"/);
});

test('compares the acceptance tests of main with those left by the merge', async (t) => {
  const write = (at) => writeFile(at('specs', 'home.spec.ts'), "test('Shows', async () => {});\n");
  const examined = async (branch, main) => {
    const { address, base, sha } = await createRepository(t, branch, main);
    return (await run({ readAfterMerge: ({ path }) => readAfterMerge({ address, base, sha, path }) })).brief.sensitive;
  };
  // Added to main since the branch started: the merge keeps it.
  assert.deepEqual(await examined((at) => writeFile(at('notes.md'), 'a'), write), []);
  const deleted = async (at, git) => {
    git('switch', '--quiet', 'main');
    await write(at);
    git('add', '.');
    git('commit', '--quiet', '-m', 'test');
    git('switch', '--quiet', '-C', 'work');
    await rm(at('specs', 'home.spec.ts'));
  };
  assert.deepEqual(await examined(deleted), ['acceptance test deleted or renamed ("Shows")']);
});

test('asks for the owner until automatic merges are on', async () => {
  assert.match((await run({ conditions: { ...CONDITIONS, autoMerge: false } })).brief.sensitive[0], /are off/);
});

test('only deploys what changes the application, and ships a new version', async () => {
  for (const files of [['docs/PRODUCT.md', 'README.md'], ['specs/a.spec.ts', 'specs/pending.json']]) {
    assert.deepEqual((await run({ files })).brief.targets, []);
  }
  const versions = { main: { 'package.json': { version: '1.0.0' } }, branch: { 'package.json': { version: '1.1.0' } } };
  assert.deepEqual((await run({ files: ['package.json', 'CHANGELOG.md'], ...versions })).brief.targets, ['staging', 'production']);
});

test('starts no deployment for a project without hosting, and reads its package.json as before', async () => {
  const versions = { main: { 'package.json': { version: '1.0.0' } }, branch: { 'package.json': { version: '1.1.0' } } };
  for (const change of [{}, { files: ['package.json'], ...versions }]) {
    assert.deepEqual((await run({ ...change, hosting: 'none' })).brief.targets, []);
  }
  // Removed, it would block the gate for good once the hosting is given back.
  await assert.rejects(run({ files: ['package.json'], main: versions.main, hosting: 'none' }), SyntaxError);
  // The variable of a project that has none reaches the gate empty.
  for (const hosting of [undefined, '']) assert.deepEqual((await run({ files: ['package.json'], ...versions, hosting })).brief.targets, ['staging', 'production']);
});

test('gives the gate the variable that the factory sets', async () => {
  const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');
  assert.match(await read('../.github/workflows/project-gate.yml'), /STEP: prepare\n(?: +[A-Z_]+: .*\n)* +HOSTING: \$\{\{ vars\.HOSTING \}\}/);
  assert.match(await read('gate.mjs'), /hosting: env\.HOSTING/);
});

const LISTED = { withoutApproval: ['owner/app'] };
const ALONE = { ...LISTED, hosting: 'none' };

test('a project of the list waits for nothing that holds the others back', async () => {
  const deleted = { tests: [], testsBefore: [{ path: 'specs/home.spec.ts', content: "test('Shows', async () => {});" }] };
  for (const [change, reason] of [
    [{ files: ['package.json'], main: { 'package.json': {} }, branch: { 'package.json': {} } }, /reserved files \(package\.json\)/],
    [{ files: ['docs/PRODUCT.md'] }, /reserved files \(docs\/PRODUCT\.md\)/],
    [{ files: ['specs/support.ts'] }, /reserved files \(specs\/support\.ts\)/],
    [{ files: [{ filename: 'src/App.tsx', changes: 401 }] }, /401 changed lines/],
    [{ files: ['specs/home.spec.ts'], merged: { normal: true, content: '[]', ...deleted } }, /acceptance test deleted/],
  ]) {
    const { brief } = await run({ ...change, ...ALONE });
    assert.deepEqual([brief.alone, brief.sensitive], [true, []]);
    // With hosting, a version could go online without the owner: the list has no effect.
    for (const hosting of [undefined, '', 'None']) assert.match((await run({ ...change, ...LISTED, hosting })).brief.sensitive.join(), reason);
    // Another project, or a name that only looks like it.
    for (const withoutApproval of [undefined, [], ['owner/other', 'owner/app2', 'owner/ap', 'other/app', 'owner/APP']]) {
      const other = await run({ ...change, withoutApproval, hosting: 'none' });
      assert.match(other.brief.sensitive.join(), reason);
      assert.equal('alone' in other.brief, false);
    }
  }
});

test('a project of the list still waits when automatic merges are off', async () => {
  assert.match((await run({ ...ALONE, conditions: { ...CONDITIONS, autoMerge: false } })).brief.sensitive.join(), /are off/);
});

test('a project of the list can never change what reaches a key, the conditions, or what its agents obey', async () => {
  for (const file of [
    '.github/workflows/gate.yml', '.github/workflows/new.yml', '.github/CODEOWNERS', '.github', '.GitHub/workflows/x.yml', 'conditions.json', 'Conditions.json',
    '.claude/settings.json', 'Pendula/.claude/settings.json', '.claude', '.mcp.json', 'CLAUDE.md', 'Pendula/CLAUDE.local.md', 'docs/agents.md', 'docs/LEARNINGS.md', '.gitleaks.toml', '.gitleaksignore',
    { filename: '.github/workflows/gate.yml', status: 'removed' },
    { filename: 'docs/gate.yml', previous_filename: '.github/workflows/gate.yml', status: 'renamed' },
    { filename: '.github/workflows/x.yml', previous_filename: 'docs/x.yml', status: 'renamed' },
  ]) {
    const change = { files: ['Pendula/Core.lean', file], branch: { 'conditions.json': CONDITIONS } };
    const refused = await run({ ...change, ...ALONE });
    assert.deepEqual([refused.brief, refused.statuses], [undefined, ['failure']], JSON.stringify(file));
    assert.match(refused.reviews[0], /cannot change in a project that merges without approval/);
    assert.ok((await run(change)).brief);
  }
  for (const file of ['github/x.yml', 'docs/conditions.json', '.gitignore', 'my.github/x', 'docs/DECISIONS.md', 'scripts/check.sh']) {
    assert.ok((await run({ files: [file], ...ALONE })).brief, file);
  }
});

test('the list holds Pendula and nothing else, and the gate reads it', async () => {
  const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');
  assert.deepEqual(JSON.parse(await read('../settings.json')).withoutApproval, ['shoyencode/pendula']);
  assert.match(await read('gate.mjs'), /prepare\(number, \{[^}]*\n    withoutApproval,\n/);
});

const TESTS = ['owner/app'];
const FREE = ['specs/home.spec.ts', 'specs/pending.json', 'specs/fixtures/github.json', 'docs/DESIGN.md', 'docs/DECISIONS.md'];

test('a change of tests alone waits for nothing in the project that allows it, whatever its size', async () => {
  const files = FREE.map((filename) => ({ filename, changes: 500 }));
  const { sensitive, testsAlone, targets } = (await run({ files, testsWithoutApproval: TESTS })).brief;
  assert.deepEqual([sensitive, testsAlone, targets], [[], true, []]);
  for (const testsWithoutApproval of [undefined, [], ['owner/other', 'owner/app2', 'other/app', 'owner/APP']]) {
    const { brief } = await run({ files, testsWithoutApproval });
    assert.equal('testsAlone' in brief, false);
    assert.match(brief.sensitive.join(), /reserved files \(specs\/fixtures\/github\.json\),2500 changed lines/);
  }
});

test('one file that is not named as free brings back every rule', async () => {
  for (const file of [
    'specs/support.ts', 'specs/support.js', 'specs/passkey.ts', 'specs/pending.json.ts', 'specs/fixtures/other.json', 'specs/fixtures/github.json.ts', 'specs/deep/a.spec.ts',
    'specs/a.spec.js', 'specs', 'docs', 'docs/SECURITY.md', 'docs/security.md', 'docs/PRODUCT.md', 'docs/LEARNINGS.md', 'docs/GITHUB_KEY.md', 'docs/CLAUDE.md', 'docs/agents.md',
    'docs/tool.ts', 'docs/deep/a.md', 'docs/a.md\n', 'README.md', 'CHANGELOG.md', 'my/docs/a.md', '.github/a.md',
    { filename: 'specs/a.spec.ts', previous_filename: 'specs/support.ts', status: 'renamed' },
  ]) {
    const { brief } = await run({ files: [{ filename: 'specs/pending.json', changes: 500 }, file], testsWithoutApproval: TESTS });
    assert.equal('testsAlone' in brief, false, JSON.stringify(file));
    assert.match(brief.sensitive.join(), /changed lines/, JSON.stringify(file));
  }
  // Documents alone are not tests.
  assert.match((await run({ files: [{ filename: 'docs/DECISIONS.md', changes: 900 }], testsWithoutApproval: TESTS })).brief.sensitive.join(), /900 changed lines/);
  // Nor does it let tests change along with the code.
  assert.equal((await run({ files: [...FREE, 'src/App.tsx'], testsWithoutApproval: TESTS })).brief, undefined);
});

test('a change of tests alone still waits for a deleted test, a reserved file, or when automatic merges are off', async () => {
  const testsBefore = [{ path: 'specs/home.spec.ts', content: "test('Shows', async () => {});" }];
  for (const [change, reason] of [
    [{ merged: { normal: true, content: '[]', tests: [], testsBefore } }, /acceptance test deleted/],
    [{ main: { '.github/CODEOWNERS': '/docs/DESIGN.md @owner\n' } }, /reserved files \(docs\/DESIGN\.md\)/],
    [{ conditions: { ...CONDITIONS, autoMerge: false } }, /are off/],
  ]) assert.match((await run({ files: FREE, testsWithoutApproval: TESTS, ...change })).brief.sensitive.join(), reason);
});

test('only Project Monitor lets its tests merge alone, and the gate gives that list to its first step', async () => {
  const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');
  assert.deepEqual(JSON.parse(await read('../settings.json')).testsWithoutApproval, ['shoyencode/project-monitor']);
  assert.match(await read('gate.mjs'), /prepare\(number, \{[^}]*\n    testsWithoutApproval,\n/);
});

const PADDING = ' '.repeat(2 ** 20);
const RESERVED = `${'#'.repeat(2 ** 20)}\n/src/ @owner\n`;

test('reads each file whole, however large', async () => {
  const conditions = JSON.stringify({ ...CONDITIONS, maxLines: 1 }) + PADDING;
  assert.match((await run({ conditions })).brief.sensitive[0], /over the limit of 1/);
  assert.match((await run({ main: { '.github/CODEOWNERS': RESERVED } })).brief.sensitive[0], /reserved files \(src\/App\.tsx\)/);
  assert.ok((await run({ main: { 'specs/pending.json': `["A"]${PADDING}` }, merged: { normal: true, content: '["A"]' } })).brief);
  const version = (number) => ({ 'package.json': JSON.stringify({ version: number }) + PADDING });
  assert.deepEqual((await run({ files: ['package.json'], main: version('1.0.0'), branch: version('1.1.0') })).brief.targets, ['staging', 'production']);
});

test('stops when it does not get the whole file, or gets something else', async () => {
  const large = `GET ${HERE}/git/blobs/${hash(bytesOf(RESERVED))}`;
  const path = '.github/CODEOWNERS';
  const cases = {
    'link': { main: { [path]: link('../docs/reserved') } },
    'linked folder': { routes: { [`GET ${HERE}/git/trees/base`]: { tree: [...objects('base', { 'conditions.json': CONDITIONS })[`GET ${HERE}/git/trees/base`].tree, { path: '.github', mode: '120000', sha: 'other' }] } } },
    'folder': { routes: { [`GET ${HERE}/git/trees/base-.github`]: { tree: [{ path: 'CODEOWNERS', mode: '040000', sha: 'other' }] } } },
    'submodule': { routes: { [`GET ${HERE}/git/trees/base-.github`]: { tree: [{ path: 'CODEOWNERS', mode: '160000', sha: 'other' }] } } },
    'content cut near its end': { main: { [path]: RESERVED }, routes: { [large]: { content: bytesOf(RESERVED).subarray(0, -9).toString('base64') } } },
    'folder listed in part': { routes: { [`GET ${HERE}/git/trees/base-.github`]: { tree: [], truncated: true } } },
  };
  for (const [name, options] of Object.entries(cases)) await assert.rejects(run(options), /CODEOWNERS on main cannot be read whole/, name);
});

// Once on main, what the gate cannot read stops every pull request, its own correction included.
test('reads a list of main that is not in UTF-8, so that it can be corrected', async () => {
  const main = { 'specs/pending.json': Buffer.from('["caf\xe9"]', 'latin1') };
  assert.ok((await run({ files: ['specs/pending.json'], main, merged: { normal: true, content: '["café"]' } })).brief);
});

test('stops a link before it replaces a file that every check reads', async () => {
  for (const path of ['conditions.json', '.github/CODEOWNERS']) {
    await assert.rejects(run({ files: [path], branch: { [path]: link('docs/real') } }), /in this branch cannot be read whole, or is a link/, path);
  }
});
