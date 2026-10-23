#!/usr/bin/env bash
# Applies the Supabase shim + all migrations to a scratch Postgres database and runs the SQL tests
# (ledger, RLS/tenant isolation) and the parallel-claim concurrency test. See ADR-006.
set -euo pipefail
cd "$(dirname "$0")/.."
export PGOPTIONS="-c client_min_messages=warning" PGHOST="${PGHOST:-localhost}" PGUSER="${PGUSER:-postgres}" PGPASSWORD="${PGPASSWORD:-postgres}" PGPORT="${PGPORT:-5432}"
DB="${TEST_DB:-tablesplit_test}"
psql -q -d postgres -c "drop database if exists $DB" -c "create database $DB"
export PGDATABASE="$DB"
run() { psql -q -v ON_ERROR_STOP=1 -X "$@"; }
run -f supabase/tests/shim.sql >/dev/null
for f in supabase/migrations/*.sql; do
  run -f "$f" >/dev/null || { echo "FAILED applying $f"; exit 1; }
  echo "applied $(basename "$f")"
done
# Migrations must be re-runnable (CREATE OR REPLACE / guarded DO blocks).
for f in supabase/migrations/*.sql; do run -f "$f" >/dev/null || { echo "NOT IDEMPOTENT: $f"; exit 1; }; done
echo "re-applied all migrations (idempotent)"
for t in supabase/tests/[0-9]*.sql; do
  run -f "$t" >/dev/null && echo "PASS $(basename "$t")" || { echo "FAIL $(basename "$t")"; exit 1; }
done
bash supabase/tests/concurrency.sh
