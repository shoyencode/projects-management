// First step of the gate: the fixed rules, without running anything from the pull request.

import { createHash } from 'node:crypto';
import { readConditions } from './conditions.mjs';
import { pullRequest } from './pr.mjs';
import { examine } from './rules.mjs';

const PENDING = 'specs/pending.json';
const LARGE = 2 ** 20;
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
    if (!file) return '';
    const stop = () => { throw new Error(`${path} ${ref === base ? 'on main' : 'in this branch'} cannot be read whole, or is a link.`); };
    if (file.type !== 'file') stop();
    const decode = ({ content: text }) => Buffer.from(text ?? '', 'base64');
    const whole = decode(github.api('GET', `${here}/git/blobs/${file.sha}`));
    if (createHash('sha1').update(`blob ${whole.length}\0`).update(whole).digest('hex') !== file.sha) stop();
    // From 1 MiB on, GitHub gives no content here. For a link, it gives the start of the target, but Git holds its name.
    // It also replaces what is not UTF-8, perhaps not one for one as Node does.
    const text = (bytes) => bytes.toString().replace(/\uFFFD+/g, '\uFFFD');
    if (file.encoding === 'none' ? whole.length < LARGE : text(whole) !== text(decode(file))) stop();
    return whole.toString();
  };
  const conditions = readConditions(content('conditions.json', base));
  // Neither the list of the branch, which may be older than main, nor GitHub's reading of it, which follows links:
  // what counts is the list once merged. The same goes for the changed files.
  const pending = await readAfterMerge({ base, sha, path: PENDING });
  if (pending.conflict) return { result: setStatus('failure', CONFLICT) };
  const { files } = pending;
  // Once on main, a link here would stop every pull request, its own correction included.
  for (const path of ['conditions.json', '.github/CODEOWNERS']) if (files.some((file) => file.path === path)) content(path, sha);
  const { refusals, sensitive } = examine({
    files,
    description: pr.body ?? '',
    pendingBefore: JSON.parse(content(PENDING, base) || '[]'),
    pendingAfter: JSON.parse(pending.content || '[]'),
    tests: pending.tests ?? [],
    codeowners: content('.github/CODEOWNERS', base),
    robot: pr.user.login === 'dependabot[bot]',
    maxLines: conditions.maxLines,
  });
  if (!pending.normal) refusals.push(`${PENDING} must be a normal file in a normal folder, not a link.`);
  if (files.some(({ path, removed }) => path === 'npm-shrinkwrap.json' && !removed)) refusals.push('npm reads npm-shrinkwrap.json instead of package-lock.json. Remove it.');
  if (refusals.length > 0) {
    const reviews = github.api('GET', `${here}/pulls/${number}/reviews?per_page=100`);
    if (!readVerdicts(reviews).some((verdict) => verdict.sha === sha && verdict.refused)) post(`### Broken rules\n\n- ${refusals.join('\n- ')}`, { refused: true });
    return { result: setStatus('failure', `Broken rules: ${refusals.length}. See the pull request.`) };
  }
  if (!conditions.autoMerge) sensitive.push('automatic merges are off in this project');

  const paths = files.map(({ path }) => path);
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
