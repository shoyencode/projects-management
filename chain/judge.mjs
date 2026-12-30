// Asks Claude what a change of this repository does, then says what the chain would decide. It can only add a wait.

import { copyTree } from '../gate/copy.mjs';
import { review } from '../gate/review.mjs';

export const SUBJECTS = {
  rights: 'keys and rights',
  checks: 'checks loosened',
  agreement: 'what counts as the agreement of the owner',
  data: 'data lost or leaked',
  release: 'first release',
  chain: 'the list itself',
};

const text = { type: 'string' };
const object = (properties) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });
const list = (properties) => ({ type: 'array', items: object(properties) });
const SCHEMA = object({
  subjects: object(Object.fromEntries(Object.keys(SUBJECTS).map((name) => [name, object({ answer: { type: 'string', enum: ['yes', 'no', 'doubt'] }, where: text, why: text })]))),
  cleared: list({ number: { type: 'integer' }, harmless: { type: 'boolean' }, why: text }),
  problems: list({ file: text, line: { type: 'integer' }, problem: text, proof: text, fix: text }),
  summary: text,
});

/** @returns {Promise<object>} the answer, or { quota } or { error }. */
export async function judge({ git, tree, diff, points, description }, settings, ask = review) {
  const mission = points.length > 0 ? points.map((point, index) => `${index + 1}. ${point}`).join('\n') : 'No line to clear.';
  const archive = await copyTree(git('rev-parse', '--path-format=absolute', '--git-common-dir').toString().trim(), tree);
  return ask({ archive, diff, mission, description }, settings, { prompt: new URL('judge.md', import.meta.url), schema: SCHEMA });
}

/** @returns {{ outcome: 'none' | 'fix' | 'wait' | 'alone', reasons: string[] }} none: nothing is decided without an answer. */
export function conclude({ waits, points }, answer) {
  if (answer.quota || answer.error) return { outcome: 'none', reasons: [answer.quota ? 'Claude quota used up' : answer.error] };
  const reasons = [...waits];
  for (const [name, label] of Object.entries(SUBJECTS)) {
    const found = answer.subjects?.[name];
    if (found?.answer !== 'no') reasons.push(`${label}: ${found ? `${found.answer}, ${found.where}: ${found.why}` : 'no answer'}`);
  }
  points.forEach((point, index) => {
    const found = (answer.cleared ?? []).filter(({ number }) => number === index + 1);
    if (found.length === 0 || found.some(({ harmless }) => harmless !== true)) reasons.push(`line not cleared, ${point}${found[0] ? `: ${found[0].why}` : ''}`);
  });
  if (answer.problems.length > 0) return { outcome: 'fix', reasons: [...answer.problems.map(({ file, line, problem, proof }) => `${file}:${line}: ${problem} Proof: ${proof}`), ...reasons] };
  return { outcome: reasons.length > 0 ? 'wait' : 'alone', reasons };
}
