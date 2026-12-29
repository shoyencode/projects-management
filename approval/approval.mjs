// An approval that the owner gave with a click in the chat, sent to GitHub in their name.
// GitHub and the gate then read a normal "Approve": their checks and rules stay the same.
// Every agent can start this, and nothing here can prove that the owner really clicked. So a click
// waits a day, and GitHub writes to the owner without going through an agent.

import { TOPIC } from '../factory/create-repo.mjs';
import { hasObjected, readReviews } from '../gate/pr.mjs';

const HOUR = 3_600_000;
export const DELAY = 24 * HOUR;
/** After that, a click that could not be applied is forgotten. */
const EXPIRY = 72 * HOUR;
const ROBOT = 'github-actions[bot]';
const CLICK = /^([\w.-]+\/[\w.-]+)#([1-9]\d*) ([0-9a-f]{40}) (cmsg_\w+)$/;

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

/** The tool or a project. GitHub also answers to other capitals and to old names: only the exact name counts. */
function isOurs({ github, repository: tool, owner }, repository) {
  if (repository === tool) return true;
  const details = github.find(`repos/${repository}`);
  return details?.full_name === repository && details.owner?.login === owner && Boolean(details.topics?.includes(TOPIC));
}

/** Refuses anything but the exact commit that the card showed. */
function check(tools, { repository, number, sha }) {
  const { github, owner, agentsAccount } = tools;
  const here = `repos/${repository}`;
  if (!isOurs(tools, repository)) throw new Error(`${repository} is not a project of the factory.`);
  const pr = github.api('GET', `${here}/pulls/${number}`);
  if (pr.state !== 'open' || pr.draft || pr.base.ref !== 'main') throw new Error('The pull request is closed, a draft, or not aimed at main.');
  if (pr.head.sha !== sha) throw new Error('The pull request has a new commit: it needs a new click.');
  const reviews = readReviews(github, repository, number).filter((review) => review.user?.login === owner && review.commit_id === sha);
  if (hasObjected({ github, repository, number, reviews, owner, agentsAccount })) throw new Error('The owner refused or stopped this commit: it needs a new one.');
  return { approved: reviews.some(({ state }) => state === 'APPROVED') };
}

/** Closed, aimed elsewhere, or its commit replaced then put back: the owner may have seen, or stopped, something else. */
function hasMoved({ github }, { repository, number }, since) {
  // GitHub keeps two histories, and its documentation does not say which one holds a change of target.
  const history = ['events', 'timeline'].flatMap((name) => readAll(github, `repos/${repository}/issues/${number}/${name}`));
  return history.some(({ event, created_at: at }) => /^(closed|reopened|head_ref_)|base/.test(event) && !(Date.parse(at) < since));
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
  const { local, repository: tool, owner, perDay, now } = tools;
  const click = readClick(title);
  const count = countToday(tools, run);
  if (count > perDay) throw new Error(`${count} clicks in 24 hours, over the maximum of ${perDay}. Wait, or approve in GitHub.`);
  if (check(tools, click).approved) return 'Already approved.';
  const name = `${click.repository}#${click.number}`;
  // While the run waited for a machine, a workflow of a branch could write a copy of the notice in advance.
  const copies = readAll(local, `repos/${tool}/issues?state=all&since=${date(now - EXPIRY)}`).filter((issue) => issue.body?.includes(marker(run.id)));
  if (copies.length > 0) throw new Error('A copy of the notice of this click was written before it.');
  // GitHub sends this to the owner by email. Written first: without it, nothing is approved.
  const notice = local.api('POST', `repos/${tool}/issues`, {
    title: `Approval in 24 hours: ${name}`,
    body: [
      `@${owner}, an agent reports that you clicked to approve https://github.com/${name}, at this commit: https://github.com/${click.repository}/commit/${click.sha}`,
      '**It takes effect in 24 hours. To stop it, reply to this email with STOP before then**: any reply stops every approval that waits.',
      `Card: ${click.card}\nRun: ${run.url}`,
      marker(run.id),
    ].join('\n\n'),
  });
  return `Waits 24 hours. Notice: #${notice.number}`;
}

const date = (time) => `${new Date(time).toISOString().slice(0, 19)}Z`;

/**
 * The clicks of the last days, read from the runs: GitHub dates them, and nobody can edit them. Agents can cancel a run or
 * edit a notice: a click is "sound", and can be applied, only if everything is in place. To stop it, its name is enough.
 */
function readClicks(tools) {
  const { local, repository: tool, owner, agentsAccount, now } = tools;
  const since = date(now - EXPIRY);
  const runs = [];
  for (let page = 1; page === 1 || runs.length === (page - 1) * 100; page += 1) {
    const found = local.api('GET', `repos/${tool}/actions/workflows/approve.yml/runs?created=%3E${since}&per_page=100&page=${page}`);
    // GitHub shows 1,000 at most: a click could hide behind the others.
    if (found.total_count >= 1000) throw new Error('Too many runs of approve.yml to read them all. Use GitHub to refuse the pull request.');
    runs.push(...found.workflow_runs);
  }
  const notices = readAll(local, `repos/${tool}/issues?state=all&since=${since}`).filter((issue) => issue.user?.login === ROBOT);
  const clicks = runs.flatMap((run) => {
    if (!CLICK.test(run.display_title) || run.head_branch !== 'main') return [];
    // Any workflow of a branch can write as the robot: a notice younger than the end of the run is a copy.
    const notice = notices.find((issue) => issue.body?.includes(marker(run.id)) && Date.parse(issue.created_at) <= Date.parse(run.updated_at));
    const sound =
      notice && run.event === 'workflow_dispatch' && run.conclusion === 'success' && run.run_attempt === 1 &&
      [owner, agentsAccount].includes(run.actor?.login) &&
      // A tag can be named "main" too: only the versions of this workflow that main had can be trusted.
      ['ahead', 'identical'].includes(local.find(`repos/${tool}/compare/${run.head_sha}...main`)?.status);
    return [{ click: readClick(run.display_title), run, notice, sound: Boolean(sound) }];
  });
  // Sound ones first: a stop must not run out of time on the others.
  return { clicks: clicks.sort((a, b) => b.sound - a.sound), notices };
}

function close({ local, repository }, { notice }, body) {
  local.api('POST', `repos/${repository}/issues/${notice.number}/comments`, { body });
  local.api('PATCH', `repos/${repository}/issues/${notice.number}`, { state: 'closed' });
  return `#${notice.number}: ${body}`;
}

/** When the owner answered a notice, a copy included. Agents can delete a comment, not the trace of it. */
function readAnswers({ local, repository, owner }, notices) {
  return notices.flatMap((notice) => {
    const issue = `repos/${repository}/issues/${notice.number}`;
    const comments = readAll(local, `${issue}/comments`).filter(({ user }) => user?.login === owner);
    const deleted = readAll(local, `${issue}/timeline`).filter(({ event }) => event === 'comment_deleted');
    return [...comments, ...deleted].map(({ created_at: at }) => Date.parse(at));
  });
}

/** Applies the clicks whose day is over. */
export function applyDue(tools) {
  const { clicks, notices } = readClicks(tools);
  const waiting = clicks.filter(({ sound, notice }) => sound && notice.state === 'open');
  if (waiting.length === 0) return [];
  // An agent could cancel the stop that an answer started: look at the answers again.
  const answers = readAnswers(tools, notices);
  return waiting.flatMap((click) => {
    const since = Date.parse(click.run.created_at);
    try {
      if (answers.some((at) => !(at < since))) return stopOne(tools, click);
      // From the end of the run: it may have waited for a machine for hours before it wrote to the owner.
      if (!(tools.now - Date.parse(click.run.updated_at) >= DELAY)) return [];
      if (hasMoved(tools, click.click, since)) throw new Error('The pull request was closed, aimed elsewhere or rewritten since the click.');
      if (!check(tools, click.click).approved) approve(tools, click.click, click.run.html_url);
    } catch (error) {
      return close(tools, click, `Not approved. ${error.message.split('\n')[0]}`);
    }
    return close(tools, click, 'Approved: the 24 hours are over.');
  });
}

/** Asks for changes in the name of the owner: GitHub then blocks the merge, and this commit can never be approved by a click. */
function stopOne(tools, found) {
  const { click: { repository, number, sha }, notice } = found;
  // The name of a run can hold anything, even the repository of someone else.
  const pr = isOurs(tools, repository) && tools.github.find(`repos/${repository}/pulls/${number}`);
  const blocks = pr && pr.state === 'open' && pr.head.sha === sha;
  if (blocks) tools.github.api('POST', `repos/${repository}/pulls/${number}/reviews`, { commit_id: sha, event: 'REQUEST_CHANGES', body: 'Stopped by the owner.' });
  if (notice && (blocks || notice.state === 'open')) return close(tools, found, 'Stopped.');
  return blocks ? `${repository}#${number}: Stopped.` : [];
}

/**
 * Stops everything that is not merged yet, whatever agents did to its notice or its run. Anyone may ask for it: at worst,
 * a new commit and a new click are needed.
 */
export function stopAll(tools) {
  const failures = [];
  const results = readClicks(tools).clicks.flatMap((found) => {
    try {
      return stopOne(tools, found);
    } catch (error) {
      failures.push(`${found.click.repository}#${found.click.number}: ${error.message}`);
      return [];
    }
  });
  if (failures.length > 0) throw new Error(`Not stopped: ${failures.join('; ')}`);
  return results;
}
