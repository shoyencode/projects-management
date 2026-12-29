// An approval that the owner gave with a click in the chat, sent to GitHub in their name, at once.
// GitHub and the gate then read a normal "Approve": their checks and rules stay the same.
// Every agent can start this, and nothing here can prove that the owner really clicked. GitHub writes to the owner
// without going through an agent, but the merge can come before they read it.

import { TOPIC } from '../factory/create-repo.mjs';
import { hasObjected, readReviews } from '../gate/pr.mjs';

const DAY = 24 * 3_600_000;
const CLICK = /^([\w.-]+\/[\w.-]+)#([1-9]\d*) ([0-9a-f]{40}) (cmsg_\w+)$/;

export function readClick(title) {
  const [, repository, number, sha, card] = title.match(CLICK) ?? [];
  if (!repository) throw new Error('A click needs a repository, a pull request, its full commit and the card.');
  return { repository, number: Number(number), sha, card };
}

/** The tool or a project. GitHub also answers to other capitals and to old names: only the exact name counts. */
function isOurs({ github, repository: tool, owner }, repository) {
  if (repository === tool) return true;
  const details = github.find(`repos/${repository}`);
  return details?.full_name === repository && details.owner?.login === owner && Boolean(details.topics?.includes(TOPIC));
}

/** Refuses anything but the exact commit that the card showed. */
function check(tools, { repository, number, sha }) {
  const { github, owner, agentsAccount } = tools;
  if (!isOurs(tools, repository)) throw new Error(`${repository} is not a project of the factory.`);
  const pr = github.api('GET', `repos/${repository}/pulls/${number}`);
  if (pr.state !== 'open' || pr.draft || pr.base.ref !== 'main') throw new Error('The pull request is closed, a draft, or not aimed at main.');
  if (pr.head.sha !== sha) throw new Error('The pull request has a new commit: it needs a new click.');
  const reviews = readReviews(github, repository, number).filter((review) => review.user?.login === owner && review.commit_id === sha);
  if (hasObjected({ github, repository, number, reviews, owner, agentsAccount })) throw new Error('The owner refused this commit in GitHub: it needs a new one.');
}

/** Clicks of the last day, this one included. Deleting runs cannot lower it: their numbers are never used again. */
function countToday({ local, repository, now }, run) {
  const since = `${new Date(now - DAY).toISOString().slice(0, 19)}Z`;
  const { workflow_runs: older } = local.api('GET', `repos/${repository}/actions/workflows/approve.yml/runs?created=%3C${since}&per_page=1`);
  return run.number - (older[0]?.run_number ?? 0);
}

function approve({ github }, { repository, number, sha, card }, url) {
  const here = `repos/${repository}/pulls/${number}`;
  const body = `Approved by the owner with a click in the chat, as reported by an agent.\n\nCard: ${card}\nRun: ${url}`;
  const review = github.api('POST', `${here}/reviews`, { commit_id: sha, event: 'APPROVE', body });
  if (github.api('GET', here).head.sha === sha) return;
  github.api('PUT', `${here}/reviews/${review.id}/dismissals`, { event: 'DISMISS', message: 'A new commit arrived during the approval.' });
  throw new Error('A new commit arrived during the approval, which was taken back.');
}

/** A click just arrived. @param {object} tools github: signed in as the owner, local: as this repository's robot. */
export function receive(tools, title, run) {
  const { local, repository: tool, owner, perDay } = tools;
  const click = readClick(title);
  const count = countToday(tools, run);
  if (count > perDay) throw new Error(`${count} clicks in 24 hours, over the maximum of ${perDay}. Wait, or approve in GitHub.`);
  // An approval that GitHub already shows is no reason to stop: after a merge of main into the branch, the gate refuses it.
  check(tools, click);
  const link = `https://github.com/${click.repository}`;
  // GitHub sends this to the owner by email. Written first: without it, nothing is approved.
  const notice = local.api('POST', `repos/${tool}/issues`, {
    title: `Approval by click: ${click.repository}#${click.number}`,
    body: [
      `@${owner}, an agent reports that you clicked to approve ${link}/pull/${click.number}, at this commit: ${link}/commit/${click.sha}`,
      '**It merges as soon as its checks are green.**',
      `**If you did not click**, an agent went wrong: follow "If you did not click" in https://github.com/${tool}#approving-with-a-click`,
      `Card: ${click.card}\nRun: ${run.url}`,
    ].join('\n\n'),
  });
  approve(tools, click, run.url);
  // A notice left open is a click that did not go through.
  local.api('PATCH', `repos/${tool}/issues/${notice.number}`, { state: 'closed' });
  return `Approved. Notice: #${notice.number}`;
}
