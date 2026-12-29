// A tool, a project and one click on pull request 7, on a GitHub that only knows these answers. For tests only.

import { fakeGitHub } from '../testing/fake-github.mjs';

export const TOOL = 'owner/tool';
export const PLANTS = 'owner/plants';
export const SHA = 'a'.repeat(40);
const NOW = Date.parse('2027-01-10T12:00:00Z');
export const RUN = { id: '900', number: 42, url: 'https://run' };
export const ago = (hours) => new Date(NOW - hours * 3_600_000).toISOString();
export const title = (repository, sha = SHA) => `${repository}#7 ${sha} cmsg_1`;
export const answer = (state, more) => ({ id: 1, user: { login: 'owner' }, commit_id: SHA, state, ...more });

export function setUp({ pr = {}, heads = [], files = ['src/App.tsx'], reviews = [], details = {}, older = [{ run_number: 40 }], run, notice, comments = [], timeline = [], history = [], moves = [], compare = 'ahead', total = 1, version = '0.3.0' } = {}) {
  let reads = 0;
  const here = 'repos/owner/(tool|plants)';
  const local = fakeGitHub({
    [`GET repos/${TOOL}/actions/workflows/approve.yml/runs\\?created=%3C.*`]: { workflow_runs: older },
    [`GET repos/${TOOL}/actions/workflows/approve.yml/runs\\?created=%3E.*`]: { total_count: total, workflow_runs: run === null ? [] : [{ id: 900, event: 'workflow_dispatch', head_branch: 'main', head_sha: 'm', conclusion: 'success', run_attempt: 1, actor: { login: 'agents' }, created_at: ago(25), updated_at: run?.created_at ?? ago(25), display_title: title(TOOL), html_url: 'https://run', ...run }] },
    [`GET repos/${TOOL}/issues\\?.*`]: notice === null ? [] : [{ number: 60, state: 'open', user: { login: 'github-actions[bot]' }, created_at: run?.created_at ?? ago(25), body: 'Text\n\n<!-- click: 900 -->', ...notice }],
    [`GET repos/${TOOL}/issues/60/comments.*`]: comments,
    [`GET repos/${TOOL}/issues/60/timeline.*`]: timeline,
    [`GET repos/${TOOL}/compare/.*`]: { status: compare },
    [`POST repos/${TOOL}/issues`]: { number: 60 },
  });
  const github = fakeGitHub({
    [`GET repos/${PLANTS}`]: { full_name: PLANTS, owner: { login: 'owner' }, topics: ['agent-team'], ...details },
    [`GET repos/owner/Tool`]: { full_name: TOOL, owner: { login: 'owner' }, topics: ['agent-team'] },
    [`GET repos/${PLANTS}/contents/package.json`]: { content: Buffer.from(JSON.stringify({ version })).toString('base64') },
    [`GET ${here}/issues/7/events.*`]: moves,
    [`GET repos/other/plants`]: { owner: { login: 'other' }, topics: ['agent-team'] },
    [`GET ${here}/pulls/7`]: () => ({ state: 'open', draft: false, base: { ref: 'main' }, ...pr, head: { sha: heads[reads++] ?? pr.sha ?? SHA } }),
    [`GET ${here}/pulls/7/reviews.*`]: reviews,
    [`GET ${here}/pulls/7/files.*`]: files.map((file) => (typeof file === 'string' ? { filename: file } : file)),
    [`GET ${here}/issues/7/timeline.*page=1`]: history,
    [`GET ${here}/issues/7/timeline.*`]: [],
    [`POST ${here}/pulls/7/reviews`]: { id: 5 },
  });
  return { github, local, repository: TOOL, owner: 'owner', agentsAccount: 'agents', perDay: 10, now: NOW };
}
export const sent = ({ github }) => github.calls.filter(({ method }) => method === 'POST').map(({ path, body }) => `${body.event} ${path.split('/')[2]} ${body.commit_id === SHA}`);
