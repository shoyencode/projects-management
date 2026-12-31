// Applies the state of a project (label on its sheet) to its repository.

import { TOPIC } from './create-repo.mjs';

export const STATES = ['ready', 'active', 'paused', 'closed'];

function open(github, repo) {
  const details = github.find(`repos/${repo}`);
  if (!details?.topics?.includes(TOPIC)) throw new Error(`The factory did not create the repository ${repo}: leaving it alone.`);
  // An archived repository is read-only: it must reopen before anything else can change.
  if (details.archived) github.api('PATCH', `repos/${repo}`, { archived: false });
  return details.archived;
}

/** Only on the owner's own request: `handle` checks who asked. No copy is made: a release would publish it with the repository. */
export async function deleteApp(tools, { owner, repo, sheetUrl }) {
  const name = repo.split('/')[1];
  // The name comes from a comment, which others can edit. Only the owner can change what the repository says of its sheet.
  const details = tools.github.find(`repos/${repo}`);
  if (details?.full_name !== `${owner}/${name}` || details.homepage !== sheetUrl) {
    throw new Error(`The repository ${repo} does not belong to this sheet: nothing was deleted.`);
  }
  const archived = open(tools.github, repo);
  const deleted = await tools.host.remove(name);
  if (archived) tools.github.api('PATCH', `repos/${repo}`, { archived: true });
  if (deleted.length === 0) return 'Nothing to delete: the application was not online. The repository stays.';
  return `Deleted, without a copy: ${deleted.join(', ')}. The repository stays. ${tools.host.undoRemoval}`;
}

export async function changeState(tools, { repo, state }) {
  const { github } = tools;
  open(github, repo);
  github.variable(repo, 'STATE', state);

  if (state === 'closed') {
    github.api('PATCH', `repos/${repo}`, { archived: true });
    return 'Repository archived, read-only. The application and its database stay online.';
  }
  if (state === 'paused') return 'Project paused. A change already being checked can still merge, for about 10 minutes. The application stays online.';
  if (state !== 'active') return `State "${state}" saved.`;

  // The gate left the open pull requests alone during the pause: have it look at them again.
  const pulls = github.api('GET', `repos/${repo}/pulls?state=open&per_page=100`);
  for (const { number } of pulls) {
    github.api('POST', `repos/${repo}/actions/workflows/gate.yml/dispatches`, { ref: 'main', inputs: { pr: String(number) } });
  }
  return `Project active. Pull requests checked again: ${pulls.length}.`;
}
