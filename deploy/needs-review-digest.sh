#!/usr/bin/env sh
# NEEDS_REVIEW / ERROR_EMAIL digest — alerts the operator when orders need attention.
# Runs a throwaway curl container ON the private rigo network (the orchestrator has no host port).
# Schedule from host cron (see deploy/README.md). Requires: RIGO_SHARED_SECRET; optional ALERT_WEBHOOK.
set -eu

ENV_FILE="${RIGO_ENV_FILE:-/opt/rigo/.env}"
[ -f "$ENV_FILE" ] && . "$ENV_FILE"
NET="${RIGO_NETWORK:-rigo_rigo}"
SECRET="${RIGO_SHARED_SECRET:?RIGO_SHARED_SECRET required}"

count() {
  docker run --rm --network "$NET" curlimages/curl:8.11.1 -s \
    -H "x-rigo-secret: $SECRET" "http://orchestrator:8080/orders?status=$1" \
    | grep -o '"orderNumber"' | wc -l | tr -d ' '
}

review=$(count NEEDS_REVIEW)
email=$(count ERROR_EMAIL)
total=$((review + email))

msg="Rigo: ${review} need review, ${email} email failures."
echo "$(date -u +%FT%TZ) $msg"

if [ "$total" -gt 0 ] && [ -n "${ALERT_WEBHOOK:-}" ]; then
  docker run --rm --network "$NET" curlimages/curl:8.11.1 -s -X POST \
    -H 'content-type: application/json' \
    -d "{\"text\":\"⚠️ ${msg} https://dashboard.${RIGO_DOMAIN:-localhost}/review\"}" \
    "$ALERT_WEBHOOK" >/dev/null || echo "alert webhook failed"
fi
