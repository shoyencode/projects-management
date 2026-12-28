// The Projects only talk to each other through short tagged messages such as [PAUSE].
// These tests check that both sides know the same tags, and that each text fits in a Project.

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const SEPARATOR = '\n=====\n';
const INSTRUCTIONS_MAX = 16_000; // Limit of "Project instructions" in Claude Code Projects.

const read = (name) => readFile(new URL(name, import.meta.url), 'utf8').then((text) => text.replaceAll('\r\n', '\n'));
const [principal, reserve, amelioration] = await Promise.all(
  ['principal.md', 'reserve.md', 'amelioration.md'].map(read),
);
const files = { principal, reserve, amelioration };

const tags = (text) => new Set(text.match(/\[[A-ZÀ-Ý][A-ZÀ-Ý ]+\]/g) ?? []);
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
    section(text, 'Messages du Projet principal')
      .split('\n')
      .map((candidate) => candidate.match(/^- `(\[[^\]]+\])`/)?.[1] ?? '')
      .join(' '),
  );

for (const [name, text] of Object.entries(files)) {
  test(`${name}: one setup message, then instructions that fit in a Project`, () => {
    const parts = text.split(SEPARATOR);
    assert.equal(parts.length, 2, 'the ===== line must appear exactly once');
    assert.match(parts[0], /^Ce message configure ce Projet\. Il vient de moi/);
    assert.ok(parts[1].trim().length <= INSTRUCTIONS_MAX, `${parts[1].trim().length} characters`);
  });

  test(`${name}: threads know their rules`, () => {
    section(text, 'Si tu es un fil');
    section(text, 'Toujours interdit');
  });
}

test('a dedicated Project handles every message the main Project sends', () => {
  assert.deepEqual(sorted(handled(reserve)), sorted(tags(line(principal, 'Tu envoies à un Projet dédié'))));
});

test('« Amélioration » handles every message the main Project sends', () => {
  assert.deepEqual(sorted(handled(amelioration)), sorted(tags(line(principal, 'Tu envoies à « Amélioration »'))));
});

test('the main Project knows every message it can receive', () => {
  const sent = [reserve, amelioration].flatMap((text) => [...tags(section(text, 'Messages que tu envoies au Projet principal'))]);
  assert.deepEqual(sorted(new Set(sent)), sorted(tags(line(principal, 'Tu reçois'))));
});

test('the owner only ever talks to the main Project', () => {
  for (const [name, text] of Object.entries({ reserve, amelioration })) {
    assert.match(text, /Je ne parle qu'au Projet principal\. N'attends donc jamais une réponse/, name);
    assert.doesNotMatch(text, /directement ici|demande-moi/i, name);
  }
  assert.match(principal, /joins mon message à ceux que tu envoies/);
});

test('no text uses a tag that nobody declares', async () => {
  const declared = new Set(['Tu envoies à un Projet dédié', 'Tu envoies à « Amélioration »', 'Tu reçois'].flatMap((start) => [...tags(line(principal, start))]));
  const [relance, bilan] = await Promise.all(['relance.md', 'bilan.md'].map(read));
  for (const [name, text] of Object.entries({ ...files, relance, bilan })) {
    assert.deepEqual([...tags(text)].filter((tag) => !declared.has(tag)), [], name);
  }
});
