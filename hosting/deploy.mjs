#!/usr/bin/env node
// Puts a project online, in three steps chosen with STEP. Production only ships the version that the owner approved.
//   build    in a job without any secret: runs the code of the project, and leaves the result in a folder.
//   prepare  in the job that deploys: works out what to ship from Git alone, and installs the tool of the host.
//   deploy   with the secrets: checks the result of the build, then puts it online. Nothing of the project runs here.

import { execFileSync } from 'node:child_process';
import { appendFile, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { connect } from '../factory/github.mjs';
import { chooseHost } from './index.mjs';

/**
 * The merge that brought this version into main, which is what the gate checked, or null when it is already out.
 * The branch of the agent may lack what was merged while it waited. Whatever came later waits for the next version.
 */
export function versionCommit(git, version) {
  if (version === '0.0.0') throw new Error('No approved version: the project is still at 0.0.0.');
  if (git('tag', '--list', `v${version}`)) return null;
  return git('log', '-1', '--first-parent', '--format=%H', `-S"version": "${version}"`, '--', 'package.json');
}

export function versionNotes(changelog, version) {
  const lines = changelog.split('\n');
  const start = lines.findIndex((line) => line.startsWith('## ') && line.includes(version));
  if (start === -1) return '';
  const end = lines.findIndex((line, index) => index > start && line.startsWith('## '));
  return lines.slice(start + 1, end === -1 ? undefined : end).join('\n').trim();
}

/** What to ship: the last commit in staging, the approved one in production, or null when it is already out. */
export function toShip(git, target) {
  if (target !== 'production') return { commit: git('rev-parse', 'HEAD') };
  const { version } = JSON.parse(git('show', 'HEAD:package.json'));
  return { version, commit: versionCommit(git, version) };
}

/** Copies the SQL files of a commit, read from Git: a link in their place would point to a file of this machine. */
export async function copyMigrations(project, commit) {
  const folder = await mkdtemp(join(tmpdir(), 'migrations-'));
  const git = (...args) => execFileSync('git', ['-C', project, ...args], { maxBuffer: 64 * 1024 * 1024 });
  for (const line of git('ls-tree', '-z', commit, 'migrations/').toString().split('\0').filter(Boolean)) {
    const [, mode, id, name] = line.match(/^(\d+) \w+ (\w+)\tmigrations\/(.+)$/s);
    if (!name.endsWith('.sql')) continue;
    if (!mode.startsWith('100')) throw new Error(`migrations/${name} is not an ordinary file.`);
    await writeFile(join(folder, name), git('cat-file', 'blob', id));
  }
  return folder;
}

const gitIn = (folder) => (...args) => execFileSync('git', ['-C', folder, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).trim();
const settings = async () => JSON.parse(await readFile(new URL('../settings.json', import.meta.url), 'utf8'));

const STEPS = {
  async build({ TARGET }) {
    const git = gitIn('.');
    const { version, commit } = toShip(git, TARGET);
    if (!commit) return console.log(`Version ${version} is already in production.`);
    git('checkout', '--quiet', commit);
    execFileSync('npm', ['ci', '--no-audit', '--no-fund'], { stdio: 'inherit' });
    return { folder: await chooseHost((await settings()).host, {}).build(TARGET) };
  },

  async prepare({ TARGET, PROJECT }) {
    const { version, commit } = toShip(gitIn(PROJECT), TARGET);
    if (!commit) return console.log(`Version ${version} is already in production.`);
    execFileSync('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: fileURLToPath(new URL('.', import.meta.url)), stdio: 'inherit' });
    return { commit, version };
  },

  async deploy(env) {
    const { TARGET, PROJECT, BUILD, COMMIT: commit, VERSION: version, GITHUB_REPOSITORY: repository, GITHUB_TOKEN: token } = env;
    delete env.GITHUB_TOKEN; // The tool of the host has no use for it.
    const host = chooseHost((await settings()).host, env);
    const { url, warning } = await host.deploy(repository.split('/')[1], TARGET, { build: BUILD, migrations: await copyMigrations(PROJECT, commit) });
    console.log(`Online: ${url}`);
    if (version) {
      const notes = `${versionNotes(gitIn(PROJECT)('show', `${commit}:CHANGELOG.md`), version)}\n\n${url}`;
      // Never attach a copy of the database: the releases of a public repository can be downloaded by anyone.
      connect(token).release(repository, { tag: `v${version}`, title: `Version ${version}`, notes, commit });
    }
    return { url, warning };
  },
};

async function main() {
  const { env } = process;
  if (!Object.hasOwn(STEPS, env.STEP)) throw new Error(`Unknown step: ${env.STEP}`);
  const outputs = Object.entries((await STEPS[env.STEP](env)) ?? {});
  await appendFile(env.GITHUB_OUTPUT, outputs.map(([name, value]) => `${name}=${value ?? ''}\n`).join(''));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
