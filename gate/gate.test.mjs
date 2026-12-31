import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { AGENTS, OWNER, STRANGERS } from '../testing/accounts.mjs';

const { gate } = JSON.parse(await readFile(new URL('../settings.json', import.meta.url), 'utf8'));

/** Runs the real program with a "gh" that gives this pull request, fails on the rest, and notes the statuses. */
async function run(user, env) {
  const folder = await mkdtemp(join(tmpdir(), 'gate-'));
  try {
    const pr = { state: 'open', draft: false, body: 'Closes #4', user, head: { sha: 'abc' }, base: { ref: 'main', repo: { owner: OWNER } } };
    await writeFile(join(folder, 'gh'), `#!${process.execPath}
const path = process.argv[5];
if (path.endsWith('/pulls/7')) console.log(${JSON.stringify(JSON.stringify(pr))});
else if (path.includes('/statuses/')) require('node:fs').appendFileSync(${JSON.stringify(join(folder, 'statuses'))}, path);
else { console.error('gh: Server Error (HTTP 502)'); process.exit(1); }
`);
    await chmod(join(folder, 'gh'), 0o755);
    const { status } = spawnSync(process.execPath, [fileURLToPath(new URL('gate.mjs', import.meta.url))], {
      env: { ...process.env, PATH: `${folder}${delimiter}${process.env.PATH}`, STATE: 'active', GITHUB_REPOSITORY: 'owner/app', GITHUB_TOKEN: 'none', PR: '7', ...env },
    });
    return { status, statuses: await readFile(join(folder, 'statuses'), 'utf8').catch(() => '') };
  } finally {
    await rm(folder, { recursive: true });
  }
}

test('a failure shows on the commit, except for a stranger: it may be one of ours', async () => {
  const last = { STEP: 'decide', GATE_KEY: 'none', VERIFICATION: 'success', BRIEF: JSON.stringify({ number: 7, sha: 'abc', base: 'base' }) };
  for (const env of [{ STEP: 'prepare' }, last]) {
    assert.deepEqual(await run({ ...AGENTS, id: gate.agentsAccountId }, env), { status: 1, statuses: 'repos/owner/app/statuses/abc' });
  }
  assert.deepEqual(await run(STRANGERS[0], { STEP: 'prepare' }), { status: 1, statuses: '' });
});
