// The key of a merge gate: one per repository, the only thing that can change its main branch.

import { generateKeyPairSync, randomBytes } from 'node:crypto';

const integer = (value) => {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(value);
  return bytes;
};
const field = (value) => Buffer.concat([integer(Buffer.byteLength(value)), Buffer.from(value)]);

/**
 * Written in OpenSSH's own format: older versions, as on GitHub's runners, do not read the standard one.
 * @returns {{ publicKey: string, privateKey: string }}
 */
export function createKey() {
  const { x, d } = generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' });
  const [raw, seed] = [x, d].map((value) => Buffer.from(value, 'base64url'));
  const publicPart = Buffer.concat([field('ssh-ed25519'), field(raw)]);
  const check = randomBytes(4);
  const secretPart = Buffer.concat([check, check, publicPart, field(Buffer.concat([seed, raw])), field('gate')]);
  const padding = Buffer.from(Array.from({ length: (8 - (secretPart.length % 8)) % 8 }, (_, index) => index + 1));
  const key = Buffer.concat([
    Buffer.from('openssh-key-v1\0'),
    ...[field('none'), field('none'), field(''), integer(1), field(publicPart), field(Buffer.concat([secretPart, padding]))],
  ]);
  return {
    publicKey: `ssh-ed25519 ${publicPart.toString('base64')}`,
    privateKey: `-----BEGIN OPENSSH PRIVATE KEY-----\n${key.toString('base64').match(/.{1,70}/g).join('\n')}\n-----END OPENSSH PRIVATE KEY-----\n`,
  };
}
