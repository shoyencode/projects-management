// Cloudflare Workers for the application, D1 for its database. Both have a free plan.

import { spawnSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const API = 'https://api.cloudflare.com/client/v4';
const OUTPUT = '.cloudflare/output/v1/workers/default/worker.config.json';

const pause = (seconds) => new Promise((resolve) => setTimeout(resolve, seconds * 1000));

function run(command, env) {
  const { status } = spawnSync('npx', command, { stdio: 'inherit', env: { ...process.env, ...env } });
  if (status !== 0) throw new Error(`Failed: npx ${command.join(' ')}`);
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

  return {
    secrets: { CLOUDFLARE_API_TOKEN: env.CLOUDFLARE_API_TOKEN },
    variables: { CLOUDFLARE_ACCOUNT_ID: env.CLOUDFLARE_ACCOUNT_ID },
    address,

    async checkName(name) {
      const taken = (await api('GET', '/workers/scripts')).map(({ id }) => id).filter((id) => applications(name).includes(id));
      if (taken.length > 0) throw new Error(`An application named "${taken[0]}" is already online. Choose another name.`);
    },

    async deploy(name, target) {
      execute(['cf', 'build', '--mode', target]); // Runs the code of the project, so without any secret.
      const config = JSON.parse(await readFile(OUTPUT, 'utf8'));
      if (config.name !== application(name, target)) throw new Error(`cloudflare.config.ts builds "${config.name}" instead of "${application(name, target)}".`);

      // Before anything changes online: a value of the code would delete the secret of the same name, for good.
      const lost = (await secretsOf(config.name)).filter((secret) => config.env?.[secret] && config.env[secret].type !== 'secret');
      if (lost.length > 0) throw new Error(`cloudflare.config.ts would replace a secret of the dashboard: ${lost.join(', ')}. Rename it in the code, or delete the secret.`);

      // The database comes before the code that needs it.
      for (const [binding, value] of Object.entries(config.env ?? {})) {
        if (value.type !== 'd1') continue;
        const { uuid } = (await database(value.name)) ?? (await api('POST', '/d1/database', { name: value.name, primary_location_hint: 'weur' }));
        config.env[binding] = { type: 'd1', id: uuid };
        execute(['cf', 'd1', 'migrations', 'apply', uuid], credentials);
      }
      await writeFile(OUTPUT, JSON.stringify(config));
      // Entering a secret in the dashboard makes `cf` refuse any setting that differs. With --force the code wins, and secrets are kept.
      execute(['cf', 'deploy', '--prebuilt', '--no-provision', '--force'], credentials);

      const url = await address(name, target);
      for (let attempt = 1; ; attempt += 1) {
        const response = await fetch(`${url}/api/health`, { headers: { 'user-agent': 'agent-team' } }).catch(() => null);
        if (response?.ok) return url;
        // A brand new address takes a moment to exist.
        if (attempt === 18) throw new Error(`Deployed, but ${url}/api/health does not answer (${response?.status ?? 'no response'}).`);
        await wait(5);
      }
    },

    async backUp(name) {
      const files = [];
      for (const { uuid, name: id } of await databasesOf(name)) {
        let state = await api('POST', `/d1/database/${uuid}/export`, { output_format: 'polling' });
        for (let attempt = 1; state.status !== 'complete'; attempt += 1) {
          if (state.status === 'error' || attempt === 60) throw new Error(`Backup of ${id} impossible: ${state.error ?? 'it took too long'}`);
          await wait(2);
          state = await api('POST', `/d1/database/${uuid}/export`, { output_format: 'polling', current_bookmark: state.at_bookmark });
        }
        const file = join(tmpdir(), `${id}.sql`);
        const response = await fetch(state.result.signed_url);
        const content = response.ok ? await response.text() : '';
        if (!content.trim()) throw new Error(`Backup of ${id} impossible: the file is empty or refused (${response.status}).`);
        await writeFile(file, content);
        files.push(file);
      }
      return files;
    },

    async remove(name) {
      const online = (await api('GET', '/workers/scripts')).map(({ id }) => id);
      const removed = applications(name).filter((id) => online.includes(id));
      for (const id of removed) await api('DELETE', `/workers/scripts/${id}?force=true`);
      const databases = await databasesOf(name);
      for (const { uuid } of databases) await api('DELETE', `/d1/database/${uuid}`);
      return [...removed, ...databases.map((found) => found.name)];
    },
  };
}
