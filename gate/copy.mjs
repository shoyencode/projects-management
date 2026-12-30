// A copy of a repository that no .gitattributes of the project can change, for the gate and for the chain (chain/judge.mjs).

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Git takes any file that holds a null character for an image: no lines, no content. Only these names may be treated so.
export const MEDIA = [
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'heic', 'ico', 'icns', 'bmp', 'tif', 'tiff', 'woff', 'woff2', 'ttf', 'otf', 'eot',
  'mp3', 'm4a', 'aac', 'flac', 'ogg', 'opus', 'wav', 'mp4', 'm4v', 'mov', 'webm', 'pdf',
];

/** Wins over every .gitattributes of the project, which can hide a file, its number of lines, or change its copy. */
const ATTRIBUTES = [
  '* diff -text -eol -ident -filter -working-tree-encoding -export-ignore -export-subst',
  ...MEDIA.map((name) => `*.${name} !diff`),
].join('\n');

/** @param {(git: Function, folder: string) => any} read  Git in a temporary copy of the repository, where ATTRIBUTES apply. */
export async function withClone({ address, token, options = [] }, read) {
  const folder = await mkdtemp(join(tmpdir(), 'preview-'));
  // In the environment, never on the command line, which any program can read.
  const access = token && {
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader',
    GIT_CONFIG_VALUE_0: `authorization: basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`,
  };
  const git = (...args) => execFileSync('git', args, { cwd: folder, env: { ...process.env, ...access }, encoding: 'utf8', maxBuffer: 2 ** 28, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    git('clone', '--quiet', '--bare', ...options, address, '.');
    await mkdir(join(folder, 'info'), { recursive: true });
    await writeFile(join(folder, 'info', 'attributes'), ATTRIBUTES);
    return read(git, folder);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/** Not GitHub's archive, nor a plain one of Git: both leave out what a .gitattributes of the project says. */
export function copyFiles(git, tree, folder) {
  const file = join(folder, 'code.tar.gz');
  git('archive', '--format=tar.gz', '--prefix=code/', `--output=${file}`, tree);
  return readFileSync(file);
}

/** The same copy, for files already merged in a repository of this machine. No branch holds them: the clone shares its objects. */
export function copyTree(address, tree) {
  return withClone({ address, options: ['--shared'] }, (git, folder) => copyFiles(git, tree, folder));
}
