#!/usr/bin/env bash
# Creates or updates the local database, when the project has one. Same fixed id as in cloudflare.config.ts.
set -euo pipefail
cd "$(dirname "$0")/.."

if compgen -G 'migrations/*.sql' >/dev/null; then
  npx cf d1 migrations apply 00000000-0000-4000-8000-000000000000 --local --mode essai
fi
