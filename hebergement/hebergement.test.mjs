import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { creer } from './cloudflare.mjs';
import { commitDeVersion, notesDeVersion } from './deployer.mjs';
import { choisirHebergeur } from './index.mjs';

const ENV = { CLOUDFLARE_API_TOKEN: 'jeton', CLOUDFLARE_ACCOUNT_ID: 'compte' };
const PREFIXE = 'https://api.cloudflare.com/client/v4/accounts/compte';

/** A fake Cloudflare account. */
function compte({ scripts = [], bases = {}, sante = [200], telechargement = { ok: true, status: 200, text: async () => 'CREATE TABLE a;' } } = {}) {
  const appels = [];
  const commandes = [];
  const fetch = async (url, { method = 'GET', body } = {}) => {
    if (url.endsWith('/api/sante')) return { ok: sante[0] === 200, status: sante.length > 1 ? sante.shift() : sante[0] };
    if (url === 'https://export.example') return telechargement;
    const path = url.replace(PREFIXE, '');
    appels.push(`${method} ${path}`);
    const repondre = (result) => ({ json: async () => ({ success: true, result }) });
    if (path === '/workers/subdomain') return repondre({ subdomain: 'moi' });
    if (path === '/workers/scripts') return repondre(scripts.map((id) => ({ id })));
    if (path.startsWith('/d1/database?name=')) {
      const cherche = path.split('=')[1];
      return repondre(Object.entries(bases).filter(([name]) => name.includes(cherche)).map(([name, uuid]) => ({ name, uuid })));
    }
    if (path.endsWith('/export')) return repondre(JSON.parse(body).current_bookmark ? { status: 'complete', result: { signed_url: 'https://export.example' } } : { status: 'active', at_bookmark: 'b' });
    if (method === 'POST') return repondre({ uuid: 'nouvelle' });
    return repondre(null);
  };
  const hebergeur = creer(ENV, { fetch, executer: (command, env) => commandes.push([command.join(' '), Boolean(env)]), attendre: async () => {} });
  return { hebergeur, appels, commandes };
}

async function dansUnProjet(config, action) {
  const depart = process.cwd();
  const dossier = await mkdtemp(join(tmpdir(), 'projet-'));
  const sortie = join(dossier, '.cloudflare/output/v1/workers/default');
  await mkdir(sortie, { recursive: true });
  await writeFile(join(sortie, 'worker.config.json'), JSON.stringify(config));
  process.chdir(dossier);
  try {
    return { resultat: await action(), config: JSON.parse(await readFile(join(sortie, 'worker.config.json'), 'utf8')) };
  } finally {
    process.chdir(depart);
  }
}

test('deploys: build without secrets, database before code, then a real answer', async () => {
  const { hebergeur, commandes, appels } = compte({ sante: [404, 200] });
  const { resultat, config } = await dansUnProjet({ name: 'app-preprod', env: { DB: { type: 'd1', name: 'app-preprod-db' }, TEXTE: { type: 'text' } } }, () => hebergeur.deployer('app', 'preprod'));
  assert.equal(resultat, 'https://app-preprod.moi.workers.dev');
  assert.deepEqual(commandes, [
    ['cf build --mode preprod', false],
    ['cf d1 migrations apply nouvelle', true],
    ['cf deploy --prebuilt --no-provision', true],
  ]);
  assert.deepEqual(config.env.DB, { type: 'd1', id: 'nouvelle' });
  assert.ok(appels.includes('POST /d1/database'));
});

test('reuses the database that already exists', async () => {
  const { hebergeur, commandes, appels } = compte({ bases: { 'app-db': 'connue', 'autre-app-db': 'autre' } });
  await dansUnProjet({ name: 'app', env: { DB: { type: 'd1', name: 'app-db' } } }, () => hebergeur.deployer('app', 'production'));
  assert.equal(commandes[1][0], 'cf d1 migrations apply connue');
  assert.ok(!appels.includes('POST /d1/database'));
});

test('refuses to overwrite another application', async () => {
  const { hebergeur, commandes } = compte({ scripts: ['boutique', 'app-preprod'] });
  await assert.rejects(hebergeur.verifierNom('app'), /app-preprod/);
  await hebergeur.verifierNom('autre');
  await assert.rejects(dansUnProjet({ name: 'boutique' }, () => hebergeur.deployer('app', 'production')), /au lieu de « app »/);
  assert.deepEqual(commandes.map(([command]) => command), ['cf build --mode production'], 'nothing was deployed');
});

test('says when the application does not answer', async () => {
  const { hebergeur } = compte({ sante: [500] });
  await assert.rejects(dansUnProjet({ name: 'app' }, () => hebergeur.deployer('app', 'production')), /ne répond pas \(500\)/);
});

test('backs up and deletes the databases of this project only', async () => {
  const { hebergeur, appels } = compte({ scripts: ['app', 'boutique'], bases: { 'app-db': 'une', 'mon-app-db': 'autre' } });
  const [fichier, ...reste] = await hebergeur.sauvegarder('app');
  assert.equal(await readFile(fichier, 'utf8'), 'CREATE TABLE a;');
  assert.deepEqual(reste, []);
  assert.deepEqual(await hebergeur.supprimer('app'), ['app', 'app-db']);
  assert.deepEqual(appels.filter((appel) => appel.startsWith('DELETE')), ['DELETE /workers/scripts/app?force=true', 'DELETE /d1/database/une']);
});

test('never takes a failed download for a backup', async () => {
  for (const telechargement of [{ ok: false, status: 403, text: async () => 'denied' }, { ok: true, status: 200, text: async () => '' }]) {
    await assert.rejects(compte({ bases: { 'app-db': 'une' }, telechargement }).hebergeur.sauvegarder('app'), /impossible/);
  }
});

test('ships the commit of the approved version, once', () => {
  assert.throws(() => commitDeVersion(() => '', '0.0.0'), /Aucune version approuvée/);
  assert.equal(commitDeVersion(() => 'v1.2.0', '1.2.0'), null);
});

test('ships what the gate merged, not the branch of the agent', async () => {
  const dossier = await mkdtemp(join(tmpdir(), 'version-'));
  const git = (...args) => execFileSync('git', ['-C', dossier, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' }).trim();
  const valider = async (fichier, contenu) => {
    await writeFile(join(dossier, fichier), contenu);
    git('add', '.');
    git('commit', '--quiet', '-m', fichier);
  };
  const version = (numero) => valider('package.json', `{\n  "version": "${numero}"\n}\n`);
  git('init', '--quiet', '-b', 'main');
  await version('1.0.0');
  git('switch', '--quiet', '-c', 'claude/version');
  await version('1.1.0');
  git('switch', '--quiet', 'main');
  await valider('correctif.txt', 'fusionné pendant que la version attendait');
  git('merge', '--quiet', '--no-ff', '-m', 'release', 'claude/version');
  const fusion = git('rev-parse', 'HEAD');
  await valider('suite.txt', 'pour la prochaine version');

  assert.equal(commitDeVersion(git, '1.1.0'), fusion);
  assert.match(git('ls-tree', '--name-only', fusion), /correctif\.txt/);
});

test('publishes the notes of one version', () => {
  const changelog = '# Versions\n\n## 1.2.0 — 3 janvier\n\n- Un bouton.\n\n## 1.1.0\n\n- Avant.\n';
  assert.equal(notesDeVersion(changelog, '1.2.0'), '- Un bouton.');
  assert.equal(notesDeVersion(changelog, '9.9.9'), '');
});

test('names an unknown host', () => {
  assert.throws(() => choisirHebergeur('inconnu', ENV), /Hébergeur inconnu/);
});
