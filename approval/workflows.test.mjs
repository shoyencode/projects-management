import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

test('only main reaches the token, and a click never gets a second attempt', async () => {
  const text = await readFile(new URL('../.github/workflows/approve.yml', import.meta.url), 'utf8');
  assert.match(text, /github\.ref == 'refs\/heads\/main'/);
  assert.match(text, /github\.run_attempt == 1/);
  assert.match(text, /environment:\n\s+name: factory\n/);
  assert.doesNotMatch(text, /pull_request|contents: write/);
  // Its own token can approve, but neither read a secret, nor change a rule, nor merge.
  assert.deepEqual(text.match(/secrets\.\w+/g), ['secrets.APPROVAL_TOKEN']);
  // The name of the run is the record of the click: it must be the click that was received.
  assert.equal(text.match(/^run-name: (.*)$/m)[1], text.match(/^ +CLICK: (.*)$/m)[1]);
});
