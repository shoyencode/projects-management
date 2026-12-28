// Last step of the gate, once it has checked the conditions itself: review by Claude, then the merge,
// unless the owner must approve first.

import { estApprouvee, ouvrirPr } from './pr.mjs';

function redigerAvis(avis, tour, max) {
  if (avis.verdict === 'ok') return `### Relecture : rien à corriger\n\n${avis.resume}`;
  const points = avis.problemes.map(
    ({ fichier, ligne, probleme, preuve, correction }, index) =>
      `${index + 1}. **\`${fichier}:${ligne}\`** : ${probleme}\n   - Preuve : ${preuve}\n   - Correction : ${correction}`,
  );
  return `### Relecture : à corriger (${tour} sur ${max})\n\n${points.join('\n')}`;
}

export async function decider(dossier, { github, relecteur, telecharger, fusionner, reglages, verification, depot, proprietaire, lien, cle }) {
  const { numero, sha, base, relecturesMax, cibles } = dossier;
  const sensible = [...dossier.sensible];
  const ici = `repos/${depot}`;
  const pr = github.api('GET', `${ici}/pulls/${numero}`);
  if (pr.state !== 'open' || pr.head.sha !== sha) return 'La PR a changé entre-temps : une autre vérification s’en occupe.';
  const { statut, publier, lireAvis } = ouvrirPr({ github, depot, numero, sha, lien, cle });
  if (verification !== 'success') return statut('failure', 'Conditions non remplies. Voir le contrôle « verifier » de la PR.');

  // 1. Review by Claude, once per commit.
  const reviews = github.api('GET', `${ici}/pulls/${numero}/reviews?per_page=100`);
  const precedents = lireAvis(reviews);
  let avis = precedents.find((precedent) => precedent.sha === sha && precedent.verdict);
  if (!avis) {
    const tour = precedents.filter(({ verdict }) => verdict === 'a-corriger').length + 1;
    if (tour > relecturesMax) {
      github.api('POST', `${ici}/issues/${numero}/labels`, { labels: ['bloqué'] });
      return statut('failure', `Bloquée : ${relecturesMax} relectures sans accord.`);
    }
    const mission = pr.body?.match(/^(?:closes|refs) #(\d+)/im)?.[1];
    const issue = mission && github.chercher(`${ici}/issues/${mission}`);
    const reponse = await relecteur(
      {
        ...(await telecharger(numero, sha)),
        mission: issue ? `# ${issue.title}\n\n${issue.body ?? ''}` : 'Aucune mission : mise à jour automatique des dépendances.',
        description: `# ${pr.title}\n\n${pr.body ?? ''}`,
      },
      reglages,
    );
    if (reponse.quota) return statut('pending', 'Quota Claude épuisé : la prochaine relance reprendra la relecture.');
    if (reponse.erreur) return statut('error', `Relecture impossible : ${reponse.erreur}`);
    avis = { verdict: reponse.verdict, sensible: reponse.sensible ? reponse.raison || 'données ou accès' : '', points: reponse.problemes.length };
    publier(redigerAvis(reponse, tour, relecturesMax), avis);
  }
  if (avis.verdict !== 'ok') return statut('failure', `À corriger : ${avis.points} point(s). Voir la PR.`);

  // 2. The owner's approval, when it is needed.
  if (avis.sensible) sensible.push(avis.sensible);
  if (sensible.length > 0 && !estApprouvee(reviews, proprietaire, sha)) return statut('pending', `À approuver par ${proprietaire} : ${sensible.join(' ; ')}`);

  // 3. Merge exactly what was checked. If main moved on meanwhile, check again on top of it.
  const mention = pr.body?.match(/^(?:closes|refs) #\d+/im)?.[0] ?? '';
  const lancer = (workflow, inputs) => github.api('POST', `${ici}/actions/workflows/${workflow}/dispatches`, { ref: 'main', inputs });
  if (!(await fusionner({ base, sha, message: `${pr.title} (#${numero})\n\n${mention}` }))) {
    lancer('porte.yml', { pr: String(numero) });
    return statut('pending', 'main a avancé : nouvelle vérification.');
  }
  statut('success', sensible.length > 0 ? 'Fusionnée, avec l’accord du propriétaire.' : 'Conditions remplies, relue, fusionnée.');
  for (const cible of cibles) lancer('deploiement.yml', { cible, pr: String(numero) });
  return 'Fusionnée.';
}
