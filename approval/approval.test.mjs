import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyDue, receive, stopAll } from './approval.mjs';
import { PLANTS, RUN, SHA, TOOL, ago, answer, sent, setUp, title } from './fake-approval.mjs';

test('a click waits 24 hours, and the owner is told first, with the exact commit', () => {
  const tools = setUp();
  assert.match(receive(tools, title(TOOL), RUN), /^Waits 24 hours/);
  assert.deepEqual([...sent(tools), ...tools.local.actions()], [`POST repos/${TOOL}/issues`]);
  const { body } = tools.local.calls.at(-1).body;
  assert.match(body, new RegExp(`^@owner, an agent reports .*/commit/${SHA}\\n`));
  assert.match(body, /reply to this email with STOP/);
});

test('without a notice, nothing is approved', () => {
  const tools = setUp();
  const { api } = tools.local;
  tools.local.api = (method, ...rest) => { if (method === 'POST') throw new Error('No issue'); return api(method, ...rest); };
  assert.throws(() => receive(tools, title(PLANTS), RUN), /No issue/);
  assert.deepEqual(sent(tools), []);
});

test('refuses a click whose notice was copied in advance', () => {
  const tools = setUp();
  assert.throws(() => receive(tools, title(TOOL), { ...RUN, id: '900' }), /copy of the notice/);
  assert.deepEqual(tools.local.actions(), []);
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
  assert.match(receive(setUp({ reviews: [answer('DISMISSED')], history }), title(TOOL), RUN), /^Waits/);
});

test('stops at the daily maximum, which deleting runs does not raise', () => {
  assert.match(receive(setUp({ older: [{ run_number: 32 }] }), title(TOOL), RUN), /^Waits/);
  for (const older of [[{ run_number: 31 }], [{ run_number: 12 }], []]) {
    assert.throws(() => receive(setUp({ older }), title(PLANTS), RUN), /over the maximum of 10/);
  }
});

test('takes the approval back when a commit arrives at the same moment', () => {
  const tools = setUp({ heads: [SHA, 'b'.repeat(40)] });
  assert.match(applyDue(tools)[0], /Not approved.*taken back/);
  assert.equal(tools.github.actions().at(-1), `PUT repos/${TOOL}/pulls/7/reviews/5/dismissals`);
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

test('counts the 24 hours from the end of the run, once the notice has left', () => {
  assert.deepEqual(applyDue(setUp({ run: { created_at: ago(40), updated_at: ago(23) }, notice: { created_at: ago(23) } })), []);
});

test('a pull request closed, aimed elsewhere or rewritten since the click loses it, even if all is put back', () => {
  for (const event of ['closed', 'reopened', 'head_ref_force_pushed', 'base_ref_changed', 'automatic_base_change_succeeded']) {
    for (const where of ['history', 'moves']) {
      const tools = setUp({ [where]: [{ event, created_at: ago(20) }] });
      assert.match(applyDue(tools)[0], /Not approved.*since the click/, event);
      assert.deepEqual(sent(tools), []);
    }
  }
  assert.match(applyDue(setUp({ history: [{ event: 'closed', created_at: ago(26) }, { event: 'labeled', created_at: ago(20) }] }))[0], /24 hours are over/);
});

test('ignores a run that does not prove a click received by main, with its notice', () => {
  const cases = [
    { run: { run_attempt: 2 } }, { run: { conclusion: 'failure' } }, { run: { conclusion: 'skipped' } }, { run: { head_branch: 'claude/x' } },
    { run: { event: 'push' } }, { run: { actor: { login: 'stranger' } } }, { run: { display_title: 'approve' } }, { compare: 'diverged' },
    { run: null }, { notice: null }, { notice: { state: 'closed' } }, { notice: { user: { login: 'agents' } } }, { notice: { body: '<!-- click: 90 -->' } },
    { notice: { created_at: ago(24) } }, // A copy, written after the run.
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
  // The notice emptied or its run cancelled: the name of the run is enough.
  for (const given of [{ notice: null }, { notice: { body: 'Nothing.' } }, { run: { conclusion: 'cancelled' } }]) {
    const tools = setUp(given);
    assert.match(stopAll(tools)[0], /Stopped/);
    assert.deepEqual(sent(tools), ['REQUEST_CHANGES tool true']);
  }
  const merged = setUp({ notice: { state: 'closed' }, pr: { state: 'closed' } });
  assert.deepEqual([...stopAll(merged), ...sent(merged)], []);
});

test('a stop that fails is not silent', () => {
  const tools = setUp();
  tools.github.api = () => { throw new Error('GitHub is down'); };
  assert.throws(() => stopAll(tools), /Not stopped: owner\/tool#7: GitHub is down/);
  assert.throws(() => stopAll(setUp({ total: 1000 })), /Too many runs/);
});

test('a stop writes nothing outside the tool and its projects', () => {
  const tools = setUp({ run: { display_title: title('other/plants'), conclusion: 'failure' }, notice: null });
  assert.deepEqual([...stopAll(tools), ...sent(tools)], []);
});

test('an answer to any notice of the robot counts, a copy included', () => {
  const tools = setUp({ comments: [{ user: { login: 'owner' }, created_at: ago(2) }] });
  const { api } = tools.local;
  const copy = { number: 60, user: { login: 'github-actions[bot]' }, state: 'closed', created_at: ago(3), body: 'Edited.' };
  tools.local.api = (method, path, body) => (path.includes('/issues?') ? [copy, { ...api(method, path, body)[0], number: 61 }] : path.includes('/issues/61/') ? [] : api(method, path, body));
  assert.match(applyDue(tools)[0], /Stopped/);
});
