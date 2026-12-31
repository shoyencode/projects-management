// Who opens a pull request, as GitHub describes them. For tests only.

export const OWNER = { login: 'owner', id: 1 };
export const AGENTS = { login: 'agents', id: 2 };
export const DEPENDABOT = { login: 'dependabot[bot]', id: 49699333 };

/** Nobody known: another account, one that took a known name, or no answer about who it is. */
export const STRANGERS = [{ login: 'stranger', id: 9 }, { login: 'agents', id: 9 }, { login: 'dependabot[bot]', id: 9 }, { login: 'agents' }, null];
