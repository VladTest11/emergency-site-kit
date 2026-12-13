#!/usr/bin/env bash
# Publishes dist/<slug>/ to GitHub Pages in its own public repository.
# Usage: tools/deploy-gh.sh <site-slug> <repo-name>
# Refuses to publish a site in DEMO mode (no database): offers would silently stay in each visitor's browser.
set -euo pipefail
SLUG="$1"; REPO="$2"
DIR="$(cd "$(dirname "$0")/.." && pwd)"
node "$DIR/tools/build.mjs" "$SLUG"
node -e "const c=require('$DIR/dist/$SLUG/config.json'); if(!c.supabase?.url||!c.supabase?.key){console.error('✗ refusing to deploy: supabase url/key empty (DEMO mode)');process.exit(1)}"
OWNER="$(gh api user --jq .login)"
gh repo view "$OWNER/$REPO" >/dev/null 2>&1 || gh repo create "$OWNER/$REPO" --public --description "Volunteer emergency site" >/dev/null
WORK="$(mktemp -d)"
cp -R "$DIR/dist/$SLUG/." "$WORK/"
touch "$WORK/.nojekyll"
cd "$WORK"
# commit as the GitHub account's private "noreply" address, never this computer's user/host name
NOREPLY="$(gh api user --jq '"\(.id)+\(.login)@users.noreply.github.com"')"
git init -q -b main && git add -A
git -c user.name="$OWNER" -c user.email="$NOREPLY" commit -qm "Deploy $SLUG $(date -u +%Y-%m-%dT%H:%MZ)"
git push -f "https://github.com/$OWNER/$REPO.git" main
gh api -X POST "repos/$OWNER/$REPO/pages" -f "source[branch]=main" -f "source[path]=/" >/dev/null 2>&1 || true
DOMAIN="$(node -e "console.log(require('$DIR/dist/$SLUG/config.json').domain || '')")"
if [ -n "$DOMAIN" ]; then
  # only set the domain when it changes: re-setting it can restart GitHub's certificate request
  CURRENT="$(gh api "repos/$OWNER/$REPO/pages" --jq '.cname // ""' 2>/dev/null || true)"
  [ "$CURRENT" = "$DOMAIN" ] || gh api -X PUT "repos/$OWNER/$REPO/pages" -f "cname=$DOMAIN" >/dev/null
  # HTTPS can only be enforced once GitHub has issued the certificate (minutes to an hour after DNS is correct)
  gh api -X PUT "repos/$OWNER/$REPO/pages" -F "https_enforced=true" >/dev/null 2>&1 || echo "! HTTPS not enforced yet — re-run this script once the certificate is issued"
  echo "✓ https://$DOMAIN/  (needs the DNS records from PLAYBOOK.md section 3)"
else
  echo "✓ https://$(echo "$OWNER" | tr '[:upper:]' '[:lower:]').github.io/$REPO/  (first publish can take 1–2 minutes)"
fi
