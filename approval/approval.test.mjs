import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fakeGitHub } from '../testing/fake-github.mjs';
import { applyDue, receive, stopAll } from './approval.mjs';

const TOOL = 'owner/tool';
const PLANTS = 'owner/plants';
const SHA = 'a'.repeat(40);
const NOW = Date.parse('2027-01-10T12:00:00Z');
const RUN = { id: '900', number: 42, url: 'https://run' };
const ago = (hours) => new Date(NOW - hours * 3_600_000).toISOString();
const title = (repository, sha = SHA) => `${repository}#7 ${sha} cmsg_1`;
const answer = (state, more) => ({ id: 1, user: { login: 'owner' }, commit_id: SHA, state, ...more });

function setUp({ pr = {}, heads = [], files = ['src/App.tsx'], reviews = [], details = {}, older = [{ run_number: 40 }], run, notice, comments = [], timeline = [], history = [], compare = 'ahead' } = {}) {
  let reads = 0;
  const here = 'repos/owner/(tool|plants)';
  const local = fakeGitHub({
    [`GET repos/${TOOL}/actions/workflows/approve.yml/runs\\?created=%3C.*`]: { workflow_runs: older },
    [`GET repos/${TOOL}/actions/workflows/approve.yml/runs\\?created=%3E.*`]: { workflow_runs: run === null ? [] : [{ id: 900, event: 'workflow_dispatch', head_branch: 'main', head_sha: 'm', conclusion: 'success', run_attempt: 1, actor: { login: 'agents' }, created_at: ago(25), display_title: title(TOOL), html_url: 'https://run', ...run }] },
    [`GET repos/${TOOL}/issues\\?.*`]: notice === null ? [] : [{ number: 60, state: 'open', user: { login: 'github-actions[bot]' }, body: 'Text\n\n<!-- click: 900 -->', ...notice }],
    [`GET repos/${TOOL}/issues/60/comments.*`]: comments,
    [`GET repos/${TOOL}/issues/60/timeline.*`]: timeline,
    [`GET repos/${TOOL}/compare/.*`]: { status: compare },
    [`POST repos/${TOOL}/issues`]: { number: 60 },
  });
  const github = fakeGitHub({
    [`GET repos/${PLANTS}`]: { owner: { login: 'owner' }, topics: ['agent-team'], ...details },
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
const sent = ({ github }) => github.calls.filter(({ method }) => method === 'POST').map(({ path, body }) => `${body.event} ${path.split('/')[2]} ${body.commit_id === SHA}`);

test('an ordinary change of a project is approved at once, on its exact commit, after the notice', () => {
  const tools = setUp();
  assert.match(receive(tools, title(PLANTS), RUN), /^Approved/);
  assert.deepEqual(sent(tools), ['APPROVE plants true']);
  assert.deepEqual(tools.local.actions(), [`POST repos/${TOOL}/issues`, `PATCH repos/${TOOL}/issues/60`]);
  const { body } = tools.local.calls.find(({ method }) => method === 'POST');
  assert.match(body.body, /^@owner, an agent reports/);
  assert.match(tools.github.calls.at(-2).body.body, /Card: cmsg_1\nRun: https:\/\/run/);
});

test('without a notice, nothing is approved', () => {
  const tools = setUp();
  const { api } = tools.local;
  tools.local.api = (method, ...rest) => { if (method === 'POST') throw new Error('No issue'); return api(method, ...rest); };
  assert.throws(() => receive(tools, title(PLANTS), RUN), /No issue/);
  assert.deepEqual(sent(tools), []);
});

test('the tool, and what reaches the keys in a project, waits 24 hours', () => {
  const many = Array.from({ length: 100 }, (_, index) => `src/${index}.ts`);
  const cases = [[TOOL, ['README.md']], ...['.github/workflows/gate.yml', '.github', '.GitHub/CODEOWNERS', 'conditions.json', { filename: 'old.yml', previous_filename: '.github/workflows/gate.yml' }].map((file) => [PLANTS, ['src/a.ts', file]])];
  for (const [repository, files] of cases) {
    const tools = setUp({ files });
    assert.match(receive(tools, title(repository), RUN), /^Waits 24 hours/, JSON.stringify(files));
    assert.deepEqual(sent(tools), []);
    assert.match(tools.local.calls.at(-1).body.body, /reply to this email with STOP/);
  }
  const huge = setUp();
  const { api } = huge.github;
  huge.github.api = (method, path, body) => (path.includes('/files') ? (Number(path.match(/&page=(\d+)/)[1]) <= 30 ? many.map((filename) => ({ filename })) : []) : api(method, path, body));
  assert.match(receive(huge, title(PLANTS), RUN), /^Waits/);
});

test('refuses anything but the commit of the card, in a repository of the factory', () => {
  const cases = [
    [{ pr: { sha: 'b'.repeat(40) } }, title(PLANTS), /new commit/],
    [{ pr: { state: 'closed' } }, title(PLANTS), /closed/],
    [{ pr: { draft: true } }, title(TOOL), /draft/],
    [{ pr: { base: { ref: 'other' } } }, title(TOOL), /not aimed at main/],
    [{ details: { topics: [] } }, title(PLANTS), /not a project/],
    [{}, title('other/plants'), /not a project/],
    [{}, title('owner/unknown'), /not a project/],
    [{}, title(PLANTS, 'abc1234'), /needs a repository/],
    [{}, `${title(PLANTS)}\nmore`, /needs a repository/],
    [{ reviews: [answer('CHANGES_REQUESTED')] }, title(PLANTS), /refused or stopped/],
    [{ reviews: [answer('DISMISSED')] }, title(TOOL), /refused or stopped/],
  ];
  for (const [given, click, expected] of cases) {
    const tools = setUp(given);
    assert.throws(() => receive(tools, click, RUN), expected);
    assert.deepEqual([...sent(tools), ...tools.local.actions()], []);
  }
});

test('an approval that a push of the agents dismissed is no refusal', () => {
  const history = [{ event: 'review_dismissed', actor: { login: 'agents' }, dismissed_review: { review_id: 1, state: 'approved' } }];
  assert.match(receive(setUp({ reviews: [answer('DISMISSED')], history }), title(PLANTS), RUN), /^Approved/);
});

test('stops at the daily maximum, which deleting runs does not raise', () => {
  assert.match(receive(setUp({ older: [{ run_number: 32 }] }), title(PLANTS), RUN), /^Approved/);
  for (const older of [[{ run_number: 31 }], [{ run_number: 12 }], []]) {
    assert.throws(() => receive(setUp({ older }), title(PLANTS), RUN), /over the maximum of 10/);
  }
});

test('takes the approval back when a commit arrives at the same moment', () => {
  const tools = setUp({ heads: [SHA, 'b'.repeat(40)] });
  assert.throws(() => receive(tools, title(PLANTS), RUN), /taken back/);
  assert.equal(tools.github.actions().at(-1), `PUT repos/${PLANTS}/pulls/7/reviews/5/dismissals`);
});

test('applies a click once its day is over, not before', () => {
  const late = setUp();
  assert.match(applyDue(late)[0], /Approved/);
  assert.deepEqual(sent(late), ['APPROVE tool true']);
  assert.ok(late.local.actions().includes(`PATCH repos/${TOOL}/issues/60`));
  const early = setUp({ run: { created_at: ago(23.99) } });
  assert.deepEqual(applyDue(early), []);
  assert.deepEqual([...sent(early), ...early.local.actions()], []);
});

test('a new commit during the wait cancels the click', () => {
  const tools = setUp({ pr: { sha: 'b'.repeat(40) } });
  assert.match(applyDue(tools)[0], /Not approved\. The pull request has a new commit/);
  assert.deepEqual(sent(tools), []);
});

test('ignores a run that does not prove a click received by main, with its notice', () => {
  const cases = [
    { run: { run_attempt: 2 } }, { run: { conclusion: 'failure' } }, { run: { conclusion: 'skipped' } }, { run: { head_branch: 'claude/x' } },
    { run: { event: 'push' } }, { run: { actor: { login: 'stranger' } } }, { run: { display_title: 'approve' } }, { compare: 'diverged' },
    { run: null }, { notice: null }, { notice: { state: 'closed' } }, { notice: { user: { login: 'agents' } } }, { notice: { body: '<!-- click: 90 -->' } },
  ];
  for (const given of cases) {
    const tools = setUp(given);
    assert.deepEqual(applyDue(tools), [], JSON.stringify(given));
    assert.deepEqual(sent(tools), []);
  }
});

test('any answer of the owner stops what waits, even if the stop was cancelled or the answer deleted', () => {
  const given = [{ comments: [{ user: { login: 'owner' }, created_at: ago(2) }] }, { timeline: [{ event: 'comment_deleted', created_at: ago(2) }] }];
  for (const answers of given) {
    for (const hours of [25, 3]) {
      const tools = setUp({ ...answers, run: { created_at: ago(hours) } });
      assert.match(applyDue(tools)[0], /Stopped/);
      assert.deepEqual(sent(tools), ['REQUEST_CHANGES tool true']);
    }
  }
  assert.match(applyDue(setUp({ comments: [{ user: { login: 'agents' }, created_at: ago(2) }] }))[0], /Approved/);
});

test('a stop blocks the commit, even when an agent closed the notice', () => {
  for (const state of ['open', 'closed']) {
    const tools = setUp({ notice: { state }, run: { created_at: ago(1) } });
    assert.match(stopAll(tools)[0], /Stopped/);
    assert.deepEqual(sent(tools), ['REQUEST_CHANGES tool true']);
  }
  const merged = setUp({ notice: { state: 'closed' }, pr: { state: 'closed' } });
  assert.deepEqual([...stopAll(merged), ...sent(merged)], []);
});

test('a stop that fails is not silent', () => {
  const tools = setUp();
  tools.github.api = () => { throw new Error('GitHub is down'); };
  assert.throws(() => stopAll(tools), /Not stopped: #60: GitHub is down/);
});
