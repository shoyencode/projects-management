import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createKey } from './key.mjs';

test('writes a key that ssh reads, with both halves matching', async () => {
  const { publicKey, privateKey } = createKey();
  const file = join(await mkdtemp(join(tmpdir(), 'key-')), 'key');
  await writeFile(file, privateKey, { mode: 0o600 });
  assert.equal(execFileSync('ssh-keygen', ['-y', '-P', '', '-f', file], { encoding: 'utf8' }).trim().split(' ').slice(0, 2).join(' '), publicKey);
  assert.notEqual(createKey().publicKey, publicKey);
});
