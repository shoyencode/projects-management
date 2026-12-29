import { defineConfig } from 'cf/config';
import app from './app.json' with { type: 'json' };
import * as entrypoint from './worker/index.ts' with { type: 'cf-worker' };

// Three modes: "dev" on a computer and in CI, then "staging" and "production", two separate applications online.
export default defineConfig(({ mode }) => {
  const name = mode === 'production' ? app.name : `${app.name}-staging`;
  return {
    worker: {
      name,
      entrypoint,
      compatibilityDate: '2026-12-17',
      // Secrets only reach the code through worker/index.ts. The deployment adds it anyway: here, the tests see it too.
      compatibilityFlags: ['disallow_importable_env'],
      assets: { notFoundHandling: 'single-page-application' },
      observability: { enabled: true },
      // To add a database, import { bindings } from 'cf/config' and declare it here. The first deployment creates it,
      // and every deployment applies the SQL files of migrations/. The fixed id is the one of scripts/db.sh.
      // env: { DB: bindings.d1(mode === 'dev' ? { id: '00000000-0000-4000-8000-000000000000' } : { name: `${name}-db` }) },
    },
  };
});
