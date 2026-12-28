// GitHub through its own command line tool, which handles sign-in and the encryption of secrets.

import { spawnSync } from 'node:child_process';

export function connexion(token) {
  function gh(args, input) {
    const { status, stdout, stderr, error } = spawnSync('gh', args, {
      encoding: 'utf8',
      input, // A secret goes through stdin, never on the command line.
      env: token ? { ...process.env, GH_TOKEN: token } : process.env,
      maxBuffer: 64 * 1024 * 1024,
    });
    if (error) throw error;
    if (status !== 0) throw new Error(`GitHub, ${args.slice(0, 4).join(' ')} : ${stderr.trim() || stdout.trim()}`);
    return stdout;
  }

  function api(method, path, body) {
    const output = gh(['api', '-X', method, path, ...(body ? ['--input', '-'] : [])], body && JSON.stringify(body));
    return output.trim() ? JSON.parse(output) : null;
  }

  return {
    api,
    /** Same as a GET, but returns null when the resource does not exist. */
    chercher(path) {
      try {
        return api('GET', path) ?? {};
      } catch (error) {
        if (error.message.includes('HTTP 404')) return null;
        throw error;
      }
    },
    secret: (repo, environment, name, value) => gh(['secret', 'set', name, '--repo', repo, '--env', environment], value),
    variable: (repo, name, value) => gh(['variable', 'set', name, '--repo', repo, '--body', value]),
    /** Creates a release. Without a commit, it only stores files and is not shown as the latest version. */
    publier: (repo, { tag, titre, notes, fichiers, commit }) =>
      gh([
        ...['release', 'create', tag, '--repo', repo, '--title', titre, '--notes', notes],
        ...(commit ? ['--target', commit] : ['--latest=false']),
        ...fichiers,
      ]),
  };
}
