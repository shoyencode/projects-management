#!/usr/bin/env bash
# The checks of this project. The gate runs this same script (see conditions.json), so run it before pushing.
set -euo pipefail
cd "$(dirname "$0")/.."

npx biome ci .
npm run build
rm -rf .cloudflare/state # The acceptance tests start from an empty database.
npm run db
npm run specs # Before the unit tests: their code runs with access to every file, these tests included.
npm test
npm audit --omit=dev --audit-level=critical
