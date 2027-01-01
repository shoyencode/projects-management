// Creates and sets up the repository of a project. Every step can run twice: after a failure, just start again.

import { startWorkflow } from './github.mjs';
import { createKey } from './key.mjs';
import { readTemplate } from './template.mjs';

/** Only repositories with this topic belong to the factory. Agents cannot set it: it takes the owner's rights. */
export const TOPIC = 'agent-team';

export const LABELS = [
  ['proposal', 'c5def5', 'Idea waiting for the owner'],
  ['ready', '8b949e', 'Mission ready to start'],
  ['in-progress', '2da44e', 'An agent is working on it'],
  ['blocked', 'cf222e', 'A decision or an access is missing'],
];

/** Kept apart: the key of the gate gets around the first rule, and nothing gets around the others. */
export const RULESETS = [
  {
    name: 'Only the gate writes to main',
    target: 'branch',
    enforcement: 'active',
    conditions: { ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] } },
    bypass_actors: [{ actor_type: 'DeployKey', actor_id: null, bypass_mode: 'always' }],
    rules: [{ type: 'update' }],
  },
  {
    name: 'Protect the history of main',
    target: 'branch',
    enforcement: 'active',
    conditions: { ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] } },
    rules: [{ type: 'deletion' }, { type: 'non_fast_forward' }],
  },
  {
    name: 'Protect the versions',
    target: 'tag',
    enforcement: 'active',
    conditions: { ref_name: { include: ['refs/tags/v*'], exclude: [] } },
    rules: [{ type: 'deletion' }, { type: 'update' }],
  },
];

/** In a public repository, GitHub refuses `pull_request_target` unless a policy allows it. Any event missing here is refused. */
export const GATE_POLICY = {
  name: 'Gate',
  enforcement: 'active',
  conditions: { workflow_path: { include: ['.github/workflows/gate.yml'], exclude: [] } },
  rules: [{ type: 'restrict_action_events', parameters: { allowed_events: ['pull_request_target', 'workflow_run', 'workflow_dispatch'] } }],
};

const SPEAKS_OF_PRIVATE = /privat\w*[^.\n]{0,15}\brepo(s|sitor\w+)?\b|\brepo(s|sitor\w+)?\b[^.\n]{0,40}privat|visibility[\s*`]*:[\s*`]*private/i;

const KEY = 'gate';

/**
 * @param {object} tools    github: signed in as the owner, agents: as the agents' account, host: where applications run.
 * @param {object} request  owner, agentsAccount, name, description, sheetUrl, outline, secrets, variables, byOwner (who asks),
 *   hosting ("none" without an application: the environments stay, or anyone could create them again without their limit),
 *   visibility ("private", otherwise public; it only counts when the repository is created).
 */
export async function createRepo({ github, agents, host }, request) {
  const { owner, agentsAccount, name } = request;
  const repo = `${owner}/${name}`;

  const existing = github.find(`repos/${repo}`);
  // The sheet is recorded in the very call that creates the repository. Only the owner can change it.
  if (existing && existing.homepage !== request.sheetUrl) throw new Error(`The repository ${repo} already exists. Choose another name.`);
  // A repository that exists keeps its visibility: only the owner changes it, because what was public once can have been copied.
  const isPublic = existing ? !existing.private : request.visibility !== 'private';
  if (isPublic && request.visibility === 'private') throw new Error(`The repository ${repo} is already public. Only the owner can make it private, in its settings.`);
  if (!existing) {
    if (!request.visibility && SPEAKS_OF_PRIVATE.test(`${request.outline}\n${request.description}`)) {
      throw new Error('The outline or the description speaks of a private repository. Add the line "Visibility: private" or "Visibility: public".');
    }
    await host.checkName(name);
    github.api('POST', 'user/repos', {
      name,
      description: request.description,
      homepage: request.sheetUrl,
      private: !isPublic,
    });
  }
  const closedUntil = isPublic ? keepStrangersOut(github, repo) : undefined;
  github.api('PUT', `repos/${repo}/topics`, { names: [TOPIC] });

  // The files go first: once the rules are on, nobody can write to main directly.
  if (!github.find(`repos/${repo}/contents/.github/workflows/gate.yml`)) await writeTemplate(github, repo, request);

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

  const labels = github.api('GET', `repos/${repo}/labels?per_page=100`).map((label) => label.name);
  for (const [label, color, description] of LABELS) {
    if (!labels.includes(label)) github.api('POST', `repos/${repo}/labels`, { name: label, color, description });
  }

  // The gate reads this variable. It comes before the keys go: only a check that began earlier can still start a deployment, which then fails.
  const hosted = request.hosting !== 'none';
  if (!hosted) github.variable(repo, 'HOSTING', 'none');
  else if (github.find(`repos/${repo}/actions/variables/HOSTING`)) {
    // A version approved without hosting could then go online: that is a first release, so the owner's own choice.
    if (!request.byOwner) throw new Error('This project has no hosting. Only the owner can give it one: put the line "Hosting: none" back, or let the owner add the label.');
    github.api('DELETE', `repos/${repo}/actions/variables/HOSTING`);
  }

  for (const [environment, secrets] of Object.entries(request.secrets)) {
    createEnvironment(github, repo, environment);
    if (!hosted && environment !== 'gate') {
      removeSecrets(github, `repos/${repo}/environments/${environment}/secrets`, Object.keys(secrets));
      continue;
    }
    for (const [secret, value] of Object.entries(secrets)) github.secret(repo, environment, secret, value);
  }
  for (const [variable, value] of Object.entries(request.variables)) github.variable(repo, variable, value);

  // A new key each time: the secret half of an older one cannot be read back.
  const { publicKey, privateKey } = createKey();
  for (const { id, title } of github.api('GET', `repos/${repo}/keys`)) {
    if (title === KEY) github.api('DELETE', `repos/${repo}/keys/${id}`);
  }
  github.api('POST', `repos/${repo}/keys`, { title: KEY, key: publicKey, read_only: false });
  github.secret(repo, 'gate', 'GATE_KEY', privateKey);

  const current = github.api('GET', `repos/${repo}/rulesets`);
  for (const ruleset of RULESETS) {
    const id = current.find((found) => found.name === ruleset.name)?.id;
    github.api(id ? 'PUT' : 'POST', `repos/${repo}/rulesets${id ? `/${id}` : ''}`, ruleset);
  }

  // Only a public repository can have this policy, and only there is it needed.
  if (isPublic && !github.api('GET', `repos/${repo}/actions/policies`).policies.some(({ name }) => name === GATE_POLICY.name)) {
    github.api('POST', `repos/${repo}/actions/policies`, GATE_POLICY);
  }

  // GitHub answers with an invitation, or with nothing when the account already has access.
  const invitation = github.api('PUT', `repos/${repo}/collaborators/${agentsAccount}`);
  if (invitation?.id) agents.api('PATCH', `user/repository_invitations/${invitation.id}`);

  if (!hosted) return { repo, closedUntil };
  await startWorkflow(github, repo, 'deploy.yml', { target: 'staging' });
  return { repo, closedUntil, staging: await host.address(name, 'staging') };
}

/** Before anything is written there: agents read what strangers write. Returns the end of the limit, which comes without a warning. */
function keepStrangersOut(github, repo) {
  github.api('PATCH', `repos/${repo}`, {
    pull_request_creation_policy: 'collaborators_only',
    security_and_analysis: { secret_scanning: { status: 'enabled' }, secret_scanning_push_protection: { status: 'enabled' } },
  });
  try {
    github.api('PUT', `repos/${repo}/interaction-limits`, { limit: 'collaborators_only', expiry: 'six_months' });
  } catch (error) {
    // The whole account already has a limit, which GitHub puts first. It can be a weaker one.
    if (!error.message.includes('HTTP 409')) throw error;
  }
  const { limit, expires_at: end } = github.api('GET', `repos/${repo}/interaction-limits`) ?? {};
  if (limit !== 'collaborators_only' || !end) throw new Error(`Strangers can write in ${repo}: its interaction limit is "${limit ?? 'none'}", not "collaborators_only".`);
  return end;
}

async function writeTemplate(github, repo, values) {
  const files = await readTemplate(values);
  // Signed with the account, not with the full name of its owner, which GitHub would write for good in the first commits.
  const { id, login } = github.api('GET', 'user');
  const person = { name: login, email: `${id}+${login}@users.noreply.github.com` };
  const signature = { author: person, committer: person };
  // GitHub accepts no tree in an empty repository, only a file.
  if (!github.find(`repos/${repo}/contents/README.md`)) {
    github.api('PUT', `repos/${repo}/contents/README.md`, {
      message: 'chore: first commit',
      content: Buffer.from(`# ${values.name}\n`).toString('base64'),
      ...signature,
    });
  }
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
    ...signature,
  });
  github.api('PATCH', `repos/${repo}/git/refs/heads/main`, { sha: commit.sha });
}

/** Only the keys that the factory gives: another one was put there by the owner. */
function removeSecrets(github, path, names) {
  const present = github.api('GET', `${path}?per_page=100`).secrets.map(({ name }) => name);
  for (const name of names) if (present.includes(name)) github.api('DELETE', `${path}/${name}`);
}

/** Its secrets can only be read by workflows of the main branch, which agents cannot change alone. */
function createEnvironment(github, repo, environment) {
  github.api('PUT', `repos/${repo}/environments/${environment}`, {
    deployment_branch_policy: { protected_branches: false, custom_branch_policies: true },
  });
  const path = `repos/${repo}/environments/${environment}/deployment-branch-policies`;
  const { branch_policies: branches } = github.api('GET', path);
  if (!branches.some(({ name }) => name === 'main')) github.api('POST', path, { name: 'main', type: 'branch' });
}
