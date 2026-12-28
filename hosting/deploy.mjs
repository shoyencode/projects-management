#!/usr/bin/env node
// Puts a project online, from its own folder. Production only ships the version that the owner approved.

import { execFileSync } from 'node:child_process';
import { appendFile, readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { connect } from '../factory/github.mjs';
import { chooseHost } from './index.mjs';

const SECRETS = ['CLOUDFLARE_API_TOKEN', 'GITHUB_TOKEN'];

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

async function main() {
  // The code of the project runs during the build: take the secrets out of its reach first.
  const env = { ...process.env };
  for (const secret of SECRETS) delete process.env[secret];

  const repository = env.GITHUB_REPOSITORY;
  const name = repository.split('/')[1];
  const settings = JSON.parse(await readFile(new URL('../settings.json', import.meta.url), 'utf8'));
  const host = chooseHost(settings.host, env);
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();

  let version;
  let commit;
  if (env.TARGET === 'production') {
    ({ version } = JSON.parse(await readFile('package.json', 'utf8')));
    commit = versionCommit(git, version);
    if (!commit) return console.log(`Version ${version} is already in production.`);
    git('checkout', '--quiet', commit);
  }

  execFileSync('npm', ['ci', '--no-audit', '--no-fund'], { stdio: 'inherit' });
  const url = await host.deploy(name, env.TARGET);
  await appendFile(env.GITHUB_OUTPUT, `url=${url}\nversion=${version ?? ''}\n`);
  console.log(`Online: ${url}`);

  if (version) {
    const notes = `${versionNotes(await readFile('CHANGELOG.md', 'utf8'), version)}\n\n${url}`;
    // Never attach a copy of the database: the releases of a public repository can be downloaded by anyone.
    connect(env.GITHUB_TOKEN).release(repository, { tag: `v${version}`, title: `Version ${version}`, notes, commit });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
