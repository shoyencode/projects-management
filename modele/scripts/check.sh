#!/usr/bin/env bash
# The checks of this project. The gate runs this same script (see conditions.json), so run it before pushing.
set -euo pipefail
cd "$(dirname "$0")/.."

npx biome ci .
npm run build
npm test
rm -rf .cloudflare/state # The acceptance tests start from an empty database.
npm run base
npm run specs
npm audit --omit=dev --audit-level=critical
