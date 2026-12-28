// The key of a merge gate: one per repository, the only thing that can change its main branch.

import { generateKeyPairSync, randomBytes } from 'node:crypto';

const entier = (value) => {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(value);
  return bytes;
};
const champ = (value) => Buffer.concat([entier(Buffer.byteLength(value)), Buffer.from(value)]);

/**
 * Written in OpenSSH's own format: older versions, as on GitHub's runners, do not read the standard one.
 * @returns {{ publique: string, privee: string }}
 */
export function creerCle() {
  const { x, d } = generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' });
  const [brute, graine] = [x, d].map((value) => Buffer.from(value, 'base64url'));
  const publique = Buffer.concat([champ('ssh-ed25519'), champ(brute)]);
  const controle = randomBytes(4);
  const secret = Buffer.concat([controle, controle, publique, champ(Buffer.concat([graine, brute])), champ('porte')]);
  const remplissage = Buffer.from(Array.from({ length: (8 - (secret.length % 8)) % 8 }, (_, index) => index + 1));
  const cle = Buffer.concat([
    Buffer.from('openssh-key-v1\0'),
    ...[champ('none'), champ('none'), champ(''), entier(1), champ(publique), champ(Buffer.concat([secret, remplissage]))],
  ]);
  return {
    publique: `ssh-ed25519 ${publique.toString('base64')}`,
    privee: `-----BEGIN OPENSSH PRIVATE KEY-----\n${cle.toString('base64').match(/.{1,70}/g).join('\n')}\n-----END OPENSSH PRIVATE KEY-----\n`,
  };
}
