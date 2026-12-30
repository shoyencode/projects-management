// Last step of the gate, once it has checked the conditions itself: review by Claude, then the merge,
// unless the owner must approve first.

import { hasObjected, isApproved, isRobot, lastAnswer, pullRequest, readMission, readReviews } from './pr.mjs';

function writeReview(answer, round, max) {
  if (answer.verdict === 'ok') return `### Review: nothing to fix\n\n${answer.summary}`;
  const points = answer.problems.map(
    ({ file, line, problem, proof, fix }, index) => `${index + 1}. **\`${file}:${line}\`**: ${problem}\n   - Proof: ${proof}\n   - Fix: ${fix}`,
  );
  return `### Review: to fix (${round} of ${max})\n\n${points.join('\n')}`;
}

export async function decide(brief, { github, reviewer, download, merge, settings, verification, repository, owner, url, key }) {
  const { number, sha, base, maxReviews, targets } = brief;
  const sensitive = [...brief.sensitive];
  const here = `repos/${repository}`;
  const pr = github.api('GET', `${here}/pulls/${number}`);
  if (pr.state !== 'open' || pr.head.sha !== sha) return 'The pull request changed meanwhile: another run takes care of it.';
  const { setStatus, post, readVerdicts } = pullRequest({ github, repository, number, sha, url, key });
  if (verification !== 'success') return setStatus('failure', 'Conditions not met. See the check "verify" of the pull request.');
  // Read again: the description may have changed since the fixed rules.
  const { issue } = readMission(github, repository, pr);
  if (!issue && !isRobot(pr)) return setStatus('failure', 'Broken rule: the description names no issue of this repository as its mission.');

  // 1. Review by Claude, once per commit.
  const earlier = readVerdicts(readReviews(github, repository, number));
  let verdict = earlier.find((found) => found.sha === sha && found.verdict);
  if (!verdict) {
    const round = earlier.filter((found) => found.verdict === 'fix').length + 1;
    if (round > maxReviews) {
      github.api('POST', `${here}/issues/${number}/labels`, { labels: ['blocked'] });
      return setStatus('failure', `Blocked: ${maxReviews} reviews without an agreement.`);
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
    verdict = { verdict: answer.verdict, sensitive: answer.sensitive ? answer.reason || 'data or access' : '', points: answer.problems.length };
    post(writeReview(answer, round, maxReviews), verdict);
  }
  if (verdict.verdict !== 'ok') return setStatus('failure', `To fix: ${verdict.points} point(s). See the pull request.`);

  // 2. The owner's approval, when it is needed. Read again: they may have answered during the review.
  const reviews = readReviews(github, repository, number);
  if (hasObjected({ github, repository, number, reviews, owner, agentsAccount: settings.agentsAccount })) sensitive.push('first make the changes they asked for');
  // Once sensitive, always sensitive: a later review may miss what an earlier one saw.
  sensitive.push(...new Set([...readVerdicts(reviews), verdict].map((found) => found.sensitive).filter(Boolean)));
  if (sensitive.length > 0 && !isApproved({ github, repository, number, reviews, owner, head: pr.head })) {
    // GitHub may still show the pull request as approved: say why that is not enough.
    const again = lastAnswer(reviews, owner)?.state === 'APPROVED' ? ' again, on its last commit and target' : '';
    return setStatus('pending', `Waiting for the approval of ${owner}${again}: ${sensitive.join('; ')}`);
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
