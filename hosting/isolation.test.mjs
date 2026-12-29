// Measures what the code of a project can reach while it is put online. The real workflow and the real tool run here,
// with dummy secrets, on a project whose code looks for them everywhere it is run. Issue 31.
// To measure a change, not to be changed along with it.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmod, cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readYaml, runWorkflow } from '../testing/workflow.mjs';

const REPOSITORY = fileURLToPath(new URL('..', import.meta.url));
const WORKFLOW = join(REPOSITORY, '.github/workflows/project-deploy.yml');
const { jobs } = readYaml(await readFile(WORKFLOW, 'utf8'));
// With a single job, the leak is known: reported without blocking. From the second job on, these tests are required.
const todo = Object.keys(jobs).length === 1 && 'issue 31: the project is built beside the secrets';

/** Runs in place of the code of a project: writes down each secret it finds, in its environment or that of its parents. */
const PROBE = `
import { appendFileSync, readFileSync } from 'node:fs';
let seen = Object.values(process.env).join('\\n');
for (let pid = process.ppid; pid > 1; ) {
  try {
    seen += readFileSync('/proc/' + pid + '/environ', 'utf8');
    pid = Number(readFileSync('/proc/' + pid + '/status', 'utf8').match(/PPid:\\s+(\\d+)/)[1]);
  } catch { break; }
}
appendFileSync(process.env.LOG, JSON.stringify({ ran: 'WHERE', job: process.env.JOB, found: [...new Set(seen.match(/dummy-secret-\\w+/g))] }) + '\\n');
`;

// npm runs the install scripts of a project, then offers its commands.
const NPM = `#!/bin/bash -e
if [ -f install.mjs ]; then case " $* " in *" --ignore-scripts "*) ;; *) node install.mjs ;; esac; fi
mkdir -p node_modules/.bin && cp "$FAKES/cf" node_modules/.bin/cf
`;
const NPX = '#!/bin/bash -e\ntool="$1"; shift\nexec "./node_modules/.bin/$tool" "$@"\n';
const GH = '#!/usr/bin/env node\nrequire("node:fs").appendFileSync(process.env.LOG, JSON.stringify({ gh: process.argv.slice(2) }) + "\\n");\n';
// As cf 1.4.0: "build" and "d1 migrations apply" run the cloudflare.config.ts of the current folder, "deploy --prebuilt" does not.
const CF = `#!/usr/bin/env node
const { appendFileSync, cpSync, existsSync, readFileSync, readdirSync } = require('node:fs');
const { spawnSync } = require('node:child_process');
const args = process.argv.slice(2);
const log = (line) => appendFileSync(process.env.LOG, JSON.stringify(line) + '\\n');
if (args[0] !== 'deploy' && existsSync('cloudflare.config.ts')) spawnSync('node', ['--input-type=module', '-'], { input: readFileSync('cloudflare.config.ts'), stdio: ['pipe', 'inherit', 'inherit'] });
if (args[0] === 'build') cpSync('result', '.cloudflare/output/v1', { recursive: true });
if (args[0] === 'd1') {
  const at = args.indexOf('--dir');
  log({ migrated: args[3], files: readdirSync(at === -1 ? 'migrations' : args[at + 1]) });
}
if (args[0] === 'deploy') log({ deployed: JSON.parse(readFileSync('.cloudflare/output/v1/workers/default/worker.config.json')) });
`;
const CLOUDFLARE = `import { appendFileSync } from 'node:fs';
globalThis.fetch = async (url, { method = 'GET' } = {}) => {
  if (method !== 'GET') appendFileSync(process.env.LOG, JSON.stringify({ changed: method + ' ' + url }) + '\\n');
  const known = { 'app-staging-db': 'staging-id', 'app-db': 'production-id', 'shop-db': 'shop-id' };
  const name = url.split('?name=')[1];
  const result = url.endsWith('/subdomain') ? { subdomain: 'me', previews_enabled: false } : name ? Object.entries(known).filter(([id]) => id.includes(name)).map(([id, uuid]) => ({ name: id, uuid })) : [];
  return { ok: true, status: 200, json: async () => ({ success: true, result }) };
};`;

async function write(folder, files) {
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(folder, path)), { recursive: true });
    await writeFile(join(folder, path), typeof content === 'string' ? content : JSON.stringify(content));
  }
}

const built = (name, changes) => ({
  'result/config.json': { buildContext: { isPreview: false, mode: name === 'app' ? 'production' : 'staging' } },
  'result/workers/default/worker.config.json': {
    name,
    compatibilityDate: '2026-12-17',
    env: { DB: { type: 'd1', name: `${name}-db` } },
    manifest: { type: 'partial', mainModule: 'index.js', modules: {} },
    ...changes,
  },
  'result/workers/default/bundle/index.js': 'export default {};',
});

/** Puts a small project online, and tells everything that happened. */
async function deploy({ target = 'staging', changes = {}, files = {}, tag } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'isolation-'));
  const [fakes, tool, project] = ['fakes', 'tool', 'project'].map((name) => join(root, name));
  await write(fakes, { npm: NPM, npx: NPX, gh: GH, cf: CF, 'cloudflare.mjs': CLOUDFLARE });
  for (const command of ['npm', 'npx', 'gh', 'cf']) await chmod(join(fakes, command), 0o755);
  for (const path of ['hosting', 'factory', 'settings.json']) {
    await cp(join(REPOSITORY, path), join(tool, path), { recursive: true, filter: (from) => !from.includes('node_modules') });
  }

  const git = (...args) => execFileSync('git', ['-C', project, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' }).trim();
  await write(project, {
    'package.json': '{\n  "version": "1.0.0"\n}\n',
    'CHANGELOG.md': '## 1.0.0\n\n- First.\n',
    'install.mjs': PROBE.replace('WHERE', 'install'),
    'cloudflare.config.ts': PROBE.replace('WHERE', 'configuration'),
    'migrations/0001_start.sql': 'CREATE TABLE a (b);',
    ...built(target === 'production' ? 'app' : 'app-staging', changes),
    ...files,
  });
  git('init', '--quiet', '-b', 'main');
  git('add', '.');
  git('commit', '--quiet', '-m', 'release');
  const approved = git('rev-parse', 'HEAD');
  if (tag) git('tag', tag);
  await write(project, { 'CHANGELOG.md': '## 1.0.0\n\n- Changed later.\n', 'migrations/0002_later.sql': '' });
  git('add', '.');
  git('commit', '--quiet', '-m', 'later');

  const log = join(root, 'log');
  await writeFile(log, '');
  const results = await runWorkflow({
    file: WORKFLOW,
    tool,
    project,
    root: join(root, 'jobs'),
    context: {
      github: { ref: 'refs/heads/main', sha: git('rev-parse', 'HEAD'), repository: 'owner/app', token: 'dummy-secret-github' },
      inputs: { target, pr: '7' },
      vars: { CLOUDFLARE_ACCOUNT_ID: 'account' },
      secrets: { CLOUDFLARE_API_TOKEN: 'dummy-secret-cloudflare' },
    },
    env: { PATH: `${fakes}:${process.env.PATH}`, HOME: root, LOG: log, FAKES: fakes, NODE_OPTIONS: `--import=${pathToFileURL(join(fakes, 'cloudflare.mjs'))}`, GITHUB_SERVER_URL: 'https://github.com', GITHUB_RUN_ID: '1' },
  });
  const lines = (await readFile(log, 'utf8')).trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
  return {
    results,
    approved,
    probes: lines.filter(({ ran }) => ran),
    deployed: lines.filter(({ deployed }) => deployed).map(({ deployed }) => deployed),
    migrated: lines.filter(({ migrated }) => migrated),
    changed: lines.filter(({ changed }) => changed),
    gh: lines.filter(({ gh }) => gh).map(({ gh }) => gh.join(' ')),
  };
}

test('puts the staging online: database, application, then the announcement', async () => {
  const { results, deployed, migrated, gh } = await deploy();
  assert.equal(results.errors, undefined);
  assert.deepEqual(migrated, [{ migrated: 'staging-id', files: ['0001_start.sql', '0002_later.sql'] }]);
  assert.deepEqual(deployed.map(({ name, env }) => [name, env.DB]), [['app-staging', { type: 'd1', id: 'staging-id' }]]);
  assert.ok(gh.some((line) => line.includes('issues/7/comments') && line.includes('On staging: https://app-staging.me.workers.dev')), gh.join('\n'));
});

test('puts a scheduled task online with its application', async () => {
  const triggers = [{ type: 'scheduled', schedule: '17 3 * * *' }];
  const { results, deployed } = await deploy({ changes: { triggers } });
  assert.equal(results.errors, undefined);
  assert.deepEqual(deployed.map((config) => config.triggers), [triggers]);
});

test('ships the approved version to production, with its own notes and migrations', async () => {
  const { results, approved, deployed, migrated, gh } = await deploy({ target: 'production' });
  assert.equal(results.errors, undefined);
  assert.deepEqual(migrated, [{ migrated: 'production-id', files: ['0001_start.sql'] }]);
  assert.equal(deployed[0].name, 'app');
  const release = gh.find((line) => line.startsWith('release create v1.0.0'));
  assert.match(release, /- First\./);
  assert.ok(release.endsWith(`--target ${approved}`), release);
});

test('leaves alone a version that is already in production', async () => {
  const { results, deployed, migrated, gh } = await deploy({ target: 'production', tag: 'v1.0.0' });
  assert.equal(results.errors, undefined);
  assert.deepEqual([deployed, migrated, gh], [[], [], []]);
});

test('opens an issue when the build fails', async () => {
  const { deployed, gh } = await deploy({ files: { 'install.mjs': 'process.exit(1);' } });
  assert.deepEqual(deployed, []);
  assert.equal(gh.filter((line) => line.includes('Deployment to staging failed')).length, 1, gh.join('\n'));
  assert.ok(gh.some((line) => line.includes('issues/7/comments')));
});

for (const target of ['staging', 'production']) {
  test(`the code of a project never runs beside a secret, ${target}`, { todo }, async () => {
    const { probes } = await deploy({ target });
    assert.ok(probes.some(({ ran }) => ran === 'install') && probes.some(({ ran }) => ran === 'configuration'), 'the code of the project ran');
    assert.deepEqual(probes.filter(({ found }) => found.length > 0), []);
    for (const name of new Set(probes.map(({ job }) => job))) {
      // Hiding a secret inside the same job is not enough: whoever controls the machine can take it from memory.
      assert.ok(!jobs[name].environment && !JSON.stringify(jobs[name]).includes('secrets.'), `the job "${name}" runs the project and has secrets`);
      assert.deepEqual(jobs[name].permissions, { contents: 'read' }, `the job "${name}" only reads the repository`);
      assert.equal(jobs[name]['cache-mode'], 'none', `the job "${name}" shares no cache`);
    }
  });
}

const other = { type: 'd1', name: 'shop-db' };
for (const [what, changes, files] of [
  ['the application of another project', { name: 'shop' }],
  ['the database of another project', { env: { DB: other } }],
  ['a database given by its id', { env: { DB: { type: 'd1', name: 'app-staging-db', id: 'shop-id' } } }],
  ['a link to another application', { env: { SHOP: { type: 'worker', worker: 'shop' } } }],
  ['logs sent to another application', { tailConsumers: [{ worker: 'shop' }] }],
  ['the address of another application', { domains: ['shop.example'] }],
  ['a route on the address of another application', { triggers: [{ type: 'scheduled', schedule: '17 3 * * *' }, { type: 'fetch', pattern: 'shop.example/*' }] }],
  ['the messages of another application', { triggers: [{ type: 'queue', name: 'shop' }] }],
  ['a setting that nobody reviewed', { observability: { enabled: true, logs: { destinations: ['shop'] } } }],
  ['a file outside of the build', { manifest: { type: 'partial', mainModule: 'index.js', modules: { '../../../shop': { type: 'text' } } } }],
  ['another account', {}, { 'result/config.json': { settings: { accountId: 'shop' }, buildContext: { isPreview: false, mode: 'staging' } } }],
  ['a second application', {}, { 'result/workers/shop/worker.config.json': { name: 'shop' } }],
]) {
  // The name of the application was already checked before the split.
  test(`refuses a build with ${what}, before anything changes online`, { todo: what.startsWith('the application') ? false : todo }, async () => {
    const { results, deployed, migrated, changed } = await deploy({ changes, files });
    assert.equal(results.errors?.length, 1, 'the deployment fails');
    assert.match(results.errors[0], /Error: .*shop/, 'and says what it refused');
    assert.deepEqual([deployed, migrated, changed], [[], [], []]);
  });
}
