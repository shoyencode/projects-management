// Cloudflare Workers for the application, D1 for its database. Both have a free plan.

import { spawnSync } from 'node:child_process';
import { cp, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readBuild } from './cloudflare-build.mjs';

const API = 'https://api.cloudflare.com/client/v4';
const OUTPUT = '.cloudflare/output/v1';
const TOOL = fileURLToPath(new URL('node_modules/.bin/cf', import.meta.url));

const pause = (seconds) => new Promise((resolve) => setTimeout(resolve, seconds * 1000));

/** With the credentials, only the tool's own version of `cf` runs, never the one of a project. */
function run(command, credentials, folder) {
  const [file, ...args] = credentials ? [TOOL, ...command.slice(1)] : ['npx', ...command];
  const { status, error } = spawnSync(file, args, { stdio: 'inherit', cwd: folder, env: { ...process.env, ...credentials } });
  if (error || status !== 0) throw new Error(`Failed: ${command.join(' ')}${error ? ` (${error.message})` : ''}`);
}

export function create(env, { fetch = globalThis.fetch, execute = run, wait = pause } = {}) {
  const account = `/accounts/${env.CLOUDFLARE_ACCOUNT_ID}`;
  const credentials = { CLOUDFLARE_API_TOKEN: env.CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID: env.CLOUDFLARE_ACCOUNT_ID };

  async function api(method, path, body) {
    const response = await fetch(`${API}${account}${path}`, {
      method,
      headers: { authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}`, 'content-type': 'application/json' },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    const { success, result, errors } = await response.json();
    if (!success) throw new Error(`Cloudflare, ${method} ${path}: ${errors?.map(({ message }) => message).join(', ') || response.status}`);
    return result;
  }

  const application = (name, target) => (target === 'production' ? name : `${name}-${target}`);
  const applications = (name) => ['staging', 'production'].map((target) => application(name, target));
  const database = async (name) => (await api('GET', `/d1/database?name=${encodeURIComponent(name)}`)).find((found) => found.name === name);

  /** Names of the secrets entered in the dashboard. Their values cannot be read. */
  async function secretsOf(id) {
    const online = (await api('GET', '/workers/scripts')).some((script) => script.id === id);
    return online ? (await api('GET', `/workers/scripts/${id}/secrets`)).map((secret) => secret.name) : [];
  }

  /** Databases of a project, named as in its cloudflare.config.ts. */
  const databasesOf = async (name) => (await Promise.all(applications(name).map((id) => database(`${id}-db`)))).filter(Boolean);

  async function address(name, target) {
    const { subdomain } = await api('GET', '/workers/subdomain');
    return `https://${application(name, target)}.${subdomain}.workers.dev`;
  }

  /**
   * Fails only when Cloudflare says that the earlier versions are still reachable. Without a clear answer, returns a warning:
   * the application is online, and a passing trouble at Cloudflare must not make a deployment fail.
   */
  async function checkEarlierVersions(id) {
    let reachable;
    let trouble = 'the answer does not say';
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      if (attempt > 1) await wait(5);
      try {
        const state = (await api('GET', `/workers/workers/${id}`))?.subdomain?.previews_enabled;
        reachable = state ?? reachable;
        if (state !== true) break; // Off, or an answer that will not change by asking again.
      } catch (error) {
        trouble = error.message;
      }
    }
    if (reachable === false) return undefined;
    if (reachable) throw new Error(`Deployed, but the earlier versions of "${id}" are still reachable: Cloudflare kept its preview addresses on.`);
    const warning = 'Cloudflare did not confirm that the earlier versions are out of reach.';
    console.log(`::warning::${warning} Reason: ${trouble.replace(/\s+/g, ' ')}`);
    return warning;
  }

  return {
    secrets: { CLOUDFLARE_API_TOKEN: env.CLOUDFLARE_API_TOKEN },
    variables: { CLOUDFLARE_ACCOUNT_ID: env.CLOUDFLARE_ACCOUNT_ID },
    address,
    undoRemoval: 'For 7 days, Cloudflare can bring a deleted database back with its id: https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/undelete/',

    async checkName(name) {
      const taken = (await api('GET', '/workers/scripts')).map(({ id }) => id).filter((id) => applications(name).includes(id));
      if (taken.length > 0) throw new Error(`An application named "${taken[0]}" is already online. Choose another name.`);
    },

    /** Runs the code of the project, so never beside a secret. */
    async build(target) {
      execute(['cf', 'build', '--mode', target]);
      return OUTPUT;
    },

    async deploy(name, target, { build, migrations }) {
      const config = await readBuild(build, application(name, target), target);
      // Without it, any file of the server can fetch every secret by itself. docs/DESIGN.md says what it does not stop.
      config.compatibilityFlags = [...new Set([...(config.compatibilityFlags ?? []), 'disallow_importable_env'])];
      // Otherwise Cloudflare gives every version a public address, where a flaw fixed since still works on the current data.
      config.previewUrls = false;
      // `cf` runs the cloudflare.config.ts of the current folder, with the token: work in a folder that only holds the build.
      const folder = await mkdtemp(join(tmpdir(), 'deploy-'));
      const output = join(folder, OUTPUT);
      await cp(build, output, { recursive: true });

      // Before anything changes online: a value of the code would delete the secret of the same name, for good.
      const lost = (await secretsOf(config.name)).filter((secret) => config.env?.[secret] && config.env[secret].type !== 'secret');
      if (lost.length > 0) throw new Error(`cloudflare.config.ts would replace a secret of the dashboard: ${lost.join(', ')}. Rename it in the code, or delete the secret.`);

      // The database comes before the code that needs it.
      for (const [binding, value] of Object.entries(config.env ?? {})) {
        if (value.type !== 'd1') continue;
        const { uuid } = (await database(value.name)) ?? (await api('POST', '/d1/database', { name: value.name, primary_location_hint: 'weur' }));
        config.env[binding] = { type: 'd1', id: uuid };
        execute(['cf', 'd1', 'migrations', 'apply', uuid, '--dir', migrations], credentials, folder);
      }
      await writeFile(join(output, 'workers/default/worker.config.json'), JSON.stringify(config));
      // Entering a secret in the dashboard makes `cf` refuse any setting that differs. With --force the code wins, and secrets are kept.
      execute(['cf', 'deploy', '--prebuilt', '--no-provision', '--force'], credentials, folder);

      const url = await address(name, target);
      for (let attempt = 1; ; attempt += 1) {
        const response = await fetch(`${url}/api/health`, { headers: { 'user-agent': 'agent-team' } }).catch(() => null);
        if (response?.ok) break;
        // A brand new address takes a moment to exist.
        if (attempt === 18) throw new Error(`Deployed, but ${url}/api/health does not answer (${response?.status ?? 'no response'}).`);
        await wait(5);
      }
      return { url, warning: await checkEarlierVersions(config.name) };
    },

    async remove(name) {
      const online = (await api('GET', '/workers/scripts')).map(({ id }) => id);
      const removed = applications(name).filter((id) => online.includes(id));
      for (const id of removed) await api('DELETE', `/workers/scripts/${id}?force=true`);
      const databases = await databasesOf(name);
      const deleted = databases.map(({ name: id, uuid }) => `${id} (id ${uuid})`);
      // Without its id, Cloudflare cannot bring a database back: keep it in the log, even if a deletion fails halfway.
      if (deleted.length > 0) console.log(`Databases to delete: ${deleted.join(', ')}`);
      for (const { uuid } of databases) await api('DELETE', `/d1/database/${uuid}`);
      return [...removed, ...deleted];
    },
  };
}
