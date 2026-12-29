// Runs a shared workflow on this computer, one folder per job, to see what really happens in it. For tests only.
// It understands the few features that project-deploy.yml uses, and stops on anything else.

import { spawnSync } from 'node:child_process';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';

const TOOL = /^shoyencode\/projects-management\/([\w-]+)@stable$/;

/** The part of YAML that the workflows use: maps, lists of maps, plain values and "|" blocks. */
export function readYaml(text) {
  const lines = text.split('\n').filter((line) => !/^\s*#/.test(line));
  let at = 0;
  const indent = (line) => line.search(/\S/);
  const skipBlank = () => { while (at < lines.length && !lines[at].trim()) at += 1; };
  const plain = (value) => (/^'.*'$|^".*"$/.test(value) ? value.slice(1, -1) : value.replace(/\s+#.*$/, ''));

  function block(parent, folded) {
    const found = [];
    while (at < lines.length && (!lines[at].trim() || indent(lines[at]) > parent)) found.push(lines[at++]);
    const margin = Math.min(...found.filter((line) => line.trim()).map(indent));
    return found.map((line) => line.slice(margin)).join(folded ? ' ' : '\n').trim();
  }
  function node(level) {
    const list = lines[at].trim().startsWith('- ');
    const result = list ? [] : {};
    for (skipBlank(); at < lines.length && indent(lines[at]) === level; skipBlank()) {
      if (list) {
        lines[at] = lines[at].replace('- ', '  ');
        result.push(node(indent(lines[at])));
        continue;
      }
      const [, key, value] = lines[at].match(/^\s*([\w-]+):\s*(.*)$/) ?? [];
      if (!key) throw new Error(`Line not understood: ${lines[at]}`);
      at += 1;
      if (/^[|>]-?$/.test(value)) result[key] = block(level, value.startsWith('>'));
      else if (value && !value.startsWith('#')) result[key] = plain(value);
      else {
        skipBlank();
        result[key] = at < lines.length && indent(lines[at]) > level ? node(indent(lines[at])) : '';
      }
    }
    return result;
  }
  skipBlank();
  return node(0);
}

/**
 * @param {object} options  file: the workflow. tool: copy of this repository. project: its Git folder. root: work folder.
 *   context: github, inputs, vars and secrets. env: what every command receives.
 * @returns results of the jobs: "success", "failure" or "skipped".
 */
export async function runWorkflow({ file, tool, project, root, context, env }) {
  const { jobs } = readYaml(await readFile(file, 'utf8'));
  const results = {};
  const outputs = {};
  const artifacts = join(root, 'artifacts');

  for (const [name, job] of Object.entries(jobs)) {
    const needed = [job.needs ?? []].flat().flatMap((names) => names.replace(/[[\]\s]/g, '').split(',')).filter(Boolean);
    const scope = { ...context, needs: Object.fromEntries(needed.map((id) => [id, { result: results[id], outputs: outputs[id] }])), steps: {}, runner: { temp: join(root, name, 'temp') } };
    let failed = needed.some((id) => results[id] === 'failure');
    let blocked = needed.some((id) => results[id] !== 'success');

    const evaluate = (expression) => {
      const status = { success: () => !blocked, failure: () => failed, always: () => true };
      // Reading a missing value gives an empty one, as in GitHub Actions.
      const soft = (value) => (value && typeof value === 'object' ? new Proxy(value, { get: (object, key) => soft(object[key] ?? (key in object ? '' : {})), has: () => true }) : value);
      const names = { ...status, ...Object.fromEntries(Object.entries(scope).map(([key, value]) => [key, soft(value)])) };
      const value = new Function(...Object.keys(names), `return (${expression});`)(...Object.values(names));
      return value && typeof value === 'object' ? '' : value;
    };
    const fill = (value) => String(value).replace(/\$\{\{(.*?)\}\}/g, (_, expression) => evaluate(expression) ?? '');
    const fillAll = (values) => Object.fromEntries(Object.entries(values || {}).map(([key, value]) => [key, fill(value)]));
    const wanted = (condition) => {
      const expression = String(condition ?? 'success()').replace(/^\$\{\{|\}\}$/g, '');
      return evaluate(/\b(success|failure|always)\(/.test(expression) ? expression : `success() && (${expression})`);
    };

    if (!wanted(job.if)) {
      results[name] = 'skipped';
      continue;
    }
    failed = false;
    blocked = false;
    const workspace = join(root, name, 'workspace');
    await mkdir(workspace, { recursive: true });
    await mkdir(scope.runner.temp, { recursive: true });
    const base = { ...env, JOB: name, GITHUB_WORKSPACE: workspace, RUNNER_TEMP: scope.runner.temp, GITHUB_REPOSITORY: context.github.repository, GITHUB_SHA: context.github.sha };

    async function command(run, extra, cwd = workspace) {
      const output = join(root, name, `output-${Math.random()}`);
      await writeFile(output, '');
      const { status, stdout, stderr } = spawnSync('bash', ['-e', '-c', run], { cwd, encoding: 'utf8', env: { ...base, ...fillAll(job.env), ...extra, GITHUB_OUTPUT: output } });
      if (status !== 0) throw new Error(`${name}: ${stdout}${stderr}`);
      return Object.fromEntries((await readFile(output, 'utf8')).split('\n').filter(Boolean).map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));
    }
    async function step({ uses, run, with: input, env: own }) {
      const given = fillAll(input);
      if (run) return command(run, fillAll(own));
      const [action] = uses.split('@');
      const folder = uses.match(TOOL)?.[1];
      if (folder) {
        const definition = readYaml(await readFile(join(tool, folder, 'action.yml'), 'utf8'));
        const inner = {};
        for (const part of definition.runs.steps) inner[part.id] = { outputs: await command(part.run, { ...fillAll(own), GITHUB_ACTION_PATH: join(tool, folder) }) };
        return Object.fromEntries(Object.entries(definition.outputs ?? {}).map(([key, { value }]) => {
          const [, id, output] = value.match(/steps\.([\w-]+)\.outputs\.([\w-]+)/);
          return [key, inner[id].outputs[output] ?? ''];
        }));
      }
      if (action === 'actions/setup-node') return {};
      if (action === 'actions/checkout') return command(`git clone --quiet "${project}" "${join(workspace, given.path ?? '')}"`);
      if (action === 'actions/upload-artifact') {
        const hidden = given['include-hidden-files'] === 'true';
        const from = resolve(workspace, given.path);
        await cp(from, join(artifacts, given.name), { recursive: true, filter: (path) => hidden || path === from || !basename(path).startsWith('.') });
        return {};
      }
      if (action === 'actions/download-artifact') return cp(join(artifacts, given.name), resolve(workspace, given.path), { recursive: true });
      throw new Error(`Action not understood: ${uses}`);
    }

    const errors = [];
    for (const each of job.steps) {
      if (!wanted(each.if)) continue;
      try {
        const produced = await step(each);
        if (each.id) scope.steps[each.id] = { outputs: produced ?? {} };
      } catch (error) {
        errors.push(error.message);
        failed = true;
        blocked = true;
      }
    }
    results[name] = failed ? 'failure' : 'success';
    if (failed) results.errors = [...(results.errors ?? []), ...errors];
    outputs[name] = fillAll(job.outputs);
  }
  return results;
}
