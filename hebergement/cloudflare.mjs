// Cloudflare Workers for the application, D1 for its database. Both have a free plan.

import { spawnSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const API = 'https://api.cloudflare.com/client/v4';
const SORTIE = '.cloudflare/output/v1/workers/default/worker.config.json';

const pause = (seconds) => new Promise((resolve) => setTimeout(resolve, seconds * 1000));

function lancer(command, env) {
  const { status } = spawnSync('npx', command, { stdio: 'inherit', env: { ...process.env, ...env } });
  if (status !== 0) throw new Error(`Échec de : npx ${command.join(' ')}`);
}

export function creer(env, { fetch = globalThis.fetch, executer = lancer, attendre = pause } = {}) {
  const compte = `/accounts/${env.CLOUDFLARE_ACCOUNT_ID}`;
  const connexion = { CLOUDFLARE_API_TOKEN: env.CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID: env.CLOUDFLARE_ACCOUNT_ID };

  async function api(method, path, body) {
    const response = await fetch(`${API}${compte}${path}`, {
      method,
      headers: { authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}`, 'content-type': 'application/json' },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    const { success, result, errors } = await response.json();
    if (!success) throw new Error(`Cloudflare, ${method} ${path} : ${errors?.map(({ message }) => message).join(', ') || response.status}`);
    return result;
  }

  const application = (nom, cible) => (cible === 'production' ? nom : `${nom}-${cible}`);
  const applications = (nom) => ['preprod', 'production'].map((cible) => application(nom, cible));
  const base = async (name) => (await api('GET', `/d1/database?name=${encodeURIComponent(name)}`)).find((found) => found.name === name);

  /** Databases of a project, named as in its cloudflare.config.ts. */
  const basesDuProjet = async (nom) => (await Promise.all(applications(nom).map((name) => base(`${name}-db`)))).filter(Boolean);

  async function adresse(nom, cible) {
    const { subdomain } = await api('GET', '/workers/subdomain');
    return `https://${application(nom, cible)}.${subdomain}.workers.dev`;
  }

  return {
    secrets: { CLOUDFLARE_API_TOKEN: env.CLOUDFLARE_API_TOKEN },
    variables: { CLOUDFLARE_ACCOUNT_ID: env.CLOUDFLARE_ACCOUNT_ID },
    adresse,

    async verifierNom(nom) {
      const pris = (await api('GET', '/workers/scripts')).map(({ id }) => id).filter((id) => applications(nom).includes(id));
      if (pris.length > 0) throw new Error(`Une application en ligne s'appelle déjà « ${pris[0]} ». Choisis un autre nom.`);
    },

    async deployer(nom, cible) {
      executer(['cf', 'build', '--mode', cible]); // Runs the code of the project, so without any secret.
      const config = JSON.parse(await readFile(SORTIE, 'utf8'));
      if (config.name !== application(nom, cible)) throw new Error(`cloudflare.config.ts prépare « ${config.name} » au lieu de « ${application(nom, cible)} ».`);

      // The database comes before the code that needs it.
      for (const [liaison, valeur] of Object.entries(config.env ?? {})) {
        if (valeur.type !== 'd1') continue;
        const { uuid } = (await base(valeur.name)) ?? (await api('POST', '/d1/database', { name: valeur.name, primary_location_hint: 'weur' }));
        config.env[liaison] = { type: 'd1', id: uuid };
        executer(['cf', 'd1', 'migrations', 'apply', uuid], connexion);
      }
      await writeFile(SORTIE, JSON.stringify(config));
      executer(['cf', 'deploy', '--prebuilt', '--no-provision'], connexion);

      const url = await adresse(nom, cible);
      for (let essai = 1; ; essai += 1) {
        const reponse = await fetch(`${url}/api/sante`, { headers: { 'user-agent': 'equipe-agents' } }).catch(() => null);
        if (reponse?.ok) return url;
        // A brand new address takes a moment to exist.
        if (essai === 18) throw new Error(`Déployé, mais ${url}/api/sante ne répond pas (${reponse?.status ?? 'aucune réponse'}).`);
        await attendre(5);
      }
    },

    async sauvegarder(nom) {
      const fichiers = [];
      for (const { uuid, name } of await basesDuProjet(nom)) {
        let etat = await api('POST', `/d1/database/${uuid}/export`, { output_format: 'polling' });
        for (let essai = 1; etat.status !== 'complete'; essai += 1) {
          if (etat.status === 'error' || essai === 60) throw new Error(`Sauvegarde de ${name} impossible : ${etat.error ?? 'trop longue'}`);
          await attendre(2);
          etat = await api('POST', `/d1/database/${uuid}/export`, { output_format: 'polling', current_bookmark: etat.at_bookmark });
        }
        const fichier = join(tmpdir(), `${name}.sql`);
        const export_ = await fetch(etat.result.signed_url);
        const contenu = export_.ok ? await export_.text() : '';
        if (!contenu.trim()) throw new Error(`Sauvegarde de ${name} impossible : fichier vide ou refusé (${export_.status}).`);
        await writeFile(fichier, contenu);
        fichiers.push(fichier);
      }
      return fichiers;
    },

    async supprimer(nom) {
      const enLigne = (await api('GET', '/workers/scripts')).map(({ id }) => id);
      const supprimees = applications(nom).filter((id) => enLigne.includes(id));
      for (const id of supprimees) await api('DELETE', `/workers/scripts/${id}?force=true`);
      const bases = await basesDuProjet(nom);
      for (const { uuid } of bases) await api('DELETE', `/d1/database/${uuid}`);
      return [...supprimees, ...bases.map(({ name }) => name)];
    },
  };
}
