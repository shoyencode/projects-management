// The fixed rules of the merge gate, without any AI. They only look at what a pull request changes.

import { posix } from 'node:path';

// Everything in specs/ can change what the tests really check, whatever its name: Playwright loads support.js before support.ts.
const isTest = (path) => path.startsWith('specs/') && path !== 'specs/pending.json';
const isHelper = (path) => isTest(path) && !path.endsWith('.spec.ts');
/** What tells the agents how to work: Claude reads it in any folder. */
const isRule = (path) => /(^|\/)(AGENTS\.md|CLAUDE(\.local)?\.md|\.claude)(\/|$)/i.test(path);
/** What a project must do, and how. */
const isGuide = (path) => path === 'docs/PRODUCT.md' || isRule(path);
const isCode = (path) => !path.startsWith('specs/') && !path.startsWith('docs/');

/**
 * Files outside specs/ that an acceptance test names by a relative path, whatever it does with them: once merged, they
 * could change along with the code. In a locator, ".." is a place in the page.
 */
function outsideFiles({ path, content }) {
  const names = [...content.matchAll(/(?<!locator\(\s*)['"`](\.\.?(?:\/[^'"`]*|(?=['"`])))/gi)].map(([, name]) => name);
  return names.filter((name) => {
    const target = posix.join(posix.dirname(path), name);
    return target !== 'app.json' && !`${target}/`.startsWith('specs/');
  });
}

/**
 * How many times each acceptance test is there, by its title, as in pending.json. Skipped or in a comment, it is not.
 * Playwright never opens node_modules. A file whose titles cannot be read counts as one test.
 */
function countTests(files) {
  const counts = new Map();
  for (const { path, content } of files) {
    if (!path.endsWith('.spec.ts') || path.includes('/node_modules/') || content === undefined) continue;
    const code = content.replace(/(['"])(?:\\.|(?!\1)[^\\\n])*\1|`(?:\\.|[^\\`])*`|\/\/.*|\/\*[\s\S]*?\*\//g, (found) => (found.startsWith('/') ? '' : found));
    const titles = [...code.matchAll(/(?<![.\w$])test\(\s*(?:(['"`])((?:\\.|(?!\1)[^\\])*)\1|([^'"`,()]+))/gs)].map(([, , text, name]) => (text ?? name).replace(/\\(.)/gs, '$1').trim());
    for (const title of titles.length > 0 ? titles : [path]) counts.set(title, (counts.get(title) ?? 0) + 1);
  }
  return counts;
}

/** The acceptance tests of main that would be gone. Moved to another file that Playwright runs, a test is still there. */
function deletedTests(before, after) {
  const left = countTests(after);
  return [...countTests(before)].filter(([title, count]) => (left.get(title) ?? 0) < count).map(([title]) => title);
}

/**
 * Patterns of CODEOWNERS: "/folder/", "/file" or "/name*.ext", all from the root of the repository. Each reserves that
 * name, which can be a link in place of a folder, and all that a folder of that name holds. The globs of Node skip hidden files.
 */
export function reservedFiles(codeowners) {
  return codeowners
    .split('\n')
    .filter((line) => line.startsWith('/'))
    .map((line) => line.split(/\s+/)[0].slice(1).replace(/\/$/, ''))
    .map((pattern) => new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '[^/]*')}(/|$)`));
}

/**
 * What a project that merges without approval can never change: the workflows, the only files that reach a key; the
 * conditions, which hold the number of reviews, and stop every check when unreadable; what turns the search for secrets off; what its agents obey or start by
 * itself, because their account reaches every project. Its outline is not there: it only says what to build.
 */
export function forbiddenFiles(files) {
  const fixed = /^(conditions\.json|docs\/LEARNINGS\.md|\.gitleaks(\.toml|ignore))(\/|$)|(^|\/)(\.github|\.mcp\.json)(\/|$)/i;
  return files.filter(({ path }) => fixed.test(path) || isRule(path)).map(({ path }) => `${path} cannot change in a project that merges without approval. Leave it as it is on main.`);
}

/**
 * Whether a change holds acceptance tests, their list or their test data, and nothing else but ordinary documents. It
 * names what is free, never what is locked: a new specs/support.js, or a file that nobody thought of, is not free.
 */
export function onlyTests(files) {
  const free = /^(specs\/([^/]+\.spec\.ts|pending\.json|fixtures\/github\.json)|docs\/[^/]+\.md)$/;
  const locked = /^docs\/(SECURITY|PRODUCT|LEARNINGS|GITHUB_KEY)\.md$/i;
  return files.some(({ path }) => path.startsWith('specs/')) && files.every(({ path }) => free.test(path) && !locked.test(path) && !isRule(path));
}

function section(description, title) {
  const content = description.replace(/<!--[\s\S]*?-->/g, '').match(new RegExp(`^## ${title}\\s*\\n([\\s\\S]*?)(?=^## |$(?![\\s\\S]))`, 'm'));
  return content?.[1].trim() ?? '';
}

/**
 * @param {boolean} change.testsAlone  The change passes "onlyTests", in a project where that is enough not to wait.
 * @returns {{ refusals: string[], sensitive: string[] }} refusals: what blocks the pull request.
 *   sensitive: why the owner must approve it.
 */
export function examine({ files, description, pendingBefore, pendingAfter, testsBefore, tests, codeowners, robot, maxLines, testsAlone = false }) {
  const paths = files.map(({ path }) => path);
  const refusals = [];
  const sensitive = [];

  if (!robot) {
    if (!/^(closes|refs) #\d+/im.test(description)) refusals.push('The description names no mission. Start it with "Closes #number" or "Refs #number".');
    for (const title of ['Verified', 'Not verified']) {
      if (!section(description, title)) refusals.push(`The section "${title}" of the description is empty.`);
    }
  }
  if (paths.some(isTest) && paths.some(isCode)) {
    refusals.push('This pull request changes acceptance tests along with the code. Every file of specs/ except pending.json counts as a test. Make two of them: the tests first, then the code.');
  }
  const added = pendingAfter.filter((title) => !pendingBefore.includes(title));
  if (added.length > 0 && paths.some(isCode)) {
    refusals.push(`A pull request with code can only shorten specs/pending.json. Added: ${added.join(', ')}.`);
  }
  for (const test of tests) {
    if (test.content === undefined) refusals.push(`${test.path} must be a normal file, not a link.`);
    else for (const name of outsideFiles(test)) refusals.push(`${test.path} uses "${name}". In specs/, only use packages, app.json and other files of specs/.`);
  }

  // First, because GitHub cuts the status that shows these reasons.
  const deleted = deletedTests(testsBefore, tests);
  if (deleted.length > 0) sensitive.push(`acceptance test deleted or renamed ("${deleted[0]}"${deleted.length > 1 ? ` and ${deleted.length - 1} more` : ''})`);
  const reserved = reservedFiles(codeowners);
  const touched = paths.filter((path) => (isHelper(path) && !testsAlone) || isGuide(path) || reserved.some((pattern) => pattern.test(path)));
  if (touched.length > 0) sensitive.push(`reserved files (${touched.slice(0, 3).join(', ')}${touched.length > 3 ? '…' : ''})`);
  const lines = files.filter(({ path }) => path !== 'package-lock.json').reduce((total, file) => total + file.lines, 0);
  if (lines > maxLines && !testsAlone) sensitive.push(`${lines} changed lines, over the limit of ${maxLines}`);
  return { refusals, sensitive };
}
