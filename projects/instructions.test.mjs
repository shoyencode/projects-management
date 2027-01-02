// The Projects only talk to each other through short tagged messages such as [PAUSE].
// These tests check that both sides know the same tags, and that each text fits in a Project.

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const SEPARATOR = '\n=====\n';
const INSTRUCTIONS_MAX = 16_000; // Limit of "Project instructions" in Claude Code Projects.

const read = (name) => readFile(new URL(name, import.meta.url), 'utf8').then((text) => text.replaceAll('\r\n', '\n'));
const [main, dedicated, improvement] = await Promise.all(['main.md', 'dedicated.md', 'improvement.md'].map(read));
const files = { main, dedicated, improvement };

const tags = (text) => new Set(text.match(/\[[A-Z][A-Z -]+\]/g) ?? []);
const sorted = (set) => [...set].sort();

function section(text, title) {
  const start = text.indexOf(`\n## ${title}\n`);
  assert.notEqual(start, -1, `missing section: ${title}`);
  const end = text.indexOf('\n## ', start + 1);
  return text.slice(start, end === -1 ? undefined : end);
}

function line(text, beginning) {
  const found = text.split('\n').find((candidate) => candidate.startsWith(beginning));
  assert.ok(found, `missing line: ${beginning}`);
  return found;
}

/** Tags that a Project knows how to handle: the bullets that start with a tag. */
const handled = (text) =>
  tags(
    section(text, 'Messages from the main Project')
      .split('\n')
      .map((candidate) => candidate.match(/^- `(\[[^\]]+\])`/)?.[1] ?? '')
      .join(' '),
  );

for (const [name, text] of Object.entries(files)) {
  test(`${name}: one setup message, then instructions that fit in a Project`, () => {
    const parts = text.split(SEPARATOR);
    assert.equal(parts.length, 2, 'the ===== line must appear exactly once');
    assert.match(parts[0], /^This message sets up this Project\. It comes from me/);
    assert.ok(parts[1].trim().length <= INSTRUCTIONS_MAX, `${parts[1].trim().length} characters`);
  });

  test(`${name}: no placeholder that Project settings refuses`, () => {
    // It refused <link>, probably read as an HTML tag (issue 19). Write (link) or LINK instead.
    assert.deepEqual(text.split(SEPARATOR)[1].match(/<[^<>\n]+>/g) ?? [], []);
  });

  test(`${name}: threads know their rules`, () => {
    section(text, 'If you are a thread');
    section(text, 'Never allowed');
  });
}

test('a dedicated Project handles every message the main Project sends', () => {
  assert.deepEqual(sorted(handled(dedicated)), sorted(tags(line(main, 'You send to a dedicated Project'))));
});

test('« Amélioration » handles every message the main Project sends', () => {
  assert.deepEqual(sorted(handled(improvement)), sorted(tags(line(main, 'You send to « Amélioration »'))));
});

test('the main Project knows every message it can receive', () => {
  const sent = [dedicated, improvement].flatMap((text) => [...tags(section(text, 'Messages you send to the main Project'))]);
  assert.deepEqual(sorted(new Set(sent)), sorted(tags(line(main, 'You receive'))));
});

test('the owner only ever talks to the main Project', () => {
  for (const [name, text] of Object.entries({ dedicated, improvement })) {
    assert.match(text, /I only talk to the main Project\. So never wait here for an answer/, name);
    assert.doesNotMatch(text, /ask me\b/i, name);
  }
  assert.match(main, /attach my message to those you send/);
});

test('the main Project speaks French with the owner, and English with everyone else', async () => {
  assert.match(section(main, 'Languages'), /You and I speak French\. Everything else is in English/);
  assert.match(section(main, 'How you write to me'), /^- In French/m);
  for (const [name, text] of Object.entries({ dedicated, improvement })) assert.match(text, /^Everything is in English/m, name);
  for (const task of ['follow-up.md', 'report.md']) assert.match(await read(task), /in French/, task);
});

test('no text uses a tag that nobody declares', async () => {
  const declared = new Set(['You send to a dedicated Project', 'You send to « Amélioration »', 'You receive'].flatMap((start) => [...tags(line(main, start))]));
  const [followUp, report] = await Promise.all(['follow-up.md', 'report.md'].map(read));
  for (const [name, text] of Object.entries({ ...files, followUp, report })) {
    assert.deepEqual([...tags(text)].filter((tag) => !declared.has(tag)), [], name);
  }
});

test('a message that is refused is never left where nobody reads it', async () => {
  for (const [name, text] of Object.entries({ dedicated, improvement })) {
    const sending = section(text, 'Messages you send to the main Project');
    assert.match(sending, /as an ordinary message, .+ attach no message or card of mine/, name);
    assert.match(sending, /if it is refused, send the same text once more that way/, name);
    assert.match(sending, /if it is refused again, have a thread leave it .+ whose title starts with the word in brackets/, name);
  }
  // What "follow-up" looks for must be what the gate and the agents really write.
  const [followUp, gate, settings] = await Promise.all(['follow-up.md', '../gate/decide.mjs', '../settings.json'].map(read));
  const status = followUp.match(/last `gate` status starts with "([^"]+)"/)?.[1];
  assert.ok(status && gate.includes(`setStatus('pending', \`${status} of `), status);
  assert.ok(followUp.includes(`issues written by \`${JSON.parse(settings).gate.agentsAccount}\``));
  assert.match(followUp, /whose title starts with one of the words in brackets that you receive/);
  assert.match(followUp, /not handled yet, a new commit of a pull request included/);
  // A card for a change of the tool never comes before its attack, and the task never stops before it has looked.
  for (const text of [followUp, section(improvement, 'If you are a thread')]) assert.match(text, /the line `Attacked commit:`/);
  assert.ok(followUp.indexOf('look on GitHub for what waits for me') < followUp.indexOf('suspend this task'));
});
