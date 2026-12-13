#!/usr/bin/env bash
# Builds a site and serves it locally at http://localhost:8080  (Ctrl+C to stop)
# Usage: tools/serve.sh [site-slug]
set -euo pipefail
SLUG="${1:-baric-2026}"
DIR="$(cd "$(dirname "$0")/.." && pwd)"
node "$DIR/tools/build.mjs" "$SLUG"
echo "→ open http://localhost:8080"
cd "$DIR/dist/$SLUG" && python3 -m http.server 8080 --bind 127.0.0.1
