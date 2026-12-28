#!/usr/bin/env node
// Entry point of the factory: reads the GitHub event, does the work, and answers in the issue.

import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { choisirHebergeur } from '../hebergement/index.mjs';
import { creerRepo } from './creer-repo.mjs';
import { ETATS, changerEtat, supprimerApplication } from './etat-projet.mjs';
import { connexion } from './github.mjs';

const MARQUEUR = /<!-- usine: (\{.*?\}) -->/;

/** Reads "Name : value" lines, whatever the Markdown around them. */
export function lireDemande(body) {
  const champ = (name) => body.match(new RegExp(`^[\\s>*-]*${name}[\\s*]*:[\\s*]*(.+?)\\s*$`, 'im'))?.[1];
  const fiche = champ('Fiche')?.match(/(?:#|\/issues\/)(\d+)/)?.[1];
  const nom = champ('Nom')?.replaceAll('`', '');
  // The description lands in HTML and in React code.
  const description = champ('Description')?.replace(/[<>{}"`&\\]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!fiche) throw new Error('Il manque la ligne « Fiche : #numéro ».');
  if (!nom || !/^[a-z][a-z0-9-]{1,38}[a-z0-9]$/.test(nom)) {
    throw new Error('Il manque la ligne « Nom : … », avec 3 à 40 lettres minuscules, chiffres ou tirets.');
  }
  if (!description || description.length > 200) throw new Error('Il manque la ligne « Description : … », en 200 caractères au plus.');
  return { fiche: Number(fiche), nom, description };
}

export function lireGrandesLignes(body) {
  return (body.match(/^#+ .*grandes lignes.*\n([\s\S]*?)(?=^#+ |$(?![\s\S]))/im)?.[1] ?? body).trim();
}

/** The factory only trusts its own comments to know which repository belongs to a sheet. */
export function lireRepo(comments) {
  return comments
    .filter((comment) => comment.user.login === 'github-actions[bot]')
    .map((comment) => comment.body.match(MARQUEUR)?.[1])
    .filter(Boolean)
    .map((json) => JSON.parse(json).repo)
    .at(-1);
}

export async function traiter(event, outils, contexte) {
  const { issue, label } = event;
  const { local } = outils; // GitHub, limited to this repository.
  const ici = `repos/${contexte.depot}`;
  const commenter = (number, body) => local.api('POST', `${ici}/issues/${number}/comments`, { body });

  if (label.name === 'nouveau-repo') {
    const demande = lireDemande(issue.body ?? '');
    const fiche = local.api('GET', `${ici}/issues/${demande.fiche}`);
    if (!fiche.labels.some(({ name }) => name === 'projet')) throw new Error(`L'issue #${demande.fiche} n'est pas une fiche de projet.`);
    const { repo, preprod } = await creerRepo(outils, {
      ...contexte.creation,
      ...demande,
      lienFiche: `https://github.com/${contexte.depot}/issues/${demande.fiche}`,
      grandesLignes: lireGrandesLignes(fiche.body ?? ''),
    });
    commenter(demande.fiche, `Repo du projet : https://github.com/${repo}\nPréproduction : ${preprod}\n\n<!-- usine: ${JSON.stringify({ repo })} -->`);
    commenter(issue.number, `Repo prêt : \`${repo}\`\nPréproduction : ${preprod} (en ligne dans quelques minutes)`);
    local.api('PATCH', `${ici}/issues/${issue.number}`, { state: 'closed' });
    return;
  }

  if (!issue.labels.some(({ name }) => name === 'projet')) return;
  const repo = lireRepo(local.api('GET', `${ici}/issues/${issue.number}/comments?per_page=100`));
  if (!repo) return; // A project without a repository: nothing to do here.
  if (ETATS.includes(label.name)) {
    commenter(issue.number, await changerEtat(outils, { repo, etat: label.name, date: contexte.date }));
  }
  if (label.name === 'supprimer-application') {
    if (event.sender.login !== contexte.creation.proprietaire) throw new Error('Seul le propriétaire peut demander cette suppression.');
    commenter(issue.number, await supprimerApplication(outils, { repo, date: contexte.date }));
  }
}

async function main() {
  const { env } = process;
  const event = JSON.parse(await readFile(env.GITHUB_EVENT_PATH, 'utf8'));
  const reglages = JSON.parse(await readFile(new URL('../reglages.json', import.meta.url), 'utf8'));
  const local = connexion(env.GITHUB_TOKEN);
  const hebergeur = choisirHebergeur(reglages.hebergeur, env);
  const contexte = {
    depot: env.GITHUB_REPOSITORY,
    date: new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-'),
    creation: {
      proprietaire: env.GITHUB_REPOSITORY_OWNER,
      compteAgents: env.COMPTE_AGENTS,
      variables: { ETAT: 'actif', ...hebergeur.variables },
      secrets: {
        porte: { CLAUDE_CODE_OAUTH_TOKEN: env.CLAUDE_CODE_OAUTH_TOKEN },
        preprod: hebergeur.secrets,
        production: hebergeur.secrets,
      },
    },
  };
  try {
    await traiter(event, { local, github: connexion(env.JETON_USINE), agents: connexion(env.JETON_AGENTS), hebergeur }, contexte);
  } catch (error) {
    const message = `L'usine n'a pas pu terminer.\n\n> ${error.message.replaceAll('\n', '\n> ')}\n\nPour réessayer après correction : retire l'étiquette « ${event.label.name} », puis remets-la.`;
    local.api('POST', `repos/${contexte.depot}/issues/${event.issue.number}/comments`, { body: message });
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
