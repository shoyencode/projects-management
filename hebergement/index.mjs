// Hosts are interchangeable: each one is a file of this folder that offers the same operations.
//   secrets, variables        what the repository of a project needs to deploy
//   verifierNom(nom)          fails when an application of that name already exists
//   adresse(nom, cible)       public address of the application
//   deployer(nom, cible)      puts the current folder online, and returns its address
//   sauvegarder(nom)          exports the databases, and returns the paths of the files
//   supprimer(nom)            deletes the applications and their databases

import * as cloudflare from './cloudflare.mjs';

const HEBERGEURS = { cloudflare };

export function choisirHebergeur(nom, env) {
  if (!HEBERGEURS[nom]) throw new Error(`Hébergeur inconnu : ${nom}`);
  return HEBERGEURS[nom].creer(env);
}
