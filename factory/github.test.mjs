import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fakeGitHub } from '../testing/fake-github.mjs';
import { startWorkflow } from './github.mjs';

const START = 'POST repos/owner/app/actions/workflows/gate.yml/dispatches';

/** A GitHub that gives these errors, one per try, then accepts. */
async function start(t, errors) {
  const pauses = [];
  t.mock.method(globalThis, 'setTimeout', (go, delay) => {
    pauses.push(delay / 1000);
    go();
  });
  const left = [...errors];
  const github = fakeGitHub({
    [START]: () => {
      if (left.length > 0) throw new Error(`GitHub, api: gh: ${left.shift()}`);
      return null;
    },
  });
  const error = await startWorkflow(github, 'owner/app', 'gate.yml', { pr: '7' }).then(() => null, ({ message }) => message);
  return { error, pauses, calls: github.calls };
}

test('starts a workflow once when GitHub accepts', async (t) => {
  const { error, pauses, calls } = await start(t, []);
  assert.deepEqual([error, pauses], [null, []]);
  assert.deepEqual(calls, [{ method: 'POST', path: START.slice(5), body: { ref: 'main', inputs: { pr: '7' } } }]);
});

test('tries again after a server error, a little later each time, then gives up with that error', async (t) => {
  const once = await start(t, ['Failed to run workflow dispatch (HTTP 500)']);
  assert.deepEqual([once.error, once.pauses, once.calls.length], [null, [2], 2]);
  assert.deepEqual((await start(t, ['HTTP 502', 'HTTP 503', 'HTTP 504'])).error, null);
  const down = await start(t, Array(9).fill('Server Error (HTTP 503)'));
  assert.deepEqual([down.pauses, down.calls.length], [[2, 5, 15], 4]);
  assert.match(down.error, /HTTP 503/);
});

test('never insists when GitHub refuses', async (t) => {
  for (const refusal of ['Not Found (HTTP 404)', 'Forbidden (HTTP 403)', 'Unexpected inputs (HTTP 422)', 'no answer']) {
    const refused = await start(t, [refusal]);
    assert.deepEqual([refused.calls.length, refused.pauses], [1, []]);
    assert.match(refused.error, new RegExp(refusal.slice(0, 9)));
  }
});
