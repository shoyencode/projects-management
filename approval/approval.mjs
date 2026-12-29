// An approval that the owner gave with a click in the chat, sent to GitHub in their name.
// GitHub and the gate then read a normal "Approve": their checks and rules stay the same.
// Every agent can start this, and nothing here can prove that the owner really clicked. So what could open
// the keys of every project waits a day, and GitHub writes to the owner without going through an agent.

import { TOPIC } from '../factory/create-repo.mjs';
import { hasObjected, readReviews } from '../gate/pr.mjs';

const HOUR = 3_600_000;
export const DELAY = 24 * HOUR;
/** After that, a click that could not be applied is forgotten. */
const EXPIRY = 72 * HOUR;
const ROBOT = 'github-actions[bot]';
const CLICK = /^([\w.-]+\/[\w.-]+)#([1-9]\d*) ([0-9a-f]{40}) (cmsg_\w+)$/;

/** In a project, what decides about approvals or runs next to the keys. Everything in the tool does. */
const isKey = (path) => /^(\.github(\/|$)|conditions\.json$)/i.test(path);
const marker = (run) => `<!-- click: ${run} -->`;

export function readClick(title) {
  const [, repository, number, sha, card] = title.match(CLICK) ?? [];
  if (!repository) throw new Error('A click needs a repository, a pull request, its full commit and the card.');
  return { repository, number: Number(number), sha, card };
}

function readAll(github, path) {
  const found = [];
  for (let page = 1; page === 1 || found.length === (page - 1) * 100; page += 1) {
    found.push(...github.api('GET', `${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`));
  }
  return found;
}

/** Refuses anything but the exact commit that the card showed. */
function check({ github, repository: tool, owner, agentsAccount }, { repository, number, sha }) {
  const here = `repos/${repository}`;
  if (repository !== tool) {
    const details = github.find(here);
    if (details?.owner?.login !== owner || !details.topics?.includes(TOPIC)) throw new Error(`${repository} is not a project of the factory.`);
  }
  const pr = github.api('GET', `${here}/pulls/${number}`);
  if (pr.state !== 'open' || pr.draft || pr.base.ref !== 'main') throw new Error('The pull request is closed, a draft, or not aimed at main.');
  if (pr.head.sha !== sha) throw new Error('The pull request has a new commit: it needs a new click.');
  const reviews = readReviews(github, repository, number).filter((review) => review.user?.login === owner && review.commit_id === sha);
  if (hasObjected({ github, repository, number, reviews, owner, agentsAccount })) throw new Error('The owner refused or stopped this commit: it needs a new one.');
  return { approved: reviews.some(({ state }) => state === 'APPROVED') };
}

function mustWait({ github, repository: tool }, { repository, number }) {
  if (repository === tool) return true;
  const files = readAll(github, `repos/${repository}/pulls/${number}/files`);
  // GitHub lists 3,000 files at most: the others stay unknown.
  return files.length >= 3000 || files.some(({ filename, previous_filename: previous }) => isKey(filename) || isKey(previous ?? ''));
}

function approve({ github }, { repository, number, sha, card }, url) {
  const here = `repos/${repository}/pulls/${number}`;
  const body = `Approved by the owner with a click in the chat, as reported by an agent.\n\nCard: ${card}\nRun: ${url}`;
  const review = github.api('POST', `${here}/reviews`, { commit_id: sha, event: 'APPROVE', body });
  if (github.api('GET', here).head.sha === sha) return;
  github.api('PUT', `${here}/reviews/${review.id}/dismissals`, { event: 'DISMISS', message: 'A new commit arrived during the approval.' });
  throw new Error('A new commit arrived during the approval, which was taken back.');
}

/** Clicks of the last day, this one included. Deleting runs cannot lower it: their numbers are never used again. */
function countToday({ local, repository, now }, run) {
    const { workflow_runs: older } = local.api('GET', `repos/${repository}/actions/workflows/approve.yml/runs?created=%3C${date(now - DELAY)}&per_page=1`);
  return run.number - (older[0]?.run_number ?? 0);
}

/** A click just arrived. @param {object} tools github: signed in as the owner, local: as this repository's robot. */
export function receive(tools, title, run) {
  const { local, repository: tool, owner, perDay } = tools;
  const click = readClick(title);
  const count = countToday(tools, run);
  if (count > perDay) throw new Error(`${count} clicks in 24 hours, over the maximum of ${perDay}. Wait, or approve in GitHub.`);
  if (check(tools, click).approved) return 'Already approved.';
  const waits = mustWait(tools, click);
  const name = `${click.repository}#${click.number}`;
  // GitHub sends this to the owner by email. Written first: without it, nothing is approved.
  const notice = local.api('POST', `repos/${tool}/issues`, {
    title: `${waits ? 'Approval in 24 hours' : 'Approved by click'}: ${name}`,
    body: [
      `@${owner}, an agent reports that you clicked to approve https://github.com/${name}, commit \`${click.sha.slice(0, 7)}\`.`,
      waits
        ? '**It takes effect in 24 hours. To stop it, reply to this email with STOP**: any reply stops every approval that waits.'
        : 'It takes effect now. If you did not click, tell the main Project.',
      `Card: ${click.card}\nRun: ${run.url}`,
      marker(run.id),
    ].join('\n\n'),
  });
  if (waits) return `Waits 24 hours. Notice: #${notice.number}`;
  approve(tools, click, run.url);
  local.api('PATCH', `repos/${tool}/issues/${notice.number}`, { state: 'closed' });
  return `Approved. Notice: #${notice.number}`;
}

const date = (time) => `${new Date(time).toISOString().slice(0, 19)}Z`;

/** The clicks of the last days, read from the runs: GitHub dates them, and nobody can edit them. */
function readClicks(tools) {
  const { local, repository: tool, owner, agentsAccount, now } = tools;
  const since = date(now - EXPIRY);
  const runs = [];
  for (let page = 1; page === 1 || runs.length === (page - 1) * 100; page += 1) {
    runs.push(...local.api('GET', `repos/${tool}/actions/workflows/approve.yml/runs?created=%3E${since}&per_page=100&page=${page}`).workflow_runs);
  }
  const notices = readAll(local, `repos/${tool}/issues?state=all&since=${since}`).filter((issue) => issue.user?.login === ROBOT);
  return runs.flatMap((run) => {
    const notice = notices.find((issue) => issue.body?.includes(marker(run.id)));
    const sound =
      notice && CLICK.test(run.display_title) && run.event === 'workflow_dispatch' && run.head_branch === 'main' && run.conclusion === 'success' && run.run_attempt === 1 &&
      [owner, agentsAccount].includes(run.actor?.login) &&
      // A tag can be named "main" too: only the versions of this workflow that main had can be trusted.
      ['ahead', 'identical'].includes(local.find(`repos/${tool}/compare/${run.head_sha}...main`)?.status);
    return sound ? [{ click: readClick(run.display_title), run, notice }] : [];
  });
}

function close({ local, repository }, { notice }, body) {
  local.api('POST', `repos/${repository}/issues/${notice.number}/comments`, { body });
  local.api('PATCH', `repos/${repository}/issues/${notice.number}`, { state: 'closed' });
  return `#${notice.number}: ${body}`;
}

/** When the owner answered a notice. Agents can delete a comment, not the trace of it. */
function readAnswers({ local, repository, owner }, clicks) {
  return clicks.flatMap(({ notice }) => {
    const issue = `repos/${repository}/issues/${notice.number}`;
    const comments = readAll(local, `${issue}/comments`).filter(({ user }) => user?.login === owner);
    const deleted = readAll(local, `${issue}/timeline`).filter(({ event }) => event === 'comment_deleted');
    return [...comments, ...deleted].map(({ created_at: at }) => Date.parse(at));
  });
}

/** Applies the clicks whose day is over. */
export function applyDue(tools) {
  const clicks = readClicks(tools);
  const waiting = clicks.filter(({ notice }) => notice.state === 'open');
  if (waiting.length === 0) return [];
  // An agent could cancel the stop that an answer started: look at the answers again.
  const answers = readAnswers(tools, clicks);
  return waiting.flatMap((click) => {
    const since = Date.parse(click.run.created_at);
    try {
      if (answers.some((at) => !(at < since))) return stopOne(tools, click);
      if (tools.now - since < DELAY) return [];
      if (!check(tools, click.click).approved) approve(tools, click.click, click.run.html_url);
    } catch (error) {
      return close(tools, click, `Not approved. ${error.message.split('\n')[0]}`);
    }
    return close(tools, click, 'Approved: the 24 hours are over.');
  });
}

/** Asks for changes in the name of the owner: GitHub then blocks the merge, and this commit can never be approved by a click. */
function stopOne(tools, found) {
  const { repository, number, sha } = found.click;
  const pr = tools.github.api('GET', `repos/${repository}/pulls/${number}`);
  if (pr.state === 'open' && pr.head.sha === sha) {
    tools.github.api('POST', `repos/${repository}/pulls/${number}/reviews`, { commit_id: sha, event: 'REQUEST_CHANGES', body: 'Stopped by the owner.' });
  } else if (found.notice.state === 'closed') return [];
  return close(tools, found, 'Stopped.');
}

/**
 * Stops everything that is not merged yet, even when an agent closed its notice. Anyone may ask for it: at worst,
 * a new commit and a new click are needed.
 */
export function stopAll(tools) {
  const failures = [];
  const results = readClicks(tools).flatMap((click) => {
    try {
      return stopOne(tools, click);
    } catch (error) {
      failures.push(`#${click.notice.number}: ${error.message}`);
      return [];
    }
  });
  if (failures.length > 0) throw new Error(`Not stopped: ${failures.join('; ')}`);
  return results;
}
