// What a pull request must achieve, as the owner wrote it in conditions.json. Always read from main.

const entier = (value) => Number.isInteger(value) && value > 0;

/** Fails when the file is missing or unclear: no condition must never mean "everything is fine". */
export function lireConditions(text) {
  let conditions;
  try {
    conditions = JSON.parse(text);
  } catch {
    throw new Error('conditions.json est absent ou illisible sur main.');
  }
  const { commandes, lignesMax, relecturesMax, fusionAuto } = conditions;
  if (!Array.isArray(commandes) || commandes.length === 0 || !commandes.every((commande) => typeof commande === 'string' && commande.trim())) {
    throw new Error('conditions.json : « commandes » doit contenir au moins une commande.');
  }
  if (!entier(lignesMax) || !entier(relecturesMax) || typeof fusionAuto !== 'boolean') {
    throw new Error('conditions.json : « lignesMax » et « relecturesMax » sont des nombres, « fusionAuto » vaut true ou false.');
  }
  return { commandes, lignesMax, relecturesMax, fusionAuto };
}
