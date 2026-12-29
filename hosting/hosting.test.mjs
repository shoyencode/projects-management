import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, readdir, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readYaml } from '../testing/workflow.mjs';
import { readBuild } from './cloudflare-build.mjs';
import { create } from './cloudflare.mjs';
import { copyMigrations, versionCommit, versionNotes } from './deploy.mjs';
import { chooseHost } from './index.mjs';

const ENV = { CLOUDFLARE_API_TOKEN: 'token', CLOUDFLARE_ACCOUNT_ID: 'account' };
const PREFIX = 'https://api.cloudflare.com/client/v4/accounts/account';

/** A fake Cloudflare account. */
function fakeAccount({ scripts = [], secrets = [], databases = {}, health = [200], previews = [false] } = {}) {
  const calls = [];
  const commands = [];
  const shipped = [];
  const fetch = async (url, { method = 'GET' } = {}) => {
    if (url.endsWith('/api/health')) return { ok: health[0] === 200, status: health.length > 1 ? health.shift() : health[0] };
    const path = url.replace(PREFIX, '');
    calls.push(`${method} ${path}`);
    const answer = (result) => ({ json: async () => ({ success: true, result }) });
    if (path === '/workers/subdomain') return answer({ subdomain: 'me' });
    if (path.startsWith('/workers/workers/')) {
      const state = previews.length > 1 ? previews.shift() : previews[0];
      if (state instanceof Error) throw state;
      return answer({ subdomain: { enabled: true, previews_enabled: state } });
    }
    if (path === '/workers/scripts') return answer(scripts.map((id) => ({ id })));
    if (path.endsWith('/secrets')) return answer(secrets.map((name) => ({ name, type: 'secret_text' })));
    if (path.startsWith('/d1/database?name=')) {
      const searched = path.split('=')[1];
      return answer(Object.entries(databases).filter(([name]) => name.includes(searched)).map(([name, uuid]) => ({ name, uuid })));
    }
    if (method === 'POST') return answer({ uuid: 'new' });
    return answer(null);
  };
  const execute = (command, env, folder) => {
    commands.push([command.join(' '), Boolean(env)]);
    if (command[1] === 'deploy') shipped.push(JSON.parse(readFileSync(join(folder, '.cloudflare/output/v1/workers/default/worker.config.json'), 'utf8')));
  };
  return { host: create(ENV, { fetch, execute, wait: async () => {} }), calls, commands, shipped };
}

/** The result of a build, as the job that ran the project leaves it. */
async function buildOf(config, mode = 'production') {
  const folder = await mkdtemp(join(tmpdir(), 'build-'));
  await mkdir(join(folder, 'workers/default/bundle'), { recursive: true });
  await writeFile(join(folder, 'config.json'), JSON.stringify({ buildContext: { isPreview: false, mode } }));
  await writeFile(join(folder, 'workers/default/worker.config.json'), JSON.stringify(config));
  return folder;
}

const deploy = async (host, config, name, target) => host.deploy(name, target, { build: await buildOf(config, target), migrations: 'sql' });

test('deploys: build without secrets, database before code, then a real answer', async () => {
  const { host, commands, calls, shipped } = fakeAccount({ health: [404, 200] });
  await host.build('staging');
  const result = await deploy(host, { name: 'app-staging', env: { DB: { type: 'd1', name: 'app-staging-db' }, TEXT: { type: 'text', value: '' } } }, 'app', 'staging');
  assert.deepEqual(result, { url: 'https://app-staging.me.workers.dev', warning: undefined });
  assert.deepEqual(commands, [
    ['cf build --mode staging', false],
    ['cf d1 migrations apply new --dir sql', true],
    ['cf deploy --prebuilt --no-provision --force', true],
  ]);
  assert.deepEqual(shipped[0].env.DB, { type: 'd1', id: 'new' });
  assert.ok(calls.includes('POST /d1/database'));
});

test('no file of the server can read the secrets by itself, whatever the project asks', async () => {
  for (const [asked, shipped] of [[undefined, []], [['nodejs_compat'], ['nodejs_compat']], [['disallow_importable_env'], []]]) {
    const account = fakeAccount({});
    await deploy(account.host, { name: 'app', compatibilityFlags: asked }, 'app', 'production');
    assert.deepEqual(account.shipped[0].compatibilityFlags, [...shipped, 'disallow_importable_env']);
  }
  const { host, commands } = fakeAccount({});
  await assert.rejects(deploy(host, { name: 'app', compatibilityFlags: ['allow_importable_env'] }, 'app', 'production'), /worker\.compatibilityFlags/);
  assert.equal(commands.length, 0);
});

test('no earlier version stays reachable, whatever the project asks', async () => {
  for (const asked of [undefined, false]) {
    const { host, shipped, calls } = fakeAccount({});
    await deploy(host, { name: 'app-staging', previewUrls: asked }, 'app', 'staging');
    assert.equal(shipped[0].previewUrls, false);
    assert.equal(calls.at(-1), 'GET /workers/workers/app-staging', 'and the setting is read back');
  }
  for (const asked of [true, null, 'false']) {
    const { host, commands } = fakeAccount({});
    await assert.rejects(deploy(host, { name: 'app', previewUrls: asked }, 'app', 'production'), /worker\.previewUrls/);
    assert.equal(commands.length, 0);
  }
});

test('fails when Cloudflare says that earlier versions are still reachable, and only then', async (t) => {
  const down = new Error('down');
  const log = t.mock.method(console, 'log', () => {});
  const run = (previews) => deploy(fakeAccount({ previews }).host, { name: 'app' }, 'app', 'production');
  for (const previews of [[true], [down, true], [true, down], [true, undefined]]) await assert.rejects(run(previews), /Deployed, but the earlier versions of "app" are still reachable/);
  // Late, or once in trouble: the next answer counts.
  for (const previews of [[true, true, false], [down, false]]) assert.equal((await run(previews)).warning, undefined);
  assert.equal(log.mock.callCount(), 0);
  // No clear answer: the deployment passes, with a warning for the pull request and the reason in the log.
  for (const [previews, reason] of [[[down], /^::warning::.*Reason: down$/], [[undefined], /^::warning::.*Reason: the answer does not say$/]]) {
    assert.match((await run(previews)).warning, /did not confirm/);
    assert.match(log.mock.calls.at(-1).arguments[0], reason);
  }
});

test('announces on the pull request what the deployment could not confirm', async () => {
  const { jobs } = readYaml(await readFile(new URL('../.github/workflows/project-deploy.yml', import.meta.url), 'utf8'));
  const { run } = jobs.deploy.steps.find(({ name }) => name === 'Announce the result on the pull request');
  const announce = (WARNING) =>
    execFileSync('bash', ['-e', '-c', `gh() { printf '%s\\n' "$@"; }\n${run}`], { encoding: 'utf8', env: { ...process.env, TARGET: 'staging', PR: '7', URL: 'https://a', WARNING } });
  assert.match(announce(''), /body=On staging: https:\/\/a\n--silent/);
  assert.match(announce('Not confirmed.'), /body=On staging: https:\/\/a\n\nNot confirmed\.\n--silent/);
});

test('reuses the database that already exists', async () => {
  const { host, commands, calls } = fakeAccount({ databases: { 'app-db': 'known', 'other-app-db': 'other' } });
  await deploy(host, { name: 'app', env: { DB: { type: 'd1', name: 'app-db' } } }, 'app', 'production');
  assert.equal(commands[0][0], 'cf d1 migrations apply known --dir sql');
  assert.ok(!calls.includes('POST /d1/database'));
});

test('never replaces a secret of the dashboard, and stops before the database', async () => {
  const env = { DB: { type: 'd1', name: 'app-db' }, CODE: { type: 'text', value: 'x' } };
  const account = { scripts: ['app'], secrets: ['CODE'] };
  const { host, commands, calls } = fakeAccount(account);
  await assert.rejects(deploy(host, { name: 'app', env }, 'app', 'production'), /secret of the dashboard: CODE/);
  assert.deepEqual(commands.map(([command]) => command), [], 'no migration, no deployment');
  assert.ok(!calls.includes('POST /d1/database'));

  // A secret that the code only declares, or does not mention, is kept.
  for (const kept of [{ CODE: { type: 'secret' } }, {}]) {
    const result = await deploy(fakeAccount(account).host, { name: 'app', env: kept }, 'app', 'production');
    assert.equal(result.url, 'https://app.me.workers.dev');
  }
});

test('refuses to overwrite another application', async () => {
  const { host, commands } = fakeAccount({ scripts: ['shop', 'app-staging'] });
  await assert.rejects(host.checkName('app'), /app-staging/);
  await host.checkName('other');
  await assert.rejects(deploy(host, { name: 'shop' }, 'app', 'production'), /instead of "app"/);
  assert.deepEqual(commands.map(([command]) => command), [], 'nothing was deployed');
});

test('says when the application does not answer', async () => {
  const { host } = fakeAccount({ health: [500] });
  await assert.rejects(deploy(host, { name: 'app' }, 'app', 'production'), /does not answer \(500\)/);
});

test('deletes the databases of this project only', async () => {
  const { host, calls } = fakeAccount({ scripts: ['app', 'shop'], databases: { 'app-db': 'mine', 'my-app-db': 'other' } });
  assert.deepEqual(await host.remove('app'), ['app', 'app-db (id mine)']);
  assert.deepEqual(calls.filter((call) => call.startsWith('DELETE')), ['DELETE /workers/scripts/app?force=true', 'DELETE /d1/database/mine']);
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

test('releases a version to production without any copy of the database', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'release-'));
  const project = join(folder, 'project');
  const tool = join(folder, 'tool');
  const build = await buildOf({ name: 'app', env: { DB: { type: 'd1', name: 'app-db' } } });
  await mkdir(project);
  await writeFile(join(project, 'package.json'), '{\n  "version": "1.0.0"\n}\n');
  await writeFile(join(project, 'CHANGELOG.md'), '## 1.0.0\n\n- First.\n');
  const git = (...args) => execFileSync('git', ['-C', project, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' }).trim();
  git('init', '--quiet', '-b', 'main');
  git('add', 'package.json', 'CHANGELOG.md');
  git('commit', '--quiet', '-m', 'release');

  // Fake commands and a fake Cloudflare, which write down what they are asked.
  for (const path of ['hosting', 'factory', 'settings.json']) {
    await cp(fileURLToPath(new URL(`../${path}`, import.meta.url)), join(tool, path), { recursive: true, filter: (from) => !from.includes('node_modules') });
  }
  await mkdir(join(tool, 'hosting/node_modules/.bin'), { recursive: true });
  for (const [command, place] of [['npm', folder], ['npx', folder], ['gh', folder], ['cf', join(tool, 'hosting/node_modules/.bin')]]) {
    await writeFile(join(place, command), `#!/bin/sh\nprintf '%s\\n' ${command} "$@" >> "$LOG"\n`, { mode: 0o755 });
  }
  await writeFile(join(folder, 'cloudflare.mjs'), `import { appendFileSync } from 'node:fs';
    globalThis.fetch = async (url) => {
      appendFileSync(process.env.LOG, url + '\\n');
      if (url.endsWith('/export')) throw new Error('No export expected');
      const result = url.endsWith('/subdomain') ? { subdomain: 'me' } : [{ name: 'app-db', uuid: 'known' }];
      return { ok: true, json: async () => ({ success: true, result }) };
    };`);
  const log = join(folder, 'log');
  const { status, stderr } = spawnSync(process.execPath, ['--import', pathToFileURL(join(folder, 'cloudflare.mjs')).href, join(tool, 'hosting/deploy.mjs')], {
    cwd: folder,
    encoding: 'utf8',
    env: { ...process.env, ...ENV, PATH: `${folder}:${process.env.PATH}`, LOG: log, STEP: 'deploy', TARGET: 'production', PROJECT: project, BUILD: build, COMMIT: git('rev-parse', 'HEAD'), VERSION: '1.0.0', GITHUB_REPOSITORY: 'owner/app', GITHUB_TOKEN: 'token', GITHUB_OUTPUT: join(folder, 'output') },
  });
  assert.equal(status, 0, stderr);

  const lines = (await readFile(log, 'utf8')).trim().split('\n');
  assert.ok(lines.includes('migrations'), 'the database was used');
  assert.ok(!lines.some((line) => line.endsWith('/export')), 'the database was not exported');
  assert.ok(!lines.includes('npx') && !lines.includes('npm'), 'nothing of the project ran');
  assert.deepEqual(lines.slice(lines.indexOf('gh')), [
    ...['gh', 'release', 'create', 'v1.0.0', '--repo', 'owner/app', '--title', 'Version 1.0.0'],
    ...['--notes', '- First.', '', 'https://app.me.workers.dev', '--target', git('rev-parse', 'HEAD')],
  ]);
});

test('accepts the settings that only concern the application itself', async () => {
  const config = {
    name: 'app',
    compatibilityDate: '2026-12-17',
    compatibilityFlags: ['nodejs_compat'],
    assets: { notFoundHandling: 'single-page-application', runWorkerFirst: ['/api/*'] },
    observability: { enabled: true, logs: { enabled: true, invocationLogs: false } },
    triggers: [{ type: 'scheduled', schedule: '17 3 * * *' }],
    env: { DB: { type: 'd1', name: 'app-db' }, CODE: { type: 'secret' }, HOST: { type: 'text', value: 'a' }, LIST: { type: 'json', value: { a: [1] } } },
    manifest: { type: 'partial', mainModule: 'index.js', modules: { 'chunks/a.js': { type: 'esm' } } },
  };
  assert.deepEqual(await readBuild(await buildOf(config), 'app', 'production'), config);
});

test('refuses a build made for another target, or that points outside of its folder', async () => {
  await assert.rejects(readBuild(await buildOf({ name: 'app' }, 'staging'), 'app', 'production'), /config\.buildContext\.mode/);
  await assert.rejects(readBuild(await buildOf({ name: 'app', env: { DB: { type: 'd1' } } }), 'app', 'production'), /worker\.env\.DB/);
  await assert.rejects(readBuild(await buildOf({ name: 'app', env: { constructor: { type: 'constructor' } } }), 'app', 'production'), /worker\.env\.constructor/);
  for (const triggers of [[{ type: 'email', addresses: ['a@example.com'] }], [{ schedule: '* * * * *', worker: 'shop' }], { type: 'scheduled' }]) {
    await assert.rejects(readBuild(await buildOf({ name: 'app', triggers }), 'app', 'production'), /worker\.triggers/);
  }
  const build = await buildOf({ name: 'app' });
  await symlink('/proc/self/environ', join(build, 'workers/default/bundle/index.js'));
  await assert.rejects(readBuild(build, 'app', 'production'), /index\.js/);
});

test('reads the migrations of the commit to ship, and no link', async () => {
  const project = await mkdtemp(join(tmpdir(), 'migrations-'));
  const git = (...args) => execFileSync('git', ['-C', project, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' }).trim();
  const commit = () => {
    git('add', '.');
    git('commit', '--quiet', '--allow-empty', '-m', 'change');
    return git('rev-parse', 'HEAD');
  };
  git('init', '--quiet');
  assert.deepEqual(await readdir(await copyMigrations(project, commit())), []);
  await mkdir(join(project, 'migrations'));
  await writeFile(join(project, 'migrations/0001_é.sql'), 'CREATE TABLE a;');
  await writeFile(join(project, 'migrations/notes.md'), '');
  const first = commit();
  await symlink('/proc/self/environ', join(project, 'migrations/0002.sql'));
  await assert.rejects(copyMigrations(project, commit()), /0002\.sql is not an ordinary file/);
  const folder = await copyMigrations(project, first);
  assert.deepEqual(await readdir(folder), ['0001_é.sql']);
  assert.equal(await readFile(join(folder, '0001_é.sql'), 'utf8'), 'CREATE TABLE a;');
});

test('names an unknown host', () => {
  assert.throws(() => chooseHost('unknown', ENV), /Unknown host/);
});
