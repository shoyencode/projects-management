import { defineConfig } from 'cf/config';
import projet from './projet.json' with { type: 'json' };
import * as entrypoint from './worker/index.ts' with { type: 'cf-worker' };

// Three modes: "essai" on a computer and in CI, then "preprod" and "production", two separate applications online.
export default defineConfig(({ mode }) => {
  const name = mode === 'production' ? projet.nom : `${projet.nom}-preprod`;
  return {
    worker: {
      name,
      entrypoint,
      compatibilityDate: '2026-12-17',
      assets: { notFoundHandling: 'single-page-application' },
      observability: { enabled: true },
      // To add a database, import { bindings } from 'cf/config' and declare it here. The first deployment creates it,
      // and every deployment applies the SQL files of migrations/. The fixed id is the one of scripts/base.sh.
      // env: { DB: bindings.d1(mode === 'essai' ? { id: '00000000-0000-4000-8000-000000000000' } : { name: `${name}-db` }) },
    },
  };
});
