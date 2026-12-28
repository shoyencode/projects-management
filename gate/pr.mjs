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
    /** Shown on the commit. It only informs: nobody can merge with it. */
    setStatus(state, description) {
      github.api('POST', `${here}/statuses/${sha}`, { state, context: 'gate', description: description.slice(0, 140), target_url: url });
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

/** Every review, oldest first: missing the last ones would mean missing the owner's. */
export function readReviews(github, repository, number) {
  const reviews = [];
  for (let page = 1; page === 1 || reviews.length === (page - 1) * 100; page += 1) {
    reviews.push(...github.api('GET', `repos/${repository}/pulls/${number}/reviews?per_page=100&page=${page}`));
  }
  return reviews;
}

/** A dismissed review counts too: agents can dismiss the reviews of the owner. */
export function hasObjected(reviews, owner) {
  return reviews.some((review) => review.user?.login === owner && ['CHANGES_REQUESTED', 'DISMISSED'].includes(review.state));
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
  // Two histories of GitHub: its documentation does not say clearly that both hold these events.
  for (const history of ['events', 'timeline']) {
    for (let page = 1, events; page === 1 || events.length > 0; page += 1) {
      events = github.api('GET', `repos/${repository}/issues/${number}/${history}?per_page=100&page=${page}`);
      // base_ref_changed, automatic_base_change_succeeded… In doubt about the date, the approval does not count.
      if (events.some(({ event, created_at: at }) => event?.includes('base') && !(Date.parse(at) < Date.parse(since)))) return false;
    }
  }
  return true;
}

/** What the owner last answered. Their plain comments decide nothing. */
export function lastAnswer(reviews, owner) {
  return reviews.filter((review) => review.user?.login === owner && review.state !== 'COMMENTED').at(-1);
}
