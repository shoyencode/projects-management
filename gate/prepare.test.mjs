import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fakeGitHub } from '../testing/fake-github.mjs';
import { prepare } from './prepare.mjs';

const HERE = 'repos/owner/app';
const DESCRIPTION = 'Closes #4\n\n## Verified\nEverything.\n\n## Not verified\nNothing.\n';
const CONDITIONS = { commands: ['npm run check'], maxLines: 400, maxReviews: 3, autoMerge: true };
const encode = (value) => ({ content: Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64') });

async function run({ pr = {}, files = ['src/App.tsx'], state = 'active', conditions = CONDITIONS, reviews = [], routes = {}, merged = null } = {}) {
  const github = fakeGitHub({
    ...routes,
    [`GET ${HERE}/pulls/7`]: { state: 'open', draft: false, mergeable: true, body: DESCRIPTION, user: { login: 'agents' }, head: { sha: 'abc' }, base: { ref: 'main' }, ...pr },
    [`GET ${HERE}/git/ref/heads/main`]: { object: { sha: 'base' } },
    [`GET ${HERE}/contents/conditions.json\\?ref=base`]: encode(conditions),
    [`GET ${HERE}/contents/.github/CODEOWNERS\\?ref=base`]: encode('/package.json @owner\n/conditions.json @owner\n'),
    [`GET ${HERE}/pulls/7/files.*`]: files.map((file) => ({ changes: 5, ...(typeof file === 'string' ? { filename: file } : file) })),
    [`GET ${HERE}/pulls/7/reviews.*`]: reviews,
  });
  const { result, brief } = await prepare(7, { github, repository: 'owner/app', state, url: 'https://example.com', readAfterMerge: async () => merged });
  const sent = (path) => github.calls.filter((call) => call.method === 'POST' && call.path === `${HERE}/${path}`).map(({ body }) => body);
  return { result, brief, statuses: sent('statuses/abc').map((status) => status.state), reviews: sent('pulls/7/reviews').map(({ body }) => body) };
}

test('prepares an ordinary change, on the commit of main that will be checked', async () => {
  const { brief, statuses } = await run();
  assert.deepEqual(brief, { number: 7, sha: 'abc', base: 'base', commands: ['npm run check'], maxReviews: 3, sensitive: [], targets: ['staging'] });
  assert.deepEqual(statuses, ['pending']);
});

test('reads the conditions on main, never in the pull request', async () => {
  const routes = { [`GET ${HERE}/contents/conditions.json\\?ref=abc`]: encode({ ...CONDITIONS, commands: ['true'] }) };
  const { brief } = await run({ files: ['conditions.json'], routes });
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

test('refuses broken rules before running anything, and says it once per commit', async () => {
  const refused = await run({ pr: { body: 'Closes #4' } });
  assert.deepEqual([refused.brief, refused.statuses], [undefined, ['failure']]);
  assert.match(refused.reviews[0], /Broken rules/);
  const again = await run({ pr: { body: 'Closes #4' }, reviews: [{ user: { login: 'github-actions[bot]' }, body: refused.reviews[0] }] });
  assert.deepEqual([again.statuses, again.reviews], [['failure'], []]);
});

test('sees a test that was moved away', async () => {
  assert.equal((await run({ files: [{ filename: 'src/old.ts', previous_filename: 'specs/home.spec.ts' }] })).brief, undefined);
});

test('only counts the pending titles that the merge would add', async () => {
  const lists = (main, branch) => ({
    [`GET ${HERE}/contents/specs/pending.json\\?ref=base`]: encode(main),
    [`GET ${HERE}/contents/specs/pending.json\\?ref=abc`]: encode(branch),
  });
  // main removed B after the branch was created, as in Cinedex 18: the merge does not bring it back.
  assert.ok((await run({ routes: lists(['A'], ['A', 'B']), merged: '["A"]' })).brief);
  // The branch adds C, whatever main did meanwhile.
  const added = await run({ routes: lists(['A'], ['A', 'B', 'C']), merged: '["A", "C"]' });
  assert.equal(added.brief, undefined);
  assert.match(added.reviews[0], /Added: C\./);
  // Without an answer from the merge, the list of the branch counts.
  assert.equal((await run({ routes: lists(['A'], ['A', 'B']) })).brief, undefined);
  // Touching a test along with the code stays refused, even when main moved on.
  const files = ['src/App.tsx', 'specs/home.spec.ts'];
  assert.match((await run({ files, routes: lists(['A'], ['A', 'B']), merged: '["A"]' })).reviews[0], /changes acceptance tests along with the code/);
});

test('asks for the owner until automatic merges are on', async () => {
  assert.match((await run({ conditions: { ...CONDITIONS, autoMerge: false } })).brief.sensitive[0], /are off/);
});

test('only deploys what changes the application, and ships a new version', async () => {
  for (const files of [['docs/PRODUCT.md', 'README.md'], ['specs/a.spec.ts', 'specs/pending.json']]) {
    assert.deepEqual((await run({ files })).brief.targets, []);
  }
  const routes = {
    [`GET ${HERE}/contents/package.json\\?ref=base`]: encode({ version: '1.0.0' }),
    [`GET ${HERE}/contents/package.json\\?ref=abc`]: encode({ version: '1.1.0' }),
  };
  assert.deepEqual((await run({ files: ['package.json', 'CHANGELOG.md'], routes })).brief.targets, ['staging', 'production']);
});
