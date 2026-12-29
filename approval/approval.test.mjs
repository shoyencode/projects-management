import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fakeGitHub } from '../testing/fake-github.mjs';
import { receive } from './approval.mjs';

const TOOL = 'owner/tool';
const PLANTS = 'owner/plants';
const SHA = 'a'.repeat(40);
const RUN = { number: 42, url: 'https://run' };
const title = (repository, sha = SHA) => `${repository}#7 ${sha} cmsg_1`;
const answer = (state, more) => ({ id: 1, user: { login: 'owner' }, commit_id: SHA, state, ...more });

/** A tool, a project and their pull request 7. "steps" keeps what was changed, in order. */
function setUp({ pr = {}, heads = [], reviews = [], details = {}, older = [{ run_number: 40 }], history = [], noNotice = false } = {}) {
  const steps = [];
  const note = (name, result) => (_, body) => { steps.push(name); if (!result) throw new Error('GitHub is down'); return { ...result, body }; };
  const here = 'repos/owner/(tool|plants)';
  let reads = 0;
  const local = fakeGitHub({
    [`GET repos/${TOOL}/actions/workflows/approve.yml/runs\\?created=%3C2027-01-09T12:00:00Z&per_page=1`]: { workflow_runs: older },
    [`POST repos/${TOOL}/issues`]: note('notice', noNotice ? null : { number: 60 }),
    [`PATCH repos/${TOOL}/issues/60`]: note('close', {}),
  });
  const github = fakeGitHub({
    [`GET repos/${PLANTS}`]: { full_name: PLANTS, owner: { login: 'owner' }, topics: ['agent-team'], ...details },
    // GitHub answers to other capitals with the real name.
    'GET repos/owner/Tool': { full_name: TOOL, owner: { login: 'owner' }, topics: ['agent-team'] },
    'GET repos/other/plants': { full_name: 'other/plants', owner: { login: 'other' }, topics: ['agent-team'] },
    [`GET ${here}/pulls/7`]: () => ({ state: 'open', draft: false, base: { ref: 'main' }, ...pr, head: { sha: heads[reads++] ?? pr.sha ?? SHA } }),
    [`GET ${here}/pulls/7/reviews.*`]: reviews,
    [`GET ${here}/issues/7/timeline.*page=1`]: history,
    [`GET ${here}/issues/7/timeline.*`]: [],
    [`POST ${here}/pulls/7/reviews`]: note('approve', { id: 5 }),
    [`PUT ${here}/pulls/7/reviews/5/dismissals`]: note('take back', {}),
  });
  return { tools: { github, local, repository: TOOL, owner: 'owner', agentsAccount: 'agents', perDay: 10, now: Date.parse('2027-01-10T12:00:00Z') }, steps };
}

test('a click approves its exact commit at once, for the tool and for a project, and the owner is told first', () => {
  for (const repository of [TOOL, PLANTS]) {
    const { tools, steps } = setUp();
    assert.equal(receive(tools, title(repository), RUN), 'Approved. Notice: #60');
    assert.deepEqual(steps, ['notice', 'approve', 'close']);
    const { path, body } = tools.github.calls.find(({ method }) => method === 'POST');
    assert.equal(path, `repos/${repository}/pulls/7/reviews`);
    assert.deepEqual([body.event, body.commit_id], ['APPROVE', SHA]);
    const notice = tools.local.calls.find(({ method }) => method === 'POST').body.body;
    assert.ok(notice.startsWith(`@owner, an agent reports that you clicked to approve https://github.com/${repository}/pull/7, at this commit: https://github.com/${repository}/commit/${SHA}\n`));
    assert.match(notice, /If you did not click/);
  }
});

test('without a notice, nothing is approved', () => {
  const { tools, steps } = setUp({ noNotice: true });
  assert.throws(() => receive(tools, title(PLANTS), RUN), /GitHub is down/);
  assert.deepEqual(steps, ['notice']);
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
    [{}, title('owner/Tool'), /not a project/],
    [{}, title(PLANTS, 'abc1234'), /needs a repository/],
    [{}, `${title(PLANTS)}\nmore`, /needs a repository/],
    [{ reviews: [answer('CHANGES_REQUESTED')] }, title(PLANTS), /refused/],
    [{ reviews: [answer('CHANGES_REQUESTED'), answer('APPROVED', { id: 2 })] }, title(PLANTS), /refused/],
    [{ reviews: [answer('DISMISSED')] }, title(TOOL), /refused/],
  ];
  for (const [given, click, expected] of cases) {
    const { tools, steps } = setUp(given);
    assert.throws(() => receive(tools, click, RUN), expected);
    assert.deepEqual(steps, []);
  }
});

test('does not approve twice, and a review of an older commit or of someone else changes nothing', () => {
  const twice = setUp({ reviews: [answer('APPROVED')] });
  assert.equal(receive(twice.tools, title(TOOL), RUN), 'Already approved.');
  assert.deepEqual(twice.steps, []);
  for (const review of [answer('CHANGES_REQUESTED', { commit_id: 'b'.repeat(40) }), answer('APPROVED', { user: { login: 'agents' } })]) {
    assert.match(receive(setUp({ reviews: [review] }).tools, title(TOOL), RUN), /^Approved/);
  }
});

test('an approval that a push of the agents dismissed is no refusal', () => {
  const history = [{ event: 'review_dismissed', actor: { login: 'agents' }, dismissed_review: { review_id: 1, state: 'approved' } }];
  assert.match(receive(setUp({ reviews: [answer('DISMISSED')], history }).tools, title(TOOL), RUN), /^Approved/);
});

test('stops at the daily maximum, which deleting runs does not raise', () => {
  assert.match(receive(setUp({ older: [{ run_number: 32 }] }).tools, title(TOOL), RUN), /^Approved/);
  for (const older of [[{ run_number: 31 }], [{ run_number: 12 }], []]) {
    const { tools, steps } = setUp({ older });
    assert.throws(() => receive(tools, title(PLANTS), RUN), /over the maximum of 10/);
    assert.deepEqual(steps, []);
  }
});

test('takes the approval back when a commit arrives at the same moment', () => {
  const { tools, steps } = setUp({ heads: [SHA, 'b'.repeat(40)] });
  assert.throws(() => receive(tools, title(TOOL), RUN), /taken back/);
  assert.deepEqual(steps, ['notice', 'approve', 'take back']); // The notice stays open.
});
