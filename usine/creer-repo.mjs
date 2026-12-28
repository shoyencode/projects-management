// Creates and sets up the repository of a project. Every step can run twice: after a failure, just start again.

import { lireModele } from './modele.mjs';

/** Only repositories with this topic belong to the factory. Agents cannot set it: it takes the owner's rights. */
export const MARQUE = 'equipe-agents';

const ACTIONS = 15368; // GitHub's own identifier for GitHub Actions, the only accepted source of the checks.

export const ETIQUETTES = [
  ['proposition', 'c5def5', 'Idée à valider'],
  ['prêt', '8b949e', 'Mission prête à commencer'],
  ['en-cours', '2da44e', 'Un agent y travaille'],
  ['bloqué', 'cf222e', 'Il manque une décision ou un accès'],
];

export const REGLES = [
  {
    name: 'Protéger main',
    target: 'branch',
    enforcement: 'active',
    conditions: { ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] } },
    rules: [
      { type: 'deletion' },
      { type: 'non_fast_forward' },
      {
        type: 'pull_request',
        parameters: {
          allowed_merge_methods: ['squash'],
          required_approving_review_count: 0,
          require_code_owner_review: true,
          dismiss_stale_reviews_on_push: true,
          require_last_push_approval: false,
          required_review_thread_resolution: false,
        },
      },
      {
        type: 'required_status_checks',
        parameters: {
          strict_required_status_checks_policy: false,
          required_status_checks: ['ci / ci', 'porte'].map((context) => ({ context, integration_id: ACTIONS })),
        },
      },
    ],
  },
  {
    name: 'Protéger les versions',
    target: 'tag',
    enforcement: 'active',
    conditions: { ref_name: { include: ['refs/tags/v*'], exclude: [] } },
    rules: [{ type: 'deletion' }, { type: 'update' }],
  },
];

/**
 * @param {object} outils   github: signed in as the owner, agents: as the agents' account, hebergeur: the host.
 * @param {object} demande  proprietaire, compteAgents, nom, description, lienFiche, grandesLignes, secrets, variables.
 */
export async function creerRepo({ github, agents, hebergeur }, demande) {
  const { proprietaire, compteAgents, nom } = demande;
  const repo = `${proprietaire}/${nom}`;

  const existant = github.chercher(`repos/${repo}`);
  // The sheet is recorded in the very call that creates the repository. Only the owner can change it.
  if (existant && existant.homepage !== demande.lienFiche) throw new Error(`Le repo ${repo} existe déjà. Choisis un autre nom.`);
  if (!existant) {
    await hebergeur.verifierNom(nom);
    github.api('POST', 'user/repos', {
      name: nom,
      description: demande.description,
      homepage: demande.lienFiche,
      private: true,
      auto_init: true,
    });
  }
  github.api('PUT', `repos/${repo}/topics`, { names: [MARQUE] });

  // The files go first: once the rules are on, nobody can write to main directly.
  if (!github.chercher(`repos/${repo}/contents/.github/workflows/porte.yml`)) await deposerModele(github, repo, demande);

  github.api('PATCH', `repos/${repo}`, {
    allow_squash_merge: true,
    allow_merge_commit: false,
    allow_rebase_merge: false,
    squash_merge_commit_title: 'PR_TITLE',
    squash_merge_commit_message: 'PR_BODY',
    delete_branch_on_merge: true,
    has_wiki: false,
    has_projects: false,
  });
  github.api('PUT', `repos/${repo}/actions/permissions/workflow`, {
    default_workflow_permissions: 'read',
    can_approve_pull_request_reviews: false,
  });
  github.api('PUT', `repos/${repo}/vulnerability-alerts`);

  const etiquettes = github.api('GET', `repos/${repo}/labels?per_page=100`).map((label) => label.name);
  for (const [name, color, description] of ETIQUETTES) {
    if (!etiquettes.includes(name)) github.api('POST', `repos/${repo}/labels`, { name, color, description });
  }

  for (const [environment, secrets] of Object.entries(demande.secrets)) {
    creerEnvironnement(github, repo, environment);
    for (const [name, value] of Object.entries(secrets)) github.secret(repo, environment, name, value);
  }
  for (const [name, value] of Object.entries(demande.variables)) github.variable(repo, name, value);

  const regles = github.api('GET', `repos/${repo}/rulesets`);
  for (const regle of REGLES) {
    const id = regles.find(({ name }) => name === regle.name)?.id;
    github.api(id ? 'PUT' : 'POST', `repos/${repo}/rulesets${id ? `/${id}` : ''}`, regle);
  }

  // GitHub answers with an invitation, or with nothing when the account already has access.
  const invitation = github.api('PUT', `repos/${repo}/collaborators/${compteAgents}`);
  if (invitation?.id) agents.api('PATCH', `user/repository_invitations/${invitation.id}`);

  github.api('POST', `repos/${repo}/actions/workflows/deploiement.yml/dispatches`, { ref: 'main', inputs: { cible: 'preprod' } });
  return { repo, preprod: await hebergeur.adresse(nom, 'preprod') };
}

async function deposerModele(github, repo, valeurs) {
  const files = await lireModele(valeurs);
  const parent = github.api('GET', `repos/${repo}/git/ref/heads/main`).object.sha;
  const tree = github.api('POST', `repos/${repo}/git/trees`, {
    tree: files.map(({ path, content, executable }) => ({
      path,
      content,
      mode: executable ? '100755' : '100644',
      type: 'blob',
    })),
  });
  const commit = github.api('POST', `repos/${repo}/git/commits`, {
    message: 'chore: start from the shared template',
    tree: tree.sha,
    parents: [parent],
  });
  github.api('PATCH', `repos/${repo}/git/refs/heads/main`, { sha: commit.sha });
}

/** Its secrets can only be read by workflows of the main branch, which agents cannot change alone. */
function creerEnvironnement(github, repo, nom) {
  github.api('PUT', `repos/${repo}/environments/${nom}`, {
    deployment_branch_policy: { protected_branches: false, custom_branch_policies: true },
  });
  const chemin = `repos/${repo}/environments/${nom}/deployment-branch-policies`;
  const { branch_policies: branches } = github.api('GET', chemin);
  if (!branches.some(({ name }) => name === 'main')) github.api('POST', chemin, { name: 'main', type: 'branch' });
}
