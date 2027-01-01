// What both steps of the gate share: talking to a pull request, and remembering verdicts nobody else can write.

import { createHmac, timingSafeEqual } from 'node:crypto';

/** GitHub starts the run of a review within seconds: 1 to 3 in the first 8 approvals. */
const RUN_DELAY = 60_000;
const ROBOT = 'github-actions[bot]';
const MARKER = /<!-- gate: (\{.*?\}) ([0-9a-f]{64}|-) -->/;

const sign = (key, subject, json) => createHmac('sha256', key).update(`${subject}\n${json}`).digest('hex');

export function pullRequest({ github, repository, number, sha, url, key }) {
  const here = `repos/${repository}`;
  const subject = `${repository}#${number}`;
  return {
    /** Shown on the commit. It only informs: nobody can merge with it. GitHub takes 140 characters: the log of the run has the rest. */
    setStatus(state, description) {
      const shown = description.length > 140 ? `${description.slice(0, 121)}… (rest in its log)` : description;
      github.api('POST', `${here}/statuses/${sha}`, { state, context: 'gate', description: shown, target_url: url });
      return description;
    },
    /** The text may come from a model that read untrusted code: it must not be able to write a marker of its own. */
    post(body, data) {
      const json = JSON.stringify({ sha, ...data }).replace(/[<>]/g, '');
      const marker = `<!-- gate: ${json} ${key ? sign(key, subject, json) : '-'} -->`;
      github.api('POST', `${here}/pulls/${number}/reviews`, { commit_id: sha, event: 'COMMENT', body: `${body.replaceAll('<!--', '&lt;!--')}\n\n${marker}` });
    },
    /**
     * Earlier verdicts. Any workflow of any branch can speak as "github-actions": only the signature proves
     * that a verdict comes from the gate, for this very pull request.
     */
    readVerdicts(reviews) {
      return reviews
        .filter((review) => review.user?.login === ROBOT)
        .map((review) => review.body?.match(MARKER))
        .filter((marker) => marker && (!key || (marker[2].length === 64 && timingSafeEqual(Buffer.from(marker[2]), Buffer.from(sign(key, subject, marker[1]))))))
        .map(([, json]) => JSON.parse(json));
    },
  };
}

/** The account number of dependabot[bot], the same in every repository. */
const DEPENDABOT = 49699333;

export const STRANGER = 'Refused: only the owner, the agents and Dependabot can open a pull request here.';

/**
 * Whether someone else than the owner, the agents or Dependabot opened the pull request. In a public repository anyone can,
 * even from a branch of ours. By number: a name can be given up, then taken by someone else. In doubt, a stranger.
 */
export function isStranger(pr, agentsAccountId) {
  const known = [pr.base?.repo?.owner?.id, agentsAccountId, DEPENDABOT];
  return !Number.isInteger(pr.user?.id) || !known.includes(pr.user.id);
}

/** Dependabot is the only author without a mission. */
export const isRobot = (pr) => pr.user?.login === 'dependabot[bot]';

/** Dependabot quotes the notes of other projects: a number found there is no mission. */
const missionNumber = (pr) => (isRobot(pr) ? undefined : pr.body?.match(/^(?:closes|refs) #0*(\d+)/im)?.[1]);

/**
 * The mission that the description names. `issue` is missing when no issue of the repository has that number:
 * GitHub also answers for a pull request there, which is no mission.
 */
export function readMission(github, repository, pr) {
  const number = missionNumber(pr);
  const issue = number && github.find(`repos/${repository}/issues/${number}`);
  return { number, issue: issue && !issue.pull_request ? issue : undefined };
}

/**
 * Verdicts of the other pull requests that try the same work and never reached main, open ones included: same mission, or a
 * commit already reviewed there. Without them, a new pull request would start again from zero.
 */
export function readVerdictsElsewhere({ github, repository, number, mission, base, sha, key }) {
  const here = `repos/${repository}`;
  const pages = (path, list) => readPages((page) => list(github.api('GET', `${here}/${path}per_page=100&page=${page}`)));
  const commits = new Set(pages(`compare/${base}...${sha}?`, (answer) => answer.commits).map((commit) => commit.sha));
  return pages('pulls?state=all&', (pulls) => pulls)
    .filter((pr) => pr.number !== number && !(pr.merged_at && pr.base?.ref === 'main'))
    .flatMap((pr) => {
      const verdicts = pullRequest({ github, repository, number: pr.number, key }).readVerdicts(readReviews(github, repository, pr.number));
      // The mission is also in the signed verdicts: a description can be edited, even once closed.
      const same = mission && [missionNumber(pr), ...verdicts.map((found) => found.mission)].includes(mission);
      return same || verdicts.some((found) => commits.has(found.sha)) ? verdicts : [];
    });
}

/** Every page of a list, until an empty one. */
function readPages(read) {
  const all = [];
  for (let page = 1, found; page === 1 || found.length > 0; page += 1) {
    found = read(page);
    all.push(...found);
  }
  return all;
}

/** Every review, oldest first: missing the last ones would mean missing the owner's. */
export function readReviews(github, repository, number) {
  const reviews = [];
  for (let page = 1; page === 1 || reviews.length === (page - 1) * 100; page += 1) {
    reviews.push(...github.api('GET', `repos/${repository}/pulls/${number}/reviews?per_page=100&page=${page}`));
  }
  return reviews;
}

/**
 * Whether the owner ever objected. Dismissing their request for changes does not lift it: agents can dismiss the reviews
 * of the owner. An approval that the agents dismissed is no objection, but GitHub gives both the same state. One that the
 * owner took back is an objection.
 */
export function hasObjected({ github, repository, number, reviews, owner, agentsAccount }) {
  const answers = reviews.filter((review) => review.user?.login === owner);
  if (answers.some((review) => review.state === 'CHANGES_REQUESTED')) return true;
  const dismissed = answers.filter((review) => review.state === 'DISMISSED');
  if (dismissed.length === 0) return false;
  const harmless = readApprovalsDismissedBy(agentsAccount, { github, repository, number });
  return dismissed.some((review) => !harmless.has(review.id)); // Unknown: an objection.
}

/** Only the history of the pull request says what a review was before it was dismissed, and who did it. */
function readApprovalsDismissedBy(account, { github, repository, number }) {
  const found = new Set();
  for (const { event, actor, dismissed_review: review } of readHistory(github, repository, number, 'timeline')) {
    if (event !== 'review_dismissed' || !review?.review_id || !account) continue;
    if (review.state === 'approved' && actor?.login === account) found.add(review.review_id);
  }
  return found;
}

/** Everything that happened to the pull request. GitHub keeps two histories, "events" and "timeline". */
function readHistory(github, repository, number, name) {
  return readPages((page) => github.api('GET', `repos/${repository}/issues/${number}/${name}?per_page=100&page=${page}`));
}

/**
 * Whether the owner approved this very commit. The review alone cannot tell: after a plain merge of main, GitHub
 * rewrites its `commit_id` to the new commit. The run that the approval started keeps the commit the owner saw,
 * and nobody can edit it. Without that run (deleted, late, never started), the approval does not count.
 * Nor does an approval given before the target changed: the owner saw the difference with another branch.
 */
export function isApproved({ github, repository, number, reviews, owner, head }) {
  const last = lastAnswer(reviews, owner);
  if (last?.state !== 'APPROVED' || last.commit_id !== head.sha) return false;
  const query = `event=pull_request_review&actor=${owner}&head_sha=${head.sha}&per_page=100`;
  const { workflow_runs: runs } = github.api('GET', `repos/${repository}/actions/runs?${query}`);
  const seen = runs.some((run) => {
    // Another review of the owner, a mere comment included, starts a run too: only the one of this approval counts.
    const delay = Date.parse(run.created_at) - Date.parse(last.submitted_at);
    return (
      run.event === 'pull_request_review' && run.actor?.login === owner &&
      run.head_sha === head.sha && run.head_branch === head.ref && delay >= 0 && delay <= RUN_DELAY
    );
  });
  return seen && keptTarget({ github, repository, number, since: last.submitted_at });
}

/** Whether the pull request aims at main, and did all along since that moment. */
function keptTarget({ github, repository, number, since }) {
  // Read after the reviews: if the target was another one at that moment, its return to main is in the history below.
  if (github.api('GET', `repos/${repository}/pulls/${number}`).base?.ref !== 'main') return false;
  // Its documentation names "events" for a change of target, and is not clear about "timeline": read both.
  const histories = ['events', 'timeline'].flatMap((name) => readHistory(github, repository, number, name));
  // base_ref_changed, automatic_base_change_succeeded… In doubt about the date, the approval does not count.
  return !histories.some(({ event, created_at: at }) => event?.includes('base') && !(Date.parse(at) < Date.parse(since)));
}

/** What the owner last answered. Their plain comments decide nothing. */
export function lastAnswer(reviews, owner) {
  return reviews.filter((review) => review.user?.login === owner && review.state !== 'COMMENTED').at(-1);
}
