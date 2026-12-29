// Asks Claude to review a pull request. It can only read, and never sees any secret but its own sign-in.

import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const text = { type: 'string' };
export const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['verdict', 'problems', 'sensitive', 'reason', 'summary'],
  properties: {
    verdict: { type: 'string', enum: ['ok', 'fix'] },
    problems: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['file', 'line', 'problem', 'proof', 'fix'],
        properties: { file: text, line: { type: 'integer' }, problem: text, proof: text, fix: text },
      },
    },
    sensitive: { type: 'boolean' },
    reason: text,
    summary: text,
  },
};

/** Tells a used-up quota, which only needs time, from a real failure. */
export function readAnswer(stdout, stderr = '') {
  let output;
  try {
    output = JSON.parse(stdout);
  } catch {
    return { error: (stderr || stdout || 'no answer').trim().slice(0, 300) };
  }
  if (output.is_error) {
    const message = String(output.result ?? '');
    return /\blimit\b|\b429\b/i.test(message) ? { quota: message.slice(0, 200) } : { error: message.slice(0, 300) || 'unknown error' };
  }
  const answer = output.structured_output;
  if (!answer) return { error: 'answer without a verdict' };
  // The verdict must match the list, whatever the model wrote.
  return { ...answer, verdict: answer.problems.length > 0 ? 'fix' : 'ok' };
}

/** A symbolic link in the reviewed code could lead the reviewer to the files of the runner. */
export async function removeLinks(folder) {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  await Promise.all(entries.filter((entry) => entry.isSymbolicLink()).map((entry) => rm(join(entry.parentPath, entry.name))));
}

/** prompt and schema: another reviewer than the one of the projects, such as the judge of chain/. */
export async function review({ archive, mission, description, diff }, { model, effort, claudeCode }, { prompt = new URL('reviewer.md', import.meta.url), schema = SCHEMA } = {}) {
  const folder = await mkdtemp(join(tmpdir(), 'review-'));
  await mkdir(join(folder, 'code'));
  await Promise.all([
    writeFile(join(folder, 'mission.md'), mission),
    writeFile(join(folder, 'pr.md'), description),
    writeFile(join(folder, 'changes.diff'), diff),
    writeFile(join(folder, 'code.tar.gz'), archive),
  ]);
  const tar = spawnSync('tar', ['-xzf', 'code.tar.gz', '-C', 'code', '--strip-components=1'], { cwd: folder, encoding: 'utf8' });
  if (tar.status !== 0) throw new Error(`Unreadable archive: ${tar.stderr}`);
  await removeLinks(join(folder, 'code'));

  const { PATH, HOME, CLAUDE_CODE_OAUTH_TOKEN } = process.env;
  const { stdout, stderr, error } = spawnSync(
    'npx',
    [
      '--yes', `@anthropic-ai/claude-code@${claudeCode}`,
      '-p', 'Review this pull request.',
      '--system-prompt-file', fileURLToPath(prompt),
      '--model', model,
      '--effort', effort,
      '--tools', 'Read,Grep,Glob',
      '--restricted', // File tools stay inside this folder,
      '--permission-mode', 'dontAsk', // and whatever would need a permission is refused.
      '--setting-sources', 'user', // Ignores the settings, hooks and instructions of the code under review.
      '--strict-mcp-config',
      '--disable-slash-commands',
      '--no-session-persistence',
      '--output-format', 'json',
      '--json-schema', JSON.stringify(schema),
    ],
    { cwd: folder, encoding: 'utf8', timeout: 11 * 60_000, maxBuffer: 32 * 1024 * 1024, env: { PATH, HOME, CLAUDE_CODE_OAUTH_TOKEN } },
  );
  if (error) return { error: error.code === 'ETIMEDOUT' ? 'the review took too long' : error.message };
  return readAnswer(stdout, stderr);
}
