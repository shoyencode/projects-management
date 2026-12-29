// What a build may ask of Cloudflare. The build ran the code of the project, so nothing in it can be trusted:
// whatever is not listed here is refused. Every field of this list only concerns the application itself.

import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

const text = (value) => typeof value === 'string';
const number = (value) => typeof value === 'number';
const flag = (value) => typeof value === 'boolean';
const texts = (value) => Array.isArray(value) && value.every(text);
const anything = () => true;
const inside = (path) => text(path) && !path.startsWith('/') && !path.split(/[/\\]/).includes('..');
const samples = { enabled: flag, headSamplingRate: number, persist: flag };

const BINDINGS = {
  assets: {},
  json: { value: anything },
  secret: {},
  text: { value: text },
  'version-metadata': {},
};

const root = (target) => ({
  producer: { name: text, version: text },
  buildContext: { isPreview: (value) => value === false, mode: (value) => value === target },
});

const worker = (id) => ({
  name: (value) => value === id,
  compatibilityDate: text,
  compatibilityFlags: (value) => texts(value) && !value.includes('allow_importable_env'), // The opposite of what the deployment adds.
  assets: { htmlHandling: text, notFoundHandling: text, basePath: text, runWorkerFirst: (value) => flag(value) || texts(value) },
  // Scheduled tasks only. The other triggers take over an address or the messages of a queue, which can belong to another project.
  triggers: (value, path) => {
    if (!Array.isArray(value)) throw refusal(path, value);
    for (const trigger of value) {
      if (trigger?.type !== 'scheduled') throw refusal(path, trigger);
      check(trigger, { type: text, schedule: text }, path);
    }
    return true;
  },
  previewUrls: (value) => value === false, // The opposite of what the deployment sets.
  limits: { cpuMs: number, subrequests: number },
  observability: { enabled: flag, headSamplingRate: number, redactQueryString: flag, issues: { enabled: flag }, logs: { ...samples, invocationLogs: flag }, traces: samples },
  env: (value, path) => {
    for (const [name, binding] of entries(value, path)) {
      const type = binding?.type;
      // The databases of a project are the ones that backing up and deleting it look for.
      const fields = type === 'd1' ? { name: (database) => database === `${id}-db` } : Object.hasOwn(BINDINGS, type) && BINDINGS[type];
      if (!fields) throw refusal(`${path}.${name}`, binding);
      if (type === 'd1' && !binding.name) throw refusal(`${path}.${name}`, binding);
      check(binding, { type: text, ...fields }, `${path}.${name}`);
    }
    return true;
  },
  manifest: {
    type: text,
    mainModule: inside,
    modules: (value, path) => {
      for (const [name, module] of entries(value, path)) {
        if (!inside(name)) throw refusal(path, name);
        check(module, { type: text }, `${path}.${name}`);
      }
      return true;
    },
  },
});

const refusal = (path, value) => new Error(`The build asks for something that is not allowed, ${path}: ${JSON.stringify(value)?.slice(0, 200)}. See hosting/cloudflare-build.mjs of projects-management.`);

function entries(value, path) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw refusal(path, value);
  return Object.entries(value);
}

function check(value, allowed, path) {
  if (typeof allowed === 'function') {
    if (!allowed(value, path)) throw refusal(path, value);
    return;
  }
  for (const [key, inner] of entries(value, path)) {
    if (!Object.hasOwn(allowed, key)) throw refusal(`${path}.${key}`, inner);
    check(inner, allowed[key], `${path}.${key}`);
  }
}

async function onlyHolds(folder, names) {
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    if (!names.includes(entry.name)) throw refusal('file', entry.name);
  }
}

/**
 * @param {string} folder  Build Output Specification, version 1. @param {string} id  name of the application online.
 * @returns the configuration of the application, once every file and every field has been checked.
 */
export async function readBuild(folder, id, target) {
  await onlyHolds(folder, ['config.json', 'workers']);
  await onlyHolds(join(folder, 'workers'), ['default']);
  await onlyHolds(join(folder, 'workers/default'), ['worker.config.json', 'bundle', 'assets']);
  // A link would make the deployment read a file of its own machine.
  for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() && !entry.isDirectory()) throw refusal('file', entry.name);
  }
  const read = async (path) => JSON.parse(await readFile(join(folder, path), 'utf8'));
  check(await read('config.json'), root(target), 'config');
  const config = await read('workers/default/worker.config.json');
  // Said apart, because it is a mistake that a project can make in good faith.
  if (config.name !== id) throw new Error(`cloudflare.config.ts builds "${config.name}" instead of "${id}".`);
  check(config, worker(id), 'worker');
  return config;
}
