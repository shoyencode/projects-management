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

async function backUp({ github, host }, repo, date, notes) {
  const files = await host.backUp(repo.split('/')[1]);
  if (files.length === 0) return 'No database to back up.';
  github.release(repo, { tag: `backup-${date}`, title: `Backup of ${date}`, notes, files });
  return `Databases backed up in the releases of the repository: ${files.length}.`;
}

/** Only on the owner's own request: the workflow checks who asked. */
export async function deleteApp(tools, { repo, date }) {
  const archived = open(tools.github, repo);
  const backup = await backUp(tools, repo, date, 'Databases before the deletion.');
  const deleted = await tools.host.remove(repo.split('/')[1]);
  if (archived) tools.github.api('PATCH', `repos/${repo}`, { archived: true });
  return `${backup} Deleted: ${deleted.join(', ') || 'nothing, the application was not online'}. The repository stays.`;
}

export async function changeState(tools, { repo, state, date }) {
  const { github } = tools;
  open(github, repo);
  github.variable(repo, 'STATE', state);

  if (state === 'closed') {
    const backup = await backUp(tools, repo, date, 'Databases when the project was closed.');
    github.api('PATCH', `repos/${repo}`, { archived: true });
    return `Repository archived, read-only. ${backup} The application stays online.`;
  }
  if (state === 'paused') return 'Project paused: nothing merges any more. The application stays online.';
  if (state !== 'active') return `State "${state}" saved.`;

  // The gate left the open pull requests alone during the pause: have it look at them again.
  const pulls = github.api('GET', `repos/${repo}/pulls?state=open&per_page=100`);
  for (const { number } of pulls) {
    github.api('POST', `repos/${repo}/actions/workflows/gate.yml/dispatches`, { ref: 'main', inputs: { pr: String(number) } });
  }
  return `Project active. Pull requests checked again: ${pulls.length}.`;
}
