import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { rename, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { fakeGitHub } from '../testing/fake-github.mjs';
import { createRepository } from '../testing/pending-repository.mjs';
import { prepare } from './prepare.mjs';
import { readAfterMerge } from './preview.mjs';

const HERE = 'repos/owner/app';
const DESCRIPTION = 'Closes #4\n\n## Verified\nEverything.\n\n## Not verified\nNothing.\n';
const CONDITIONS = { commands: ['npm run check'], maxLines: 400, maxReviews: 3, autoMerge: true };
const write = (value) => (Buffer.isBuffer(value) ? value : Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)));
const hash = (bytes) => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
const objects = new Map(); // What Git holds, by hash.
const store = (value) => {
  const bytes = write(value);
  objects.set(hash(bytes), { encoding: 'base64', content: bytes.toString('base64') });
  return hash(bytes);
};
/** What GitHub answers for a file, seen on the real one on 2026-12-29: no content from 1 MiB on, and what is not UTF-8 replaced. */
const encode = (value) => {
  const bytes = write(value);
  const small = bytes.length < 2 ** 20;
  return { type: 'file', size: bytes.length, sha: store(bytes), encoding: small ? 'base64' : 'none', content: small ? Buffer.from(bytes.toString()).toString('base64') : '' };
};
/** For a link: at most the first 1 MiB of the target, the size of that part, and the hash of the link. */
const encodeLink = (name, target) => {
  const start = write(target).subarray(0, 2 ** 20);
  return { type: 'file', size: start.length, sha: store(name), encoding: 'base64', content: start.toString('base64') };
};

async function replace(path, target) {
  await rm(path);
  await symlink(target, path);
}

/** A change as the tests write it, in the form that Git's answer takes in preview.mjs. */
const change = (file) => {
  const { filename, previous_filename: previous, status, changes = 5 } = typeof file === 'string' ? { filename: file } : file;
  return [...(previous ? [{ path: previous, lines: 0, removed: true }] : []), { path: filename, lines: changes, removed: status === 'removed' }];
};

async function run({ pr = {}, files = ['src/App.tsx'], state = 'active', conditions = CONDITIONS, reviews = [], routes = {}, merged = { normal: true, content: '[]' }, readAfterMerge = async () => ({ tests: [], files: files.flatMap(change), ...merged }) } = {}) {
  const github = fakeGitHub({
    ...routes,
    [`GET ${HERE}/pulls/7`]: { state: 'open', draft: false, mergeable: true, body: DESCRIPTION, user: { login: 'agents' }, head: { sha: 'abc' }, base: { ref: 'main' }, ...pr },
    [`GET ${HERE}/git/ref/heads/main`]: { object: { sha: 'base' } },
    [`GET ${HERE}/contents/conditions.json\\?ref=base`]: encode(conditions),
    [`GET ${HERE}/contents/.github/CODEOWNERS\\?ref=base`]: encode('/package.json @owner\n/conditions.json @owner\n'),
    [`GET ${HERE}/pulls/7/reviews.*`]: reviews,
    [`GET ${HERE}/git/blobs/.*`]: (path) => objects.get(path.split('/').at(-1)),
  });
  const { result, brief } = await prepare(7, { github, repository: 'owner/app', state, url: 'https://example.com', readAfterMerge });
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
  assert.match((await run({ files: [{ filename: 'docs/films.ts', previous_filename: 'specs/films.ts' }] })).brief.sensitive[0], /specs\/films\.ts/);
});

test('takes the changed files from the commits, never from the number of the pull request', async (t) => {
  const { address, base, sha } = await createRepository(t, (at) => writeFile(at('package.json'), '{}'));
  // Another branch while the gate reads, then back: the list of GitHub looks harmless.
  const routes = { [`GET ${HERE}/pulls/7/files.*`]: [{ filename: 'docs/notes.md', changes: 1 }], [`GET ${HERE}/contents/package.json\\?ref=.*`]: encode({}) };
  const { brief } = await run({ routes, readAfterMerge: ({ path }) => readAfterMerge({ address, base, sha, path }) });
  assert.match(brief.sensitive[0], /package\.json/);
  // No list, no merge.
  await assert.rejects(run({ routes, merged: { normal: true, content: '[]', files: undefined } }));
});

test('only counts the pending titles that the merge would add', async () => {
  const routes = { [`GET ${HERE}/contents/specs/pending.json\\?ref=base`]: encode(['A']) };
  const list = (titles) => ({ normal: true, content: JSON.stringify(titles) });
  // main removed B after the branch was created, as in Cinedex 18: the merge does not bring it back.
  assert.ok((await run({ routes, merged: list(['A']) })).brief);
  const added = await run({ routes, merged: list(['A', 'C']) });
  assert.equal(added.brief, undefined);
  assert.match(added.reviews[0], /Added: C\./);
  // Touching a test along with the code stays refused, even when main moved on.
  const files = ['src/App.tsx', 'specs/home.spec.ts'];
  assert.match((await run({ files, routes, merged: list(['A']) })).reviews[0], /changes acceptance tests along with the code/);
  const conflict = await run({ routes, merged: { conflict: true } });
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
    const routes = {
      [`GET ${HERE}/contents/specs/pending.json\\?ref=base`]: encode([]),
      [`GET ${HERE}/contents/specs/pending.json\\?ref=abc`]: encode(['new']), // What GitHub says when it follows the links.
    };
    const refused = await run({ routes, readAfterMerge: ({ path }) => readAfterMerge({ address, base, sha, path }) });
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

const PADDING = ' '.repeat(2 ** 20);
const RESERVED = `${'#'.repeat(2 ** 20)}\n/src/ @owner\n`;

test('reads each file whole, however large', async () => {
  const at = (path, value, ref = 'base') => ({ [`GET ${HERE}/contents/${path}\\?ref=${ref}.*`]: encode(value) });
  const conditions = JSON.stringify({ ...CONDITIONS, maxLines: 1 }) + PADDING;
  assert.match((await run({ routes: at('conditions.json', conditions) })).brief.sensitive[0], /over the limit of 1/);
  assert.match((await run({ routes: at('.github/CODEOWNERS', RESERVED) })).brief.sensitive[0], /reserved files \(src\/App\.tsx\)/);
  assert.ok((await run({ routes: at('specs/pending.json', `["A"]${PADDING}`), merged: { normal: true, content: '["A"]' } })).brief);
  const version = (number) => JSON.stringify({ version: number }) + PADDING;
  const routes = { ...at('package.json', version('1.0.0')), ...at('package.json', version('1.1.0'), 'abc') };
  assert.deepEqual((await run({ files: ['package.json'], routes })).brief.targets, ['staging', 'production']);
});

test('stops when what GitHub gives is not the whole file', async () => {
  const path = `GET ${HERE}/contents/.github/CODEOWNERS\\?ref=base.*`;
  const answers = {
    'link to a large file': { [path]: encodeLink('../large', RESERVED) },
    'link to a small file': { [path]: encodeLink('../small', '/src/ @owner') },
    'link that leads nowhere': { [path]: { type: 'symlink', size: 8, sha: store('../large'), target: '../large' } },
    'folder': { [path]: [] },
    'large file cut near its end': { [path]: encode(RESERVED), [`GET ${HERE}/git/blobs/${hash(write(RESERVED))}`]: { encoding: 'base64', content: write(RESERVED).subarray(0, -9).toString('base64') } },
    'large file without content, and a link': { [path]: { ...encode(RESERVED), sha: store('../large') } },
  };
  for (const [name, routes] of Object.entries(answers)) await assert.rejects(run({ routes }), /CODEOWNERS on main cannot be read whole/, name);
});

// Once on main, what the gate cannot read stops every pull request, its own correction included.
test('reads a list of main that is not in UTF-8, so that it can be corrected', async () => {
  const file = encode(Buffer.from('["caf\xe9 \xf0\x9f\x98"]', 'latin1'));
  // The last character is cut in the middle: programs do not all replace it with as many signs.
  for (const content of [file.content, Buffer.from('["caf\uFFFD \uFFFD\uFFFD\uFFFD"]').toString('base64')]) {
    const routes = { [`GET ${HERE}/contents/specs/pending.json\\?ref=base`]: { ...file, content } };
    assert.ok((await run({ files: ['specs/pending.json'], routes, merged: { normal: true, content: '["café"]' } })).brief);
  }
});

test('stops a link before it replaces a file that every check reads', async () => {
  for (const [path, value] of [['conditions.json', CONDITIONS], ['.github/CODEOWNERS', '/src/ @owner']]) {
    const routes = { [`GET ${HERE}/contents/${path}\\?ref=abc`]: encodeLink('docs/real', value) };
    await assert.rejects(run({ files: [path], routes }), /in this branch cannot be read whole, or is a link/, path);
  }
});
