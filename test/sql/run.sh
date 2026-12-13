#!/usr/bin/env bash
# Tests a site's generated schema.sql against a throwaway Postgres in Docker.
# Usage: test/sql/run.sh [site-slug]     (default: baric-2026)
# Runs the schema twice (it must be idempotent), then the RLS tests.
set -euo pipefail
SLUG="${1:-baric-2026}"
DIR="$(cd "$(dirname "$0")/../.." && pwd)"
NAME="fastbuild-sqltest-$$"
trap 'docker rm -f "$NAME" >/dev/null 2>&1 || true' EXIT

node "$DIR/tools/build.mjs" "$SLUG" >/dev/null
docker run -d --rm --name "$NAME" -e POSTGRES_PASSWORD=test postgres:17 >/dev/null
for _ in $(seq 1 30); do docker exec "$NAME" pg_isready -U postgres >/dev/null 2>&1 && break; sleep 1; done
sleep 1

psql() { docker exec -i "$NAME" psql -q -v ON_ERROR_STOP=1 -U postgres "$@"; }
psql < "$DIR/test/sql/supabase-stubs.sql"
psql < "$DIR/sites/$SLUG/schema.sql"
# Like the live database before the list was turned off: a public offers view left over from an older schema.
# Re-applying the schema must remove it (rls-test.sql checks that it is gone).
psql -c "create or replace view public.housing_offers_public as select id from public.housing_offers; grant select on public.housing_offers_public to anon;" >/dev/null
psql < "$DIR/sites/$SLUG/schema.sql"
echo "PASS schema applies twice without error"
psql < "$DIR/test/sql/rls-test.sql"
psql -c "truncate public.housing_offers, public.housing_requests restart identity" >/dev/null
psql < "$DIR/test/sql/abuse-test.sql"
if [ -f "$DIR/sites/$SLUG/alerts.sql" ]; then
  psql -c "truncate public.housing_offers, public.housing_requests restart identity" >/dev/null 2>&1 || true
  psql < "$DIR/test/sql/alerts-test.sql"
  # plain Postgres has no pg_net: the stand-in from alerts-test.sql replaces it, so skip the extension line
  grep -v 'create extension if not exists pg_net' "$DIR/sites/$SLUG/alerts.sql" | psql
  grep -v 'create extension if not exists pg_net' "$DIR/sites/$SLUG/alerts.sql" | psql
  echo "PASS alerts.sql applies twice without error"
  psql < "$DIR/test/sql/alerts-check.sql"
  psql < "$DIR/test/sql/alerts-throttle.sql"
fi
if [ -f "$DIR/sites/$SLUG/digest.sql" ]; then
  # plain Postgres has no pg_cron: the stand-in from digest-stubs.sql replaces it
  psql < "$DIR/test/sql/digest-stubs.sql"
  grep -v 'create extension if not exists pg_cron' "$DIR/sites/$SLUG/digest.sql" | psql
  grep -v 'create extension if not exists pg_cron' "$DIR/sites/$SLUG/digest.sql" | psql
  echo "PASS digest.sql applies twice without error"
  psql < "$DIR/test/sql/digest-test.sql"
fi
