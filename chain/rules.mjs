// The fixed rules of the chain that will decide on the changes of this repository, without any AI. No judgment can lift them.
// Everything is read from two commits, never from a pull request, whose branch and target can change meanwhile.

import { execFileSync } from 'node:child_process';

/** What decides: the workflows, the click, this folder and its measure, the files that they load, the text that the review of every project follows, and what sets the rights of the projects. */
const CORE = new RegExp([
  /^(approval|chain|improvement\/chain-measure)(\/|$)/,
  /(^|\/)\.github(\/|$)/,
  /^(setup\.ps1|settings\.json|gate\/(reviewer\.md|(review|copy)\.mjs)|factory\/(github|create-repo|factory|key-protection)\.mjs|template\/conditions\.json|testing\/fake-github\.mjs)$/,
  /(^|\/)(package(-lock)?\.json|npm-shrinkwrap\.json|\.npmrc|\.gitattributes|\.gitmodules)$/,
].map(({ source }) => source).join('|'));
const ACCESS = /secrets\s*(\.\w|\[)|\b(FACTORY|AGENTS|APPROVAL|CLOUDFLARE_API|CLAUDE_CODE_OAUTH)_TOKEN\b|\bGATE_KEY\b|\bpermissions['"]?\s*:|ruleset|bypass_actors|collaborators/i;
const MAX_LINES = 400;
const MAX_LENGTH = 2000;

/** In a test, only what removes a check is handed to the judge. In a program, every line: no list of words finds all leaks. */
const CHECK = /^\s*(test|it|describe)(\.\w+)*\s*\(|\bassert\b/;
const SKIPPED = /\.(skip|todo|only)\s*\(|\b(skip|todo|only)\s*:|\bexit\b/;
const isTest = (path) => path.endsWith('.test.mjs');
const isText = (path) => path.endsWith('.md');
const isInstruction = (path) => /^projects\/|(^|\/)(CLAUDE|AGENTS)\.md$|(^|\/)\.claude\//.test(path);

const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

/** Git in this folder, without the .gitattributes of the change, which can hide what a file holds. */
export function openGit(cwd = process.cwd()) {
  return (...args) => execFileSync('git', [`--attr-source=${EMPTY_TREE}`, '--literal-pathspecs', ...args], { cwd, maxBuffer: 2 ** 27, stdio: ['ignore', 'pipe', 'pipe'] });
}

/** @returns {{ conflict?: true, tree?: string, diff?: string, files?: { path: string, normal: boolean, count: number, lines: { sign: string, at: number, text: string }[] }[] }} */
export function readChange(git, base, sha) {
  for (const commit of [base, sha]) git('cat-file', '-e', `${commit}^{commit}`); // Unknown: an error, not a conflict.
  let tree;
  try {
    [tree] = git('merge-tree', '--write-tree', base, sha).toString().split('\n');
  } catch (error) {
    if (error.status === 1) return { conflict: true };
    throw error;
  }
  const compare = (...args) => git('diff-tree', '-r', '--no-renames', ...args).toString();
  const raw = compare('-z', '--raw', base, tree).split('\0');
  const files = [];
  for (let at = 0; at + 1 < raw.length; at += 2) {
    const [before, after] = raw[at].slice(1).split(' ');
    const path = raw[at + 1];
    const [added, removed] = compare('-z', '--numstat', base, tree, '--', path).split('\t');
    files.push({
      path,
      normal: [before, after].every((mode) => ['000000', '100644', '100755'].includes(mode)) && added !== '-',
      count: (Number(added) || 0) + (Number(removed) || 0),
      lines: readLines(compare('--unified=0', '--patch', base, tree, '--', path)),
    });
  }
  return { tree, files, diff: compare('--patch', base, tree) };
}

function readLines(patch) {
  const lines = [];
  let place;
  for (const text of patch.split('\n')) {
    const start = text.match(/^@@ -(\d+)\S* \+(\d+)/);
    if (start) place = { '-': Number(start[1]), '+': Number(start[2]) };
    else if (place && '+-'.includes(text[0] ?? ' ')) lines.push({ sign: text[0], at: place[text[0]]++, text: text.slice(1) });
  }
  return lines;
}

/** @returns {{ waits: string[], points: string[] }} waits: why the owner must approve. points: what the judge must clear. */
export function examine(files) {
  const waits = [];
  const points = [];
  const total = files.reduce((sum, { count }) => sum + count, 0);
  if (total > MAX_LINES) waits.push(`${total} changed lines, over the limit of ${MAX_LINES}`);
  for (const { path, normal, lines } of files) {
    if (CORE.test(path)) waits.push(`${path} takes part in the decisions`);
    if (!normal) waits.push(`${path} is a link, a program or a content that cannot be read as text`);
    if (!isTest(path) && !isText(path) && lines.some(({ text }) => ACCESS.test(text))) waits.push(`${path} names a key or a right`);
    if (lines.some(({ text }) => text.length > MAX_LENGTH)) waits.push(`${path} has a line too long to be read`);
    for (const { sign, at, text } of lines) {
      const told = isTest(path) ? (sign === '-' ? CHECK : SKIPPED).test(text) : isInstruction(path) || !isText(path);
      if (told && text.trim()) points.push(`${path}:${at} ${sign} ${text.trim()}`);
    }
  }
  return { waits, points: total > MAX_LINES ? [] : points }; // Too long to clear line by line: it waits anyway.
}

/**
 * What is wrong with the report of the thread that attacked this very commit, or nothing. It shows that the attack was
 * not forgotten. It cannot stop a lie: all agents write with the same account.
 */
export function reportProblem({ comments, sha, description, account }) {
  const report = comments.filter(({ user, body }) => user?.login === account && body?.startsWith(`Attack of ${sha}`)).at(-1)?.body.split(/\r?\n---\r?\n/)[0].trim();
  if (!report) return 'no report of an attack on this commit';
  const sessions = (text) => text.match(/session_\w+/g) ?? [];
  const attacker = sessions(report);
  if (attacker.length !== 1) return 'the report does not name one thread';
  if (sessions(description).length === 0 || sessions(description).includes(attacker[0])) return 'the attack must come from another thread than the author, and both must be named';
  if ((report.match(/^- Tried: .+ Result: .+$/gm) ?? []).length < 3) return 'the report gives fewer than 3 attempts with their results';
  if (!/\nNo objection\.$/.test(report)) return 'the attack ended with an objection';
}
