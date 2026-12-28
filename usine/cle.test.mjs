import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { creerCle } from './cle.mjs';

test('writes a key that ssh reads, with both halves matching', async () => {
  const { publique, privee } = creerCle();
  const fichier = join(await mkdtemp(join(tmpdir(), 'cle-')), 'cle');
  await writeFile(fichier, privee, { mode: 0o600 });
  assert.equal(execFileSync('ssh-keygen', ['-y', '-P', '', '-f', fichier], { encoding: 'utf8' }).trim().split(' ').slice(0, 2).join(' '), publique);
  assert.notEqual(creerCle().publique, publique);
});
