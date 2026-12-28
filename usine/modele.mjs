// The files of a new repository: everything in modele/, with its {{placeholders}} filled in.

import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const FOLDER = new URL('../modele/', import.meta.url);

/** @returns {Promise<Array<{ path: string, content: string, executable: boolean }>>} */
export async function lireModele(values) {
  const entries = await readdir(FOLDER, { recursive: true, withFileTypes: true });
  const root = fileURLToPath(FOLDER);
  const files = entries
    .filter((entry) => entry.isFile())
    .map((entry) => `${entry.parentPath}/${entry.name}`.slice(root.length).replaceAll('\\', '/').replace(/^\//, ''))
    .filter((path) => !/(^|\/)(node_modules|dist|\.wrangler|test-results|playwright-report)\//.test(path));
  return Promise.all(
    files.sort().map(async (path) => ({
      path,
      content: remplir((await readFile(new URL(path, FOLDER), 'utf8')).replaceAll('\r\n', '\n'), values, path),
      executable: path.endsWith('.sh'),
    })),
  );
}

export function remplir(text, values, path = 'text') {
  // Double braces also exist in GitHub Actions, always preceded by a dollar sign.
  return text.replace(/(?<!\$)\{\{(\w+)\}\}/g, (_, name) => {
    if (!(name in values)) throw new Error(`Unknown placeholder {{${name}}} in ${path}`);
    return values[name];
  });
}
