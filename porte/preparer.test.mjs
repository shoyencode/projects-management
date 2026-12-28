import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fauxGitHub } from '../essais/faux-github.mjs';
import { preparer } from './preparer.mjs';

const ICI = 'repos/owner/app';
const DESCRIPTION = 'Closes #4\n\n## Vérifié\nTout.\n\n## Pas vérifié\nRien.\n';
const CONDITIONS = { commandes: ['npm run check'], lignesMax: 400, relecturesMax: 3, fusionAuto: true };
const encoder = (value) => ({ content: Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64') });

async function essayer({ pr = {}, fichiers = ['src/App.tsx'], etat = 'actif', conditions = CONDITIONS, reviews = [], routes = {} } = {}) {
  const github = fauxGitHub({
    ...routes,
    [`GET ${ICI}/pulls/7`]: { state: 'open', draft: false, mergeable: true, body: DESCRIPTION, user: { login: 'agents' }, head: { sha: 'abc' }, base: { ref: 'main' }, ...pr },
    [`GET ${ICI}/git/ref/heads/main`]: { object: { sha: 'base' } },
    [`GET ${ICI}/contents/conditions.json\\?ref=base`]: encoder(conditions),
    [`GET ${ICI}/contents/.github/CODEOWNERS\\?ref=base`]: encoder('/package.json @owner\n/conditions.json @owner\n'),
    [`GET ${ICI}/pulls/7/files.*`]: fichiers.map((file) => ({ changes: 5, ...(typeof file === 'string' ? { filename: file } : file) })),
    [`GET ${ICI}/pulls/7/reviews.*`]: reviews,
  });
  const { resultat, dossier } = await preparer(7, { github, depot: 'owner/app', etat, lien: 'https://example.com' });
  const envois = (path) => github.appels.filter((appel) => appel.method === 'POST' && appel.path === `${ICI}/${path}`).map(({ body }) => body);
  return { resultat, dossier, statuts: envois('statuses/abc').map(({ state }) => state), avis: envois('pulls/7/reviews').map(({ body }) => body) };
}

test('prepares an ordinary change, on the commit of main that will be checked', async () => {
  const { dossier, statuts } = await essayer();
  assert.deepEqual(dossier, { numero: 7, sha: 'abc', base: 'base', commandes: ['npm run check'], relecturesMax: 3, sensible: [], cibles: ['preprod'] });
  assert.deepEqual(statuts, ['pending']);
});

test('reads the conditions on main, never in the pull request', async () => {
  const routes = { [`GET ${ICI}/contents/conditions.json\\?ref=abc`]: encoder({ ...CONDITIONS, commandes: ['true'] }) };
  const { dossier } = await essayer({ fichiers: ['conditions.json'], routes });
  assert.deepEqual(dossier.commandes, ['npm run check']);
  assert.match(dossier.sensible[0], /conditions\.json/);
});

test('stops when the conditions are missing', async () => {
  await assert.rejects(essayer({ conditions: '' }), /absent ou illisible/);
});

test('does nothing for a draft, a closed pull request, another branch, a pause or a conflict', async () => {
  for (const pr of [{ draft: true }, { state: 'closed' }, { base: { ref: 'autre' } }]) {
    const essai = await essayer({ pr });
    assert.deepEqual([essai.dossier, essai.statuts], [undefined, []]);
  }
  const pause = await essayer({ etat: 'pause' });
  assert.deepEqual([pause.dossier, pause.statuts], [undefined, ['pending']]);
  const conflit = await essayer({ pr: { mergeable: false } });
  assert.deepEqual([conflit.dossier, conflit.statuts], [undefined, ['failure']]);
});

test('refuses broken rules before running anything, and says it once per commit', async () => {
  const essai = await essayer({ pr: { body: 'Closes #4' } });
  assert.deepEqual([essai.dossier, essai.statuts], [undefined, ['failure']]);
  assert.match(essai.avis[0], /Règles non respectées/);
  const encore = await essayer({ pr: { body: 'Closes #4' }, reviews: [{ user: { login: 'github-actions[bot]' }, body: essai.avis[0] }] });
  assert.deepEqual([encore.statuts, encore.avis], [['failure'], []]);
});

test('sees a test that was moved away', async () => {
  assert.equal((await essayer({ fichiers: [{ filename: 'src/ancien.ts', previous_filename: 'specs/accueil.spec.ts' }] })).dossier, undefined);
});

test('asks for the owner until automatic merges are on', async () => {
  assert.match((await essayer({ conditions: { ...CONDITIONS, fusionAuto: false } })).dossier.sensible[0], /pas encore activée/);
});

test('only deploys what changes the application, and ships a new version', async () => {
  for (const fichiers of [['docs/PRODUCT.md', 'README.md'], ['specs/a.spec.ts', 'specs/en-attente.json']]) {
    assert.deepEqual((await essayer({ fichiers })).dossier.cibles, []);
  }
  const routes = {
    [`GET ${ICI}/contents/package.json\\?ref=base`]: encoder({ version: '1.0.0' }),
    [`GET ${ICI}/contents/package.json\\?ref=abc`]: encoder({ version: '1.1.0' }),
  };
  assert.deepEqual((await essayer({ fichiers: ['package.json', 'CHANGELOG.md'], routes })).dossier.cibles, ['preprod', 'production']);
});
