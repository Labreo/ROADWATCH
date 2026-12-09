#!/usr/bin/env bash
# Push the JSON from export-for-supabase.sh through the temporary _import()
# function (supabase/import_once.sql). Usage:
#   SUPABASE_URL=... SUPABASE_KEY=<publishable key> IMPORT_TOKEN_FILE=... ./scripts/import-to-supabase.sh <export-dir>
set -euo pipefail
D=${1:?export dir}
: "${SUPABASE_URL:?}" "${SUPABASE_KEY:?}" "${IMPORT_TOKEN_FILE:?}"
TOKEN=$(cat "$IMPORT_TOKEN_FILE")
for t in authorities contractors roads projects reports report_events confirmations ride_bumps; do
  body=$(mktemp)
  python3 -I -c 'import json,sys; print(json.dumps({"p_token": sys.argv[1], "p_table": sys.argv[2], "p_rows": json.load(open(sys.argv[3]))}))' \
    "$TOKEN" "$t" "$D/$t.json" > "$body"
  printf "%s " "$t"
  curl -sS -X POST "$SUPABASE_URL/rest/v1/rpc/_import" -H "apikey: $SUPABASE_KEY" -H "Content-Type: application/json" \
    --data-binary @"$body" -w " (HTTP %{http_code})\n"
  rm -f "$body"
done
