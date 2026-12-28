// The key of a merge gate: one per repository, the only thing that can change its main branch.

import { generateKeyPairSync } from 'node:crypto';

const champ = (bytes) => {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(bytes.length);
  return Buffer.concat([length, bytes]);
};

/** @returns {{ publique: string, privee: string }} in the formats that GitHub and ssh read. */
export function creerCle() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const brute = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url');
  return {
    publique: `ssh-ed25519 ${Buffer.concat([champ(Buffer.from('ssh-ed25519')), champ(brute)]).toString('base64')}`,
    privee: privateKey.export({ type: 'pkcs8', format: 'pem' }),
  };
}
