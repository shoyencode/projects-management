// What a file would contain once the pull request is merged. Git only compares contents here: nothing is checked out or run.

import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dirname } from 'node:path/posix';

/**
 * GitHub's own trial merge cannot be used: it stays on an older main for as long as nothing asks for a new one.
 * A program that opens the file follows links, Git shows where they point: only a normal file, in normal folders, says
 * the same to both.
 * @returns {Promise<{ conflict?: true, normal?: boolean, content?: string }>} content: empty when there is no such file.
 */
export async function readAfterMerge({ address, token, base, sha, path }) {
  const folder = await mkdtemp(join(tmpdir(), 'preview-'));
  // In the environment, never on the command line, which any program can read.
  const access = token && {
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader',
    GIT_CONFIG_VALUE_0: `authorization: basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`,
  };
  const git = (...args) => execFileSync('git', args, { cwd: folder, env: { ...process.env, ...access }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    git('clone', '--quiet', '--bare', address, '.');
    let tree;
    try {
      [tree] = git('merge-tree', '--write-tree', base, sha).split('\n');
    } catch (error) {
      if (error.status === 1) return { conflict: true };
      throw error;
    }
    const mode = (place) => git('ls-tree', tree, '--', place).split(' ')[0];
    for (let folder = dirname(path); folder !== '.'; folder = dirname(folder)) {
      if (!['040000', ''].includes(mode(folder))) return { normal: false };
    }
    if (mode(path) === '') return { normal: true, content: '' };
    if (mode(path) !== '100644') return { normal: false };
    return { normal: true, content: git('show', `${tree}:${path}`) };
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
