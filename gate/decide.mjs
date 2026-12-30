// Last step of the gate, once it has checked the conditions itself: review by Claude, then the merge,
// unless the owner must approve first.

import { hasObjected, isApproved, isRobot, lastAnswer, pullRequest, readMission, readReviews, readVerdictsElsewhere } from './pr.mjs';

function writeReview(answer, sensitive, round, max, free) {
  // Said in every review: the owner's approval covers it, even once a later review no longer sees it.
  const note = sensitive && `\n\nSensitive, ${free ?? 'so the owner must approve'}: ${sensitive}`;
  if (answer.verdict === 'ok') return `### Review: nothing to fix\n\n${answer.summary}${note}`;
  const points = answer.problems.map(
    ({ file, line, problem, proof, fix }, index) => `${index + 1}. **\`${file}:${line}\`**: ${problem}\n   - Proof: ${proof}\n   - Fix: ${fix}`,
  );
  return `### Review: to fix (${round} of ${max})\n\n${points.join('\n')}${note}`;
}

export async function decide(brief, { github, reviewer, download, merge, settings, verification, repository, owner, url, key, withoutApproval = [] }) {
  const { number, sha, base, maxReviews, targets } = brief;
  const here = `repos/${repository}`;
  /** Merges without the owner, unless they asked for changes or "prepare" still found a reason to wait. */
  const alone = withoutApproval.includes(repository);
  /** Why a sensitive subject seen by the review does not wait. "prepare" says whether the change only holds tests. */
  const free = alone ? 'but this project merges without approval' : brief.testsAlone ? 'but a change of tests alone does not wait for that here' : undefined;
  const pr = github.api('GET', `${here}/pulls/${number}`);
  if (pr.state !== 'open' || pr.head.sha !== sha) return 'The pull request changed meanwhile: another run takes care of it.';
  const { setStatus, post, readVerdicts } = pullRequest({ github, repository, number, sha, url, key });
  if (verification !== 'success') return setStatus('failure', 'Conditions not met. See the check "verify" of the pull request.');
  // Read again: the description may have changed since the fixed rules.
  const { number: mission, issue } = readMission(github, repository, pr);
  if (!issue && !isRobot(pr)) return setStatus('failure', 'Broken rule: the description names no issue of this repository as its mission.');

  /** Why the owner must approve. Once sensitive, always sensitive: a later review may miss what an earlier one saw. */
  const readReasons = (reviews, verdict) => [
    ...(hasObjected({ github, repository, number, reviews, owner, agentsAccount: settings.agentsAccount }) ? ['first make the changes they asked for'] : []),
    ...brief.sensitive,
    ...new Set(free ? [] : [...readVerdicts(reviews), ...(verdict ? [verdict] : [])].map((found) => found.sensitive).filter(Boolean)),
  ];
  const waitForOwner = (reviews, reasons) => {
    // GitHub may still show the pull request as approved: say why that is not enough.
    const again = lastAnswer(reviews, owner)?.state === 'APPROVED' ? ' again (new commit or target)' : '';
    return setStatus('pending', `Waiting for the approval of ${owner}${again}: ${reasons.join('; ')}`);
  };

  // 1. Review by Claude, once per commit.
  const before = readReviews(github, repository, number);
  const earlier = readVerdicts(before);
  let verdict = earlier.find((found) => found.sha === sha && found.verdict);
  if (!verdict) {
    const elsewhere = readVerdictsElsewhere({ github, repository, number, mission, base, sha, key });
    const round = [...earlier, ...elsewhere].filter((found) => found.verdict === 'fix').length + 1;
    // Past the maximum, each approval of the owner allows one review: the one of the commit they approved.
    const extra = round > maxReviews;
    if (extra && !isApproved({ github, repository, number, reviews: before, owner, head: pr.head })) {
      github.api('POST', `${here}/issues/${number}/labels`, { labels: ['blocked'] });
      // The owner is not asked. If they approve all the same, that review takes place.
      if (alone) return setStatus('failure', `${maxReviews} reviews used: this work stops here. Close it, then start a smaller mission in a new issue, with new commits.`);
      return waitForOwner(before, [...readReasons(before), `${maxReviews} reviews used, allow 1 more`]);
    }
    const answer = await reviewer(
      {
        ...(await download(base, sha)),
        mission: issue ? `# ${issue.title}\n\n${issue.body ?? ''}` : 'No mission: automatic update of the dependencies.',
        description: `# ${pr.title}\n\n${pr.body ?? ''}`,
      },
      settings,
    );
    if (answer.quota) return setStatus('pending', 'Claude quota used up: the next follow-up resumes the review.');
    if (answer.error) return setStatus('error', `Review impossible: ${answer.error}`);
    verdict = { verdict: answer.verdict, sensitive: answer.sensitive ? answer.reason || 'data or access' : '', points: answer.problems.length, mission, extra };
    post(writeReview(answer, verdict.sensitive, round, Math.max(round, maxReviews), free), verdict);
  }
  if (verdict.verdict !== 'ok') return setStatus('failure', `To fix: ${verdict.points} point(s). See the pull request.`);

  // 2. The owner's approval, when it is needed. Read again: they may have answered during the review.
  const reviews = readReviews(github, repository, number);
  const sensitive = readReasons(reviews, verdict);
  // A review that needed their approval still needs it now: they may have taken it back.
  if (verdict.extra) sensitive.push(`more than ${maxReviews} reviews`);
  if (sensitive.length > 0 && !isApproved({ github, repository, number, reviews, owner, head: pr.head })) {
    return waitForOwner(reviews, sensitive);
  }

  // 3. Merge exactly what was checked, if it is still what the pull request asks for.
  const now = github.api('GET', `${here}/pulls/${number}`);
  if (now.state !== 'open' || now.draft || now.head.sha !== sha || now.base?.ref !== 'main') return setStatus('pending', 'The pull request changed meanwhile: not merged.');
  // If main moved on meanwhile, check again on top of it.
  const mention = pr.body?.match(/^(?:closes|refs) #\d+/im)?.[0] ?? '';
  const start = (workflow, inputs) => github.api('POST', `${here}/actions/workflows/${workflow}/dispatches`, { ref: 'main', inputs });
  if (!(await merge({ base, sha, message: `${pr.title} (#${number})\n\n${mention}` }))) {
    start('gate.yml', { pr: String(number) });
    return setStatus('pending', 'main moved on: checking again.');
  }
  setStatus('success', sensitive.length > 0 ? 'Merged, with the approval of the owner.' : 'Conditions met, reviewed, merged.');
  for (const target of targets) start('deploy.yml', { target, pr: String(number) });
  return 'Merged.';
}
