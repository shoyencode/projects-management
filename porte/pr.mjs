// What both steps of the gate share: talking to a pull request, and remembering verdicts nobody else can write.

import { createHmac, timingSafeEqual } from 'node:crypto';

const ROBOT = 'github-actions[bot]';
const MARQUEUR = /<!-- porte: (\{.*?\}) ([0-9a-f]{64}|-) -->/;

const signer = (cle, sujet, json) => createHmac('sha256', cle).update(`${sujet}\n${json}`).digest('hex');

export function ouvrirPr({ github, depot, numero, sha, lien, cle }) {
  const ici = `repos/${depot}`;
  const sujet = `${depot}#${numero}`;
  return {
    /** Shown on the commit. It only informs: nobody can merge with it. */
    statut(state, description) {
      github.api('POST', `${ici}/statuses/${sha}`, { state, context: 'porte', description: description.slice(0, 140), target_url: lien });
      return description;
    },
    /** The text may come from a model that read untrusted code: it must not be able to write a marker of its own. */
    publier(body, donnees) {
      const json = JSON.stringify({ sha, ...donnees }).replace(/[<>]/g, '');
      const marque = `<!-- porte: ${json} ${cle ? signer(cle, sujet, json) : '-'} -->`;
      github.api('POST', `${ici}/pulls/${numero}/reviews`, { commit_id: sha, event: 'COMMENT', body: `${body.replaceAll('<!--', '&lt;!--')}\n\n${marque}` });
    },
    /**
     * Earlier verdicts. Any workflow of any branch can speak as "github-actions": only the signature proves
     * that a verdict comes from the gate, for this very pull request.
     */
    lireAvis(reviews) {
      return reviews
        .filter((review) => review.user?.login === ROBOT)
        .map((review) => review.body?.match(MARQUEUR))
        .filter((marque) => marque && (!cle || (marque[2].length === 64 && timingSafeEqual(Buffer.from(marque[2]), Buffer.from(signer(cle, sujet, marque[1]))))))
        .map(([, json]) => JSON.parse(json));
    },
  };
}

export function estApprouvee(reviews, proprietaire, sha) {
  const derniere = reviews.filter((review) => review.user?.login === proprietaire && review.state !== 'COMMENTED').at(-1);
  return derniere?.state === 'APPROVED' && derniere.commit_id === sha;
}
