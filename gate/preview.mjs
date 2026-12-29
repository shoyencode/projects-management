// What the pull request would do once merged. Git only compares contents here: nothing is checked out or run.
// Everything comes from the two commits to merge, never from the number of the pull request: its branch and its target
// can change while GitHub answers, then change back.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dirname } from 'node:path/posix';

// Git takes any file that holds a null character for an image: no lines, no content. Only these names may be treated so.
const MEDIA = [
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'heic', 'ico', 'icns', 'bmp', 'tif', 'tiff', 'woff', 'woff2', 'ttf', 'otf', 'eot',
  'mp3', 'm4a', 'aac', 'flac', 'ogg', 'opus', 'wav', 'mp4', 'm4v', 'mov', 'webm', 'pdf',
];
const isMedia = (path) => new RegExp(`\\.(${MEDIA.join('|')})$`, 'i').test(path);

/** Wins over every .gitattributes of the project, which can hide a file, its number of lines, or change its copy. */
const ATTRIBUTES = [
  '* diff -text -eol -ident -filter -working-tree-encoding -export-ignore -export-subst',
  ...MEDIA.map((name) => `*.${name} !diff`),
].join('\n');

function compare(git, format, base, tree) {
  const run = (...options) => git('-c', 'core.ignoreCase=true', 'diff-tree', '-r', ...options, base, tree);
  // An "image" renamed into a program: nobody has read it yet, so it counts as a new file.
  const renames = run('-z', '--find-renames', '--diff-filter=R', '--name-status').split('\0');
  const disguised = renames.some((old, index) => index % 3 === 1 && isMedia(old) && !isMedia(renames[index + 1]));
  return run(disguised ? '--no-renames' : '--find-renames', ...format);
}

/** A renamed file counts at both places: moving a test away changes it too. Git gives "-" lines for an image. */
function readFiles(git, base, tree) {
  const removed = new Set(git('diff-tree', '-r', '-z', '--no-renames', '--diff-filter=D', '--name-only', base, tree).split('\0'));
  const parts = compare(git, ['-z', '--numstat'], base, tree).split('\0');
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
  const git = (...args) => execFileSync('git', args, { cwd: folder, env: { ...process.env, ...access }, encoding: 'utf8', maxBuffer: 2 ** 28, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    git('clone', '--quiet', '--bare', address, '.');
    await mkdir(join(folder, 'info'), { recursive: true });
    await writeFile(join(folder, 'info', 'attributes'), ATTRIBUTES);
    let tree;
    try {
      [tree] = git('merge-tree', '--write-tree', base, sha).split('\n');
    } catch (error) {
      if (error.status !== 1) throw error;
    }
    return read(git, tree, folder);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/** Every program of specs/, and every link there, without content. */
function readTests(git, tree) {
  return git('ls-tree', '-r', '-z', tree, '--', 'specs/').split('\0').filter(Boolean).flatMap((entry) => {
    const path = entry.slice(entry.indexOf('\t') + 1); // A name can hold tabs too.
    if (!entry.startsWith('100')) return [{ path }];
    return /\.[cm]?[jt]sx?$/.test(path) ? [{ path, content: git('show', `${tree}:${path}`) }] : [];
  });
}

/**
 * A program that opens the file follows links, Git shows where they point: only a normal file, in normal folders, says
 * the same to both.
 * @returns {Promise<{ conflict?: true, normal?: boolean, content?: string, files?: object[], testsBefore?: object[], tests?: { path: string, content?: string }[] }>}
 *   content: empty when there is no such file. files: { path, lines, removed }, all that the merge changes.
 *   testsBefore, tests: the programs of specs/ on main, and once merged.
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
    return { normal: true, content: mode(path) && git('show', `${tree}:${path}`), testsBefore: readTests(git, commits.base), tests: readTests(git, tree), files };
  });
}

/**
 * What the reviewer reads: the difference, and a copy of all the files once merged. Not GitHub's archive, which leaves
 * out what a .gitattributes of the project says.
 */
export function readForReview(commits) {
  return withMerge(commits, (git, tree, folder) => {
    if (!tree) throw new Error('Nothing to review: conflict with main.');
    // A null character would make the whole difference look like an image to the tools of the reviewer.
    const diff = compare(git, ['--patch'], commits.base, tree).replaceAll('\0', '\u2400');
    const file = join(folder, 'code.tar.gz');
    git('archive', '--format=tar.gz', '--prefix=code/', `--output=${file}`, tree);
    return { diff, archive: readFileSync(file) };
  });
}
