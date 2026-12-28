#!/usr/bin/env bash
# Everything a pull request must pass. CI runs this same script, so run it before pushing.
set -euo pipefail
cd "$(dirname "$0")/.."

npx biome ci .
npm run build
npm test
rm -rf .cloudflare/state # The acceptance tests start from an empty database.
npm run base
npm run specs
npm audit --omit=dev --audit-level=critical
