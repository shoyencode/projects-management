// A GitHub that only knows the answers it is given, and remembers what it was asked. For tests only.

export function fauxGitHub(routes = {}) {
  const appels = [];
  const api = (method, path, body) => {
    appels.push({ method, path, body });
    const demande = `${method} ${path}`;
    const [, reponse] = Object.entries(routes).find(([route]) => new RegExp(`^${route}$`).test(demande)) ?? [];
    if (reponse === undefined) {
      if (method === 'GET') throw new Error(`GitHub, ${demande} : Not Found (HTTP 404)`);
      return null;
    }
    return typeof reponse === 'function' ? reponse(path, body) : structuredClone(reponse);
  };
  return {
    api,
    appels,
    chercher(path) {
      try {
        return api('GET', path) ?? {};
      } catch (error) {
        if (error.message.includes('HTTP 404')) return null;
        throw error;
      }
    },
    secret: (repo, environment, name, value) => appels.push({ method: 'SECRET', path: `${repo}/${environment}/${name}`, body: value }),
    variable: (repo, name, value) => appels.push({ method: 'VARIABLE', path: `${repo}/${name}`, body: value }),
    publier: (repo, { tag, fichiers }) => appels.push({ method: 'PUBLIER', path: `${repo}/${tag}`, body: fichiers }),
    /** What was asked, as "METHOD path", limited to what changes something. */
    actions: () => appels.filter(({ method }) => method !== 'GET').map(({ method, path }) => `${method} ${path}`),
  };
}
