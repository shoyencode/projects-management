// First step of the gate: the fixed rules, without running anything from the pull request.

import { readConditions } from './conditions.mjs';
import { pullRequest } from './pr.mjs';
import { examine } from './rules.mjs';

const PENDING = 'specs/pending.json';
/** GitHub lists no more files than this for a pull request. */
const MAX_FILES = 3000;
const CONFLICT = 'Conflict with main: bring the branch up to date.';

/** @returns {Promise<{ result: string, brief?: object }>} brief: what the next steps need, if they must run. */
export async function prepare(number, { github, repository, state, url, readAfterMerge }) {
  const here = `repos/${repository}`;
  const pr = github.api('GET', `${here}/pulls/${number}`);
  const sha = pr.head.sha;
  if (pr.state !== 'open' || pr.draft || pr.base.ref !== 'main') return { result: 'Closed, draft, or not aimed at main: nothing to do.' };
  const { setStatus, post, readVerdicts } = pullRequest({ github, repository, number, sha, url });
  if (state !== 'active') return { result: setStatus('pending', 'Project paused: merges resume with it.') };
  if (pr.mergeable === false) return { result: setStatus('failure', CONFLICT) };

  const base = github.api('GET', `${here}/git/ref/heads/main`).object.sha;
  const content = (path, ref) => {
    const file = github.find(`${here}/contents/${path}?ref=${ref}`);
    return file ? Buffer.from(file.content, 'base64').toString() : '';
  };
  const conditions = readConditions(content('conditions.json', base));
  const files = [];
  for (let page = 1; page === 1 || (files.length === (page - 1) * 100 && files.length < MAX_FILES); page += 1) {
    files.push(...github.api('GET', `${here}/pulls/${number}/files?per_page=100&page=${page}`));
  }
  // Neither the list of the branch, which may be older than main, nor GitHub's reading of it, which follows links:
  // what counts is the list once merged.
  const pending = await readAfterMerge({ base, sha, path: PENDING });
  if (pending.conflict) return { result: setStatus('failure', CONFLICT) };
  const { refusals, sensitive } = examine({
    // A renamed file counts at both places: moving a test away changes it too.
    files: files.flatMap(({ filename, previous_filename: previous, changes }) => [
      { path: filename, lines: changes },
      ...(previous ? [{ path: previous, lines: 0 }] : []),
    ]),
    description: pr.body ?? '',
    pendingBefore: JSON.parse(content(PENDING, base) || '[]'),
    pendingAfter: JSON.parse(pending.content || '[]'),
    tests: pending.tests ?? [],
    codeowners: content('.github/CODEOWNERS', base),
    robot: pr.user.login === 'dependabot[bot]',
    maxLines: conditions.maxLines,
  });
  if (files.length !== pr.changed_files || files.length >= MAX_FILES) {
    refusals.push(`The list of changed files is not complete: GitHub gives ${files.length} of ${pr.changed_files ?? 'an unknown number'}, and never more than ${MAX_FILES}. Split this pull request. If it is small, update its branch to check it again.`);
  }
  if (!pending.normal) refusals.push(`${PENDING} must be a normal file in a normal folder, not a link.`);
  if (files.some(({ filename, status }) => filename === 'npm-shrinkwrap.json' && status !== 'removed')) refusals.push('npm reads npm-shrinkwrap.json instead of package-lock.json. Remove it.');
  if (refusals.length > 0) {
    const reviews = github.api('GET', `${here}/pulls/${number}/reviews?per_page=100`);
    if (!readVerdicts(reviews).some((verdict) => verdict.sha === sha && verdict.refused)) post(`### Broken rules\n\n- ${refusals.join('\n- ')}`, { refused: true });
    return { result: setStatus('failure', `Broken rules: ${refusals.length}. See the pull request.`) };
  }
  if (!conditions.autoMerge) sensitive.push('automatic merges are off in this project');

  const paths = files.map(({ filename }) => filename);
  const targets = paths.some((path) => !/^(docs|specs|\.github|\.claude)\/|\.md$/.test(path)) ? ['staging'] : [];
  if (paths.includes('package.json')) {
    const version = (ref) => JSON.parse(content('package.json', ref)).version;
    if (version(base) !== version(sha)) targets.push('production');
  }
  setStatus('pending', 'Checking the conditions.');
  return {
    result: 'Rules respected.',
    brief: { number, sha, base, commands: conditions.commands, maxReviews: conditions.maxReviews, sensitive, targets },
  };
}
