// GitHub through its own command line tool, which handles sign-in and the encryption of secrets.

import { spawnSync } from 'node:child_process';

export function connect(token) {
  function gh(args, input) {
    const { status, stdout, stderr, error } = spawnSync('gh', args, {
      encoding: 'utf8',
      input, // A secret goes through stdin, never on the command line.
      env: token ? { ...process.env, GH_TOKEN: token } : process.env,
      maxBuffer: 64 * 1024 * 1024,
    });
    if (error) throw error;
    if (status !== 0) throw new Error(`GitHub, ${args.slice(0, 4).join(' ')}: ${stderr.trim() || stdout.trim()}`);
    return stdout;
  }

  function api(method, path, body) {
    const output = gh(['api', '-X', method, path, ...(body ? ['--input', '-'] : [])], body && JSON.stringify(body));
    return output.trim() ? JSON.parse(output) : null;
  }

  return {
    api,
    /** Same as a GET, but returns null when the resource does not exist. */
    find(path) {
      try {
        return api('GET', path) ?? {};
      } catch (error) {
        if (error.message.includes('HTTP 404')) return null;
        throw error;
      }
    },
    secret: (repo, environment, name, value) => gh(['secret', 'set', name, '--repo', repo, '--env', environment], value),
    variable: (repo, name, value) => gh(['variable', 'set', name, '--repo', repo, '--body', value]),
    /** Creates a release. It never carries a file: anyone can download the releases of a public repository. */
    release: (repo, { tag, title, notes, commit }) => gh(['release', 'create', tag, '--repo', repo, '--title', title, '--notes', notes, '--target', commit]),
  };
}

/** Seconds to wait before each new try. */
const PAUSES = [2, 5, 15];

/** Starts a workflow of `main`. GitHub sometimes answers with an error of its own (5xx): only then, tries again. */
export async function startWorkflow(github, repo, workflow, inputs) {
  for (const pause of [...PAUSES, null]) {
    try {
      return github.api('POST', `repos/${repo}/actions/workflows/${workflow}/dispatches`, { ref: 'main', inputs });
    } catch (error) {
      if (pause === null || !/\bHTTP 5\d\d\b/.test(error.message)) throw error;
      await new Promise((resolve) => setTimeout(resolve, pause * 1000));
    }
  }
}
