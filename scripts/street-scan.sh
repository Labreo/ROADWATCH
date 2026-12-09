#!/usr/bin/env bash
# Look for potholes in Mapillary street photos of the given roads.
#   ./scripts/street-scan.sh 428            one road, 12 photos
#   MAX=25 ./scripts/street-scan.sh 427 428 more photos per road
# Photos already checked are skipped, so running again moves further along.
# Needs ROADWATCH_SCAN_KEY in .roadwatch-secrets (the same value as the
# SCAN_KEY Supabase secret).
set -euo pipefail
cd "$(dirname "$0")/.."
KEY=$(grep '^ROADWATCH_SCAN_KEY=' .roadwatch-secrets | cut -d= -f2)
URL=${SUPABASE_URL:-https://kqxpzbqhstetsafeisjv.supabase.co}
[ $# -gt 0 ] || { echo "usage: $0 <road_id>..." >&2; exit 1; }
for road in "$@"; do
  curl -sS --max-time 170 -X POST "$URL/functions/v1/street-scan" \
    -H "x-scan-key: $KEY" -H 'Content-Type: application/json' \
    --data "{\"road_id\": $road, \"max\": ${MAX:-12}}" || printf '{"road_id": %s, "error": "no answer"}' "$road"
  echo
done
