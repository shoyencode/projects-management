import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fauxGitHub } from '../essais/faux-github.mjs';
import { REGLES } from './creer-repo.mjs';
import { lireDemande, lireGrandesLignes, lireRepo, traiter } from './usine.mjs';

const ICI = 'repos/owner/usine';
const REPO = 'repos/owner/plantes';
const FICHE = { number: 4, labels: [{ name: 'projet' }], body: '## Grandes lignes validées\n\nUne page.\n\n## Suivi\n\n- Réserve 1' };
const LIEN = { user: { login: 'github-actions[bot]' }, body: 'Repo du projet\n\n<!-- usine: {"repo":"owner/plantes"} -->' };
const contexte = {
  depot: 'owner/usine',
  date: '2026-12-28-10-30',
  creation: {
    proprietaire: 'owner',
    compteAgents: 'agents',
    variables: { ETAT: 'actif' },
    secrets: { porte: { CLAUDE_CODE_OAUTH_TOKEN: 'secret-claude' }, preprod: { HOTE: 'secret-hote' } },
  },
};

function outils({ github = {}, commentaires = [], sauvegardes = [] } = {}) {
  const hebergement = [];
  return {
    hebergement,
    agents: fauxGitHub(),
    local: fauxGitHub({ [`GET ${ICI}/issues/4`]: FICHE, [`GET ${ICI}/issues/4/comments.*`]: commentaires }),
    github: fauxGitHub({
      [`GET ${REPO}/labels.*`]: [{ name: 'bug' }],
      [`GET ${REPO}/rulesets`]: [],
      [`GET ${REPO}/keys`]: [{ id: 3, title: 'porte' }, { id: 4, title: 'autre' }],
      [`GET ${REPO}/environments/.*/deployment-branch-policies`]: { branch_policies: [] },
      [`GET ${REPO}/git/ref/heads/main`]: { object: { sha: 'vide' } },
      [`POST ${REPO}/git/(trees|commits)`]: { sha: 'nouveau' },
      [`PUT ${REPO}/collaborators/agents`]: { id: 77 },
      ...github,
    }),
    hebergeur: {
      verifierNom: async (nom) => hebergement.push(`verifier ${nom}`),
      adresse: async (nom, cible) => `https://${nom}-${cible}.example`,
      sauvegarder: async () => sauvegardes,
      supprimer: async (nom) => {
        hebergement.push(`supprimer ${nom}`);
        return [nom];
      },
    },
  };
}
const demande = { label: { name: 'nouveau-repo' }, issue: { number: 9, labels: [], body: '- **Fiche** : #4\n- **Nom** : `plantes`\n- **Description** : Suivi d’arrosage' } };
const etat = (name, sender = 'agents') => ({ label: { name }, sender: { login: sender }, issue: { ...FICHE, labels: [{ name: 'projet' }, { name }] } });
const messages = ({ local }, number) => local.appels.filter(({ path }) => path === `${ICI}/issues/${number}/comments`).map(({ body }) => body?.body).filter(Boolean);

test('reads a request, whatever the Markdown around it', () => {
  const attendu = { fiche: 4, nom: 'plantes', description: 'Suivi d’arrosage' };
  assert.deepEqual(lireDemande(demande.issue.body), attendu);
  assert.deepEqual(lireDemande('Fiche : https://github.com/owner/usine/issues/4\nNom: plantes\nDescription: Suivi d’arrosage'), attendu);
  assert.equal(lireDemande('Fiche : #4\nNom : plantes\nDescription : <script>{x}</script> "ok"').description, 'script x /script ok');
  for (const body of ['Nom : plantes', 'Fiche : #4\nNom : ../autre\nDescription : a', 'Fiche : #4\nNom : Plantes\nDescription : a', 'Fiche : #4\nNom : plantes']) {
    assert.throws(() => lireDemande(body), /Il manque/);
  }
});

test('keeps the validated outline only', () => {
  assert.equal(lireGrandesLignes(FICHE.body), 'Une page.');
  assert.equal(lireGrandesLignes('Texte libre'), 'Texte libre');
});

test('creates a repository, files first and rules last', async () => {
  const essai = outils();
  await traiter(demande, essai, contexte);
  const actions = essai.github.actions();
  const rang = (action) => {
    const index = actions.indexOf(action);
    assert.notEqual(index, -1, `missing: ${action}`);
    return index;
  };
  assert.deepEqual(essai.hebergement, ['verifier plantes']);
  assert.ok(rang('POST user/repos') < rang(`PUT ${REPO}/topics`));
  assert.ok(rang(`PATCH ${REPO}/git/refs/heads/main`) < rang(`POST ${REPO}/rulesets`));
  assert.ok(rang(`POST ${REPO}/rulesets`) < rang(`PUT ${REPO}/collaborators/agents`), 'agents only join a protected repository');
  assert.ok(rang('SECRET owner/plantes/porte/CLAUDE_CODE_OAUTH_TOKEN') > rang(`POST ${REPO}/environments/porte/deployment-branch-policies`));
  assert.equal(essai.github.appels.find(({ path }) => path === 'user/repos').body.private, true);
  assert.deepEqual(essai.agents.actions(), ['PATCH user/repository_invitations/77']);
  assert.match(messages(essai, 9)[0], /Repo prêt : `owner\/plantes`/);
  assert.equal(lireRepo([{ user: { login: 'github-actions[bot]' }, body: messages(essai, 4)[0] }]), 'owner/plantes');
});

test('never shows a secret in an answer', async () => {
  const essai = outils();
  await traiter(demande, essai, contexte);
  assert.doesNotMatch(JSON.stringify(essai.local.appels), /secret-/);
});

test('can run again on its own repository, without rewriting the files', async () => {
  const essai = outils({
    github: { [`GET ${REPO}`]: { homepage: 'https://github.com/owner/usine/issues/4' }, [`GET ${REPO}/contents/.*`]: {}, [`GET ${REPO}/rulesets`]: [{ id: 5, name: 'Seule la porte écrit dans main' }] },
  });
  await traiter(demande, essai, contexte);
  const actions = essai.github.actions();
  assert.ok(!actions.includes('POST user/repos'));
  assert.ok(!actions.includes(`PATCH ${REPO}/git/refs/heads/main`));
  assert.ok(actions.includes(`PUT ${REPO}/rulesets/5`));
  assert.deepEqual(actions.filter((action) => action.startsWith('DELETE')), [`DELETE ${REPO}/keys/3`], 'replaces its own key only');
});

test('refuses the name of another project', async () => {
  const essai = outils({ github: { [`GET ${REPO}`]: { topics: ['equipe-agents'], homepage: 'https://github.com/owner/usine/issues/2' } } });
  await assert.rejects(traiter(demande, essai, contexte), /existe déjà/);
  assert.deepEqual(essai.github.actions(), []);
});

test('leaves the other repositories of the owner alone', async () => {
  const essai = outils({ github: { [`GET ${REPO}`]: { topics: [] } }, commentaires: [LIEN] });
  await assert.rejects(traiter(demande, essai, contexte), /existe déjà/);
  await assert.rejects(traiter(etat('clôturé'), essai, contexte), /je n'y touche pas/);
  assert.deepEqual(essai.github.actions(), []);
});

test('refuses a request that points to something else than a project sheet', async () => {
  const essai = outils();
  essai.local = fauxGitHub({ [`GET ${ICI}/issues/4`]: { ...FICHE, labels: [] } });
  await assert.rejects(traiter(demande, essai, contexte), /pas une fiche/);
  assert.deepEqual(essai.github.actions(), []);
});

test('pauses, then resumes the open pull requests', async () => {
  const routes = { [`GET ${REPO}`]: { topics: ['equipe-agents'] }, [`GET ${REPO}/pulls.*`]: [{ number: 12 }, { number: 13 }] };
  const pause = outils({ github: routes, commentaires: [LIEN] });
  await traiter(etat('pause'), pause, contexte);
  assert.deepEqual(pause.github.appels.filter(({ method }) => method !== 'GET').map(({ path, body }) => [path, body]), [['owner/plantes/ETAT', 'pause']]);

  const reprise = outils({ github: routes, commentaires: [LIEN] });
  await traiter(etat('actif'), reprise, contexte);
  assert.deepEqual(reprise.github.appels.filter(({ path }) => path.includes('porte.yml')).map(({ body }) => body.inputs.pr), ['12', '13']);
});

test('closes a project: backup first, then read-only', async () => {
  const essai = outils({ github: { [`GET ${REPO}`]: { topics: ['equipe-agents'] } }, commentaires: [LIEN], sauvegardes: ['a.sql'] });
  await traiter(etat('clôturé'), essai, contexte);
  assert.deepEqual(essai.github.actions(), ['VARIABLE owner/plantes/ETAT', 'PUBLIER owner/plantes/sauvegarde-2026-12-28-10-30', `PATCH ${REPO}`]);
  assert.deepEqual(essai.github.appels.at(-1).body, { archived: true });
});

test('does nothing for a project without a repository', async () => {
  const essai = outils();
  await traiter(etat('actif'), essai, contexte);
  assert.deepEqual([essai.github.appels, messages(essai, 4)], [[], []]);
});

test('ignores a repository link written by someone else', () => {
  assert.equal(lireRepo([{ user: { login: 'agents' }, body: LIEN.body.replace('plantes', 'autre') }, LIEN]), 'owner/plantes');
});

test('only deletes an application for the owner, after a backup', async () => {
  const github = { [`GET ${REPO}`]: { topics: ['equipe-agents'], archived: true } };
  const refuse = outils({ github, commentaires: [LIEN], sauvegardes: ['a.sql'] });
  await assert.rejects(traiter(etat('supprimer-application', 'agents'), refuse, contexte), /Seul le propriétaire/);
  assert.deepEqual([refuse.hebergement, refuse.github.actions()], [[], []]);

  const essai = outils({ github, commentaires: [LIEN], sauvegardes: ['a.sql'] });
  await traiter(etat('supprimer-application', 'owner'), essai, contexte);
  assert.deepEqual(essai.hebergement, ['supprimer plantes']);
  assert.deepEqual(essai.github.actions(), [`PATCH ${REPO}`, 'PUBLIER owner/plantes/sauvegarde-2026-12-28-10-30', `PATCH ${REPO}`]);
  assert.deepEqual(essai.github.appels.at(-1).body, { archived: true });
});

test('gives the gate its own key, and nobody else can change main', async () => {
  const essai = outils();
  await traiter(demande, essai, contexte);
  const { body: cle } = essai.github.appels.find(({ method, path }) => method === 'POST' && path === `${REPO}/keys`);
  const { body: secret } = essai.github.appels.find(({ path }) => path === 'owner/plantes/porte/CLE_PORTE');
  assert.match(cle.key, /^ssh-ed25519 AAAAC3NzaC1lZDI1NTE5/);
  assert.equal(cle.read_only, false);
  assert.match(secret, /BEGIN OPENSSH PRIVATE KEY/);
  assert.doesNotMatch(JSON.stringify(essai.local.appels), /PRIVATE KEY/);

  const [porte, historique] = REGLES;
  assert.deepEqual([porte.rules, porte.bypass_actors.map(({ actor_type }) => actor_type)], [[{ type: 'update' }], ['DeployKey']]);
  assert.equal(historique.bypass_actors, undefined);
});
