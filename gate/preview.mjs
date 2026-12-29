// What the pull request would do once merged. Git only compares contents here: nothing is checked out or run.
// Everything comes from the two commits to merge, never from the number of the pull request: its branch and its target
// can change while GitHub answers, then change back.

import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dirname } from 'node:path/posix';

/** Without the .gitattributes of the project, which can hide the content of a file and its number of lines. */
const COMPARE = ['--attr-source=4b825dc642cb6eb9a060e54bf8d69288fbee4904', 'diff-tree', '-r', '--find-renames'];

/** A renamed file counts at both places: moving a test away changes it too. Git gives "-" lines for what is not text. */
function readFiles(git, base, tree) {
  const removed = new Set(git('diff-tree', '-r', '-z', '--no-renames', '--diff-filter=D', '--name-only', base, tree).split('\0'));
  const parts = git(...COMPARE, '-z', '--numstat', base, tree).split('\0');
  const files = [];
  while (parts.length > 1) {
    const [, added, deleted, path] = parts.shift().match(/^(\d+|-)\t(\d+|-)\t(.*)$/s);
    if (!path) files.push({ path: parts.shift(), lines: 0 }); // Renamed: the old name, then the new one.
    files.push({ path: path || parts.shift(), lines: (Number(added) || 0) + (Number(deleted) || 0) });
  }
  return files.map((file) => ({ ...file, removed: removed.has(file.path) }));
}

/**
 * GitHub's own trial merge cannot be used: it stays on an older main for as long as nothing asks for a new one.
 * @param {(git: Function, tree: string) => any} read  tree: the files once merged, or undefined when the two sides conflict.
 */
async function withMerge({ address, token, base, sha }, read) {
  const folder = await mkdtemp(join(tmpdir(), 'preview-'));
  // In the environment, never on the command line, which any program can read.
  const access = token && {
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader',
    GIT_CONFIG_VALUE_0: `authorization: basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`,
  };
  const git = (...args) => execFileSync('git', args, { cwd: folder, env: { ...process.env, ...access }, encoding: 'utf8', maxBuffer: 2 ** 26, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    git('clone', '--quiet', '--bare', address, '.');
    let tree;
    try {
      [tree] = git('merge-tree', '--write-tree', base, sha).split('\n');
    } catch (error) {
      if (error.status !== 1) throw error;
    }
    return read(git, tree);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/**
 * A program that opens the file follows links, Git shows where they point: only a normal file, in normal folders, says
 * the same to both.
 * @returns {Promise<{ conflict?: true, normal?: boolean, content?: string, files?: object[], tests?: { path: string, content?: string }[] }>}
 *   content: empty when there is no such file. files: { path, lines, removed }, all that the merge changes.
 *   tests: every program of specs/, and every link there, without content.
 */
export function readAfterMerge({ path, ...commits }) {
  return withMerge(commits, (git, tree) => {
    if (!tree) return { conflict: true };
    const files = readFiles(git, commits.base, tree);
    const mode = (place) => git('ls-tree', tree, '--', place).split(' ')[0];
    for (let folder = dirname(path); folder !== '.'; folder = dirname(folder)) {
      if (!['040000', ''].includes(mode(folder))) return { normal: false, files };
    }
    if (!['100644', ''].includes(mode(path))) return { normal: false, files };
    const tests = git('ls-tree', '-r', '-z', tree, '--', 'specs/').split('\0').filter(Boolean).flatMap((entry) => {
      const place = entry.slice(entry.indexOf('\t') + 1); // A name can hold tabs too.
      if (!entry.startsWith('100')) return [{ path: place }];
      return /\.[cm]?[jt]sx?$/.test(place) ? [{ path: place, content: git('show', `${tree}:${place}`) }] : [];
    });
    return { normal: true, content: mode(path) && git('show', `${tree}:${path}`), tests, files };
  });
}

/** What the merge changes, as text for the reviewer. */
export function readDiff(commits) {
  return withMerge(commits, (git, tree) => {
    if (!tree) throw new Error('No difference to review: conflict with main.');
    return git(...COMPARE, '--patch', commits.base, tree);
  });
}
