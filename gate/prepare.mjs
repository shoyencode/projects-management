// First step of the gate: the fixed rules, without running anything from the pull request.

import { createHash } from 'node:crypto';
import { readConditions } from './conditions.mjs';
import { isRobot, isStranger, pullRequest, readMission, readReviews, STRANGER } from './pr.mjs';
import { examine, forbiddenFiles, onlyTests } from './rules.mjs';

const PENDING = 'specs/pending.json';
const CONFLICT = 'Conflict with main: bring the branch up to date.';

/**
 * @param {string[]} tools.withoutApproval  The projects whose changes merge without the owner, by their exact name, as long as they have no hosting.
 * @param {string[]} tools.testsWithoutApproval  Those where a change of tests alone merges without the owner.
 * @returns {Promise<{ result: string, brief?: object }>} brief: what the next steps need, if they must run.
 */
export async function prepare(number, { github, repository, agentsAccountId, state, hosting, url, readAfterMerge, withoutApproval = [], testsWithoutApproval = [] }) {
  const here = `repos/${repository}`;
  const pr = github.api('GET', `${here}/pulls/${number}`);
  const sha = pr.head.sha;
  if (pr.state !== 'open' || pr.draft || pr.base.ref !== 'main') return { result: 'Closed, draft, or not aimed at main: nothing to do.' };
  const { setStatus, post, readVerdicts } = pullRequest({ github, repository, number, sha, url });
  if (isStranger(pr, agentsAccountId)) {
    // Said once, and not on the commit: it may be one of ours, whose own pull request shows that status.
    if (!readVerdicts(readReviews(github, repository, number)).some((verdict) => verdict.refused)) post(`### ${STRANGER}`, { refused: true });
    return { result: STRANGER };
  }
  if (state !== 'active') return { result: setStatus('pending', 'Project paused: merges resume with it.') };
  if (pr.mergeable === false) return { result: setStatus('failure', CONFLICT) };

  const base = github.api('GET', `${here}/git/ref/heads/main`).object.sha;
  // From the objects of Git: GitHub's "contents" follows links, gives nothing from 1 MiB on, and converts what is not UTF-8.
  const content = (path, ref) => {
    const stop = () => { throw new Error(`${path} ${ref === base ? 'on main' : 'in this branch'} cannot be read whole, or is a link.`); };
    let file = { mode: '040000', sha: ref };
    for (const name of path.split('/')) {
      if (file.mode !== '040000') stop();
      const { tree, truncated } = github.api('GET', `${here}/git/trees/${file.sha}`);
      file = tree.find((entry) => entry.path === name);
      if (!file && !truncated) return '';
      if (!file) stop();
    }
    if (!file.mode.startsWith('100')) stop();
    const bytes = Buffer.from(github.api('GET', `${here}/git/blobs/${file.sha}`).content, 'base64');
    if (createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex') !== file.sha) stop();
    return bytes.toString();
  };
  const conditions = readConditions(content('conditions.json', base));
  // Neither the list of the branch, which may be older than main, nor GitHub's reading of it, which follows links:
  // what counts is the list once merged. The same goes for the changed files.
  const pending = await readAfterMerge({ base, sha, path: PENDING });
  if (pending.conflict) return { result: setStatus('failure', CONFLICT) };
  const { files } = pending;
  // Once on main, a link here would stop every pull request, its own correction included.
  for (const path of ['conditions.json', '.github/CODEOWNERS']) if (files.some((file) => file.path === path)) content(path, sha);
  const testsAlone = testsWithoutApproval.includes(repository) && onlyTests(files);
  const { refusals, sensitive } = examine({
    files,
    description: pr.body ?? '',
    pendingBefore: JSON.parse(content(PENDING, base) || '[]'),
    pendingAfter: JSON.parse(pending.content || '[]'),
    testsBefore: pending.testsBefore ?? [],
    tests: pending.tests ?? [],
    codeowners: content('.github/CODEOWNERS', base),
    robot: isRobot(pr),
    maxLines: conditions.maxLines,
    testsAlone,
  });
  const mission = isRobot(pr) ? {} : readMission(github, repository, pr);
  if (mission.number && !mission.issue) refusals.push(`The mission #${mission.number} is not an issue of this repository. Name the issue that this pull request answers.`);
  if (!pending.normal) refusals.push(`${PENDING} must be a normal file in a normal folder, not a link.`);
  if (files.some(({ path, removed }) => path === 'npm-shrinkwrap.json' && !removed)) refusals.push('npm reads npm-shrinkwrap.json instead of package-lock.json. Remove it.');
  // Never with hosting: a version could then go online without the owner, whatever is compared here.
  const alone = withoutApproval.includes(repository) && hosting === 'none';
  if (alone) refusals.push(...forbiddenFiles(files));
  if (refusals.length > 0) {
    const reviews = github.api('GET', `${here}/pulls/${number}/reviews?per_page=100`);
    if (!readVerdicts(reviews).some((verdict) => verdict.sha === sha && verdict.refused)) post(`### Broken rules\n\n- ${refusals.join('\n- ')}`, { refused: true });
    return { result: setStatus('failure', `Broken rules: ${refusals.length}. See the pull request.`) };
  }
  if (alone) sensitive.length = 0;
  if (!conditions.autoMerge) sensitive.push('automatic merges are off in this project');

  const paths = files.map(({ path }) => path);
  const targets = paths.some((path) => !/^(docs|specs|\.github|\.claude)\/|\.md$/.test(path)) ? ['staging'] : [];
  if (paths.includes('package.json')) {
    const version = (ref) => JSON.parse(content('package.json', ref)).version;
    if (version(base) !== version(sha)) targets.push('production');
  }
  // One machine per part of the acceptance tests. The conditions are met only if every part succeeds.
  const parts = Array.from({ length: conditions.machines }, (_, index) => `${index + 1}/${conditions.machines}`);
  setStatus('pending', 'Checking the conditions.');
  return {
    result: 'Rules respected.',
    brief: { number, sha, base, commands: conditions.commands, parts, maxReviews: conditions.maxReviews, sensitive, targets: hosting === 'none' ? [] : targets, ...(alone && { alone }), ...(testsAlone && { testsAlone }) },
  };
}
