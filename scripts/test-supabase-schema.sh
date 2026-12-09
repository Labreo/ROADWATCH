#!/usr/bin/env bash
# Build a scratch local database with Supabase stand-ins (auth, storage, roles),
# apply supabase/migrations and import the exported India data.
#   ./scripts/test-supabase-schema.sh <export-dir>
set -euo pipefail
D=${1:?export dir from export-for-supabase.sh}
B=${PGBIN:-$HOME/miniforge3/envs/roadwatch-db/bin}
export PGPASSWORD=${POSTGRES_PASSWORD:-postgres}
DB=rw_supa_test
T(){ "$B/psql" -h localhost -U postgres -d $DB -v ON_ERROR_STOP=1 -q "$@" 2>&1 | grep -vE "NOTICE|wal_level|HINT" || true; }
"$B/dropdb" -h localhost -U postgres --if-exists $DB 2>/dev/null; "$B/createdb" -h localhost -U postgres $DB
"$B/psql" -h localhost -U postgres -q -c "alter database $DB set search_path = public, extensions"
T <<'SQL'
do $$ begin create role anon; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
create schema extensions; create schema auth; create schema storage;
create extension pgcrypto with schema extensions;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as $f$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $f$;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id serial, bucket_id text, name text);
alter table storage.objects enable row level security;
create publication supabase_realtime;
SQL
for f in supabase/migrations/*.sql supabase/import_once.sql; do T -f "$f"; done
T -c "insert into private.import_token values (encode(extensions.digest('testtok','sha256'),'hex'), now()+interval '1 hour')"
for t in authorities contractors roads projects reports report_events confirmations ride_bumps; do
  printf "%s " $t
  echo "set role anon; select public._import('testtok', '$t', :'data'::jsonb);" |
    "$B/psql" -h localhost -U postgres -d $DB -At -v data="$(cat "$D/$t.json")" 2>&1 | grep -v '^SET' | cut -c1-250
done
T -f supabase/import_drop.sql >/dev/null
echo "scratch database $DB ready"
