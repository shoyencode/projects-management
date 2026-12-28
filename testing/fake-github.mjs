// A GitHub that only knows the answers it is given, and remembers what it was asked. For tests only.

export function fakeGitHub(routes = {}) {
  const calls = [];
  const api = (method, path, body) => {
    calls.push({ method, path, body });
    const request = `${method} ${path}`;
    const [, answer] = Object.entries(routes).find(([route]) => new RegExp(`^${route}$`).test(request)) ?? [];
    if (answer === undefined) {
      if (method === 'GET') throw new Error(`GitHub, ${request}: Not Found (HTTP 404)`);
      return null;
    }
    return typeof answer === 'function' ? answer(path, body) : structuredClone(answer);
  };
  return {
    api,
    calls,
    find(path) {
      try {
        return api('GET', path) ?? {};
      } catch (error) {
        if (error.message.includes('HTTP 404')) return null;
        throw error;
      }
    },
    secret: (repo, environment, name, value) => calls.push({ method: 'SECRET', path: `${repo}/${environment}/${name}`, body: value }),
    variable: (repo, name, value) => calls.push({ method: 'VARIABLE', path: `${repo}/${name}`, body: value }),
    release: (repo, { tag, files }) => calls.push({ method: 'RELEASE', path: `${repo}/${tag}`, body: files }),
    /** What was asked, as "METHOD path", limited to what changes something. */
    actions: () => calls.filter(({ method }) => method !== 'GET').map(({ method, path }) => `${method} ${path}`),
  };
}
