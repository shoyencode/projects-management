// What a pull request must achieve, as the owner wrote it in conditions.json. Always read from main.

const positive = (value) => Number.isInteger(value) && value > 0;

/** Fails when the file is missing or unclear: no condition must never mean "everything is fine". */
export function readConditions(text) {
  let conditions;
  try {
    conditions = JSON.parse(text);
  } catch {
    throw new Error('conditions.json is missing or unreadable on main.');
  }
  const { commands, maxLines, maxReviews, autoMerge, machines = 1 } = conditions;
  if (!Array.isArray(commands) || commands.length === 0 || !commands.every((command) => typeof command === 'string' && command.trim())) {
    throw new Error('conditions.json: "commands" must hold at least one command.');
  }
  if (!positive(maxLines) || !positive(maxReviews) || typeof autoMerge !== 'boolean') {
    throw new Error('conditions.json: "maxLines" and "maxReviews" are numbers, "autoMerge" is true or false.');
  }
  // Each machine lists the tests by itself. Beyond one per device, a file that lists them differently could make some disappear.
  if (machines !== 1 && machines !== 2) throw new Error('conditions.json: "machines" is 1 or 2.');
  return { commands, maxLines, maxReviews, autoMerge, machines };
}
