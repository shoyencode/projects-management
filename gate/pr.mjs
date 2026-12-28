// What both steps of the gate share: talking to a pull request, and remembering verdicts nobody else can write.

import { createHmac, timingSafeEqual } from 'node:crypto';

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

export function isApproved(reviews, owner, sha) {
  const last = reviews.filter((review) => review.user?.login === owner && review.state !== 'COMMENTED').at(-1);
  return last?.state === 'APPROVED' && last.commit_id === sha;
}
