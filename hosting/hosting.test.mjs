import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { create } from './cloudflare.mjs';
import { versionCommit, versionNotes } from './deploy.mjs';
import { chooseHost } from './index.mjs';

const ENV = { CLOUDFLARE_API_TOKEN: 'token', CLOUDFLARE_ACCOUNT_ID: 'account' };
const PREFIX = 'https://api.cloudflare.com/client/v4/accounts/account';

/** A fake Cloudflare account. */
function fakeAccount({ scripts = [], databases = {}, health = [200], download = { ok: true, status: 200, text: async () => 'CREATE TABLE a;' } } = {}) {
  const calls = [];
  const commands = [];
  const fetch = async (url, { method = 'GET', body } = {}) => {
    if (url.endsWith('/api/health')) return { ok: health[0] === 200, status: health.length > 1 ? health.shift() : health[0] };
    if (url === 'https://export.example') return download;
    const path = url.replace(PREFIX, '');
    calls.push(`${method} ${path}`);
    const answer = (result) => ({ json: async () => ({ success: true, result }) });
    if (path === '/workers/subdomain') return answer({ subdomain: 'me' });
    if (path === '/workers/scripts') return answer(scripts.map((id) => ({ id })));
    if (path.startsWith('/d1/database?name=')) {
      const searched = path.split('=')[1];
      return answer(Object.entries(databases).filter(([name]) => name.includes(searched)).map(([name, uuid]) => ({ name, uuid })));
    }
    if (path.endsWith('/export')) return answer(JSON.parse(body).current_bookmark ? { status: 'complete', result: { signed_url: 'https://export.example' } } : { status: 'active', at_bookmark: 'b' });
    if (method === 'POST') return answer({ uuid: 'new' });
    return answer(null);
  };
  const host = create(ENV, { fetch, execute: (command, env) => commands.push([command.join(' '), Boolean(env)]), wait: async () => {} });
  return { host, calls, commands };
}

async function inProject(config, action) {
  const start = process.cwd();
  const folder = await mkdtemp(join(tmpdir(), 'project-'));
  const output = join(folder, '.cloudflare/output/v1/workers/default');
  await mkdir(output, { recursive: true });
  await writeFile(join(output, 'worker.config.json'), JSON.stringify(config));
  process.chdir(folder);
  try {
    return { result: await action(), config: JSON.parse(await readFile(join(output, 'worker.config.json'), 'utf8')) };
  } finally {
    process.chdir(start);
  }
}

test('deploys: build without secrets, database before code, then a real answer', async () => {
  const { host, commands, calls } = fakeAccount({ health: [404, 200] });
  const { result, config } = await inProject({ name: 'app-staging', env: { DB: { type: 'd1', name: 'app-staging-db' }, TEXT: { type: 'text' } } }, () => host.deploy('app', 'staging'));
  assert.equal(result, 'https://app-staging.me.workers.dev');
  assert.deepEqual(commands, [
    ['cf build --mode staging', false],
    ['cf d1 migrations apply new', true],
    ['cf deploy --prebuilt --no-provision', true],
  ]);
  assert.deepEqual(config.env.DB, { type: 'd1', id: 'new' });
  assert.ok(calls.includes('POST /d1/database'));
});

test('reuses the database that already exists', async () => {
  const { host, commands, calls } = fakeAccount({ databases: { 'app-db': 'known', 'other-app-db': 'other' } });
  await inProject({ name: 'app', env: { DB: { type: 'd1', name: 'app-db' } } }, () => host.deploy('app', 'production'));
  assert.equal(commands[1][0], 'cf d1 migrations apply known');
  assert.ok(!calls.includes('POST /d1/database'));
});

test('refuses to overwrite another application', async () => {
  const { host, commands } = fakeAccount({ scripts: ['shop', 'app-staging'] });
  await assert.rejects(host.checkName('app'), /app-staging/);
  await host.checkName('other');
  await assert.rejects(inProject({ name: 'shop' }, () => host.deploy('app', 'production')), /instead of "app"/);
  assert.deepEqual(commands.map(([command]) => command), ['cf build --mode production'], 'nothing was deployed');
});

test('says when the application does not answer', async () => {
  const { host } = fakeAccount({ health: [500] });
  await assert.rejects(inProject({ name: 'app' }, () => host.deploy('app', 'production')), /does not answer \(500\)/);
});

test('backs up and deletes the databases of this project only', async () => {
  const { host, calls } = fakeAccount({ scripts: ['app', 'shop'], databases: { 'app-db': 'mine', 'my-app-db': 'other' } });
  const [file, ...others] = await host.backUp('app');
  assert.equal(await readFile(file, 'utf8'), 'CREATE TABLE a;');
  assert.deepEqual(others, []);
  assert.deepEqual(await host.remove('app'), ['app', 'app-db']);
  assert.deepEqual(calls.filter((call) => call.startsWith('DELETE')), ['DELETE /workers/scripts/app?force=true', 'DELETE /d1/database/mine']);
});

test('never takes a failed download for a backup', async () => {
  for (const download of [{ ok: false, status: 403, text: async () => 'denied' }, { ok: true, status: 200, text: async () => '' }]) {
    await assert.rejects(fakeAccount({ databases: { 'app-db': 'mine' }, download }).host.backUp('app'), /impossible/);
  }
});

test('ships the commit of the approved version, once', () => {
  assert.throws(() => versionCommit(() => '', '0.0.0'), /No approved version/);
  assert.equal(versionCommit(() => 'v1.2.0', '1.2.0'), null);
});

test('ships what the gate merged, not the branch of the agent', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'version-'));
  const git = (...args) => execFileSync('git', ['-C', folder, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' }).trim();
  const commit = async (file, content) => {
    await writeFile(join(folder, file), content);
    git('add', '.');
    git('commit', '--quiet', '-m', file);
  };
  const release = (version) => commit('package.json', `{\n  "version": "${version}"\n}\n`);
  git('init', '--quiet', '-b', 'main');
  await release('1.0.0');
  git('switch', '--quiet', '-c', 'claude/release');
  await release('1.1.0');
  git('switch', '--quiet', 'main');
  await commit('fix.txt', 'merged while the version was waiting');
  git('merge', '--quiet', '--no-ff', '-m', 'release', 'claude/release');
  const merged = git('rev-parse', 'HEAD');
  await commit('later.txt', 'for the next version');

  assert.equal(versionCommit(git, '1.1.0'), merged);
  assert.match(git('ls-tree', '--name-only', merged), /fix\.txt/);
});

test('publishes the notes of one version', () => {
  const changelog = '# Versions\n\n## 1.2.0, January 3\n\n- A button.\n\n## 1.1.0\n\n- Before.\n';
  assert.equal(versionNotes(changelog, '1.2.0'), '- A button.');
  assert.equal(versionNotes(changelog, '9.9.9'), '');
});

test('names an unknown host', () => {
  assert.throws(() => chooseHost('unknown', ENV), /Unknown host/);
});
