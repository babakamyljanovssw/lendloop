#!/bin/sh
# Runs once before n8n starts: loads credentials and workflows, then publishes them.
# Secrets come from environment variables and end up encrypted in n8n's own store.
set -eu
umask 077
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

cat > "$work/credentials.json" <<JSON
[
  { "id": "lendloopVerify01", "name": "LendLoop: verify calls from Convex", "type": "crypto",
    "data": { "hmacSecret": "${CONVEX_TO_N8N_SECRET:?}" } },
  { "id": "lendloopSign0001", "name": "LendLoop: sign calls to Convex", "type": "crypto",
    "data": { "hmacSecret": "${N8N_TO_CONVEX_SECRET:?}" } },
  { "id": "lendloopSmtp0001", "name": "LendLoop: mail server", "type": "smtp",
    "data": { "host": "mailpit", "port": 1025, "secure": false, "disableStartTls": true, "user": "", "password": "" } }
]
JSON
n8n import:credentials --input="$work/credentials.json"

mkdir "$work/workflows"
for file in /lendloop/workflows/*.json; do
  # The exported files point at a local Convex. Swap in another address if one is set.
  sed "s|http://host.docker.internal:3211|${CONVEX_SITE_URL:-http://host.docker.internal:3211}|g" \
    "$file" > "$work/workflows/$(basename "$file")"
done
n8n import:workflow --separate --input="$work/workflows"

# Sub-workflows first: a workflow can only be published once the ones it calls are.
for id in lendloopSignCall1 lendloopSendOne01 lendloopErrors001 lendloopNotify001 lendloopOverdue01; do
  n8n publish:workflow --id="$id"
done
