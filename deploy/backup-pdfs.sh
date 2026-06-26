#!/usr/bin/env sh
# Nightly encrypted backup of the PDF store (customer PII + legal MARK) to the EU bucket via restic.
# Litestream already streams the SQLite DBs continuously; this covers the on-disk PDFs.
# Ends with a healthchecks.io ping (dead-man's switch). Schedule from host cron (deploy/README.md).
set -eu

ENV_FILE="${RIGO_ENV_FILE:-/opt/rigo/.env}"
[ -f "$ENV_FILE" ] && . "$ENV_FILE"
VOLUME="${RIGO_DATA_VOLUME:-rigo_rigo-data}"
: "${RESTIC_REPOSITORY:?RESTIC_REPOSITORY required}"
: "${RESTIC_PASSWORD:?RESTIC_PASSWORD required}"

restic_run() {
  docker run --rm \
    -e RESTIC_REPOSITORY -e RESTIC_PASSWORD \
    -e AWS_ACCESS_KEY_ID="${S3_ACCESS_KEY_ID:-}" -e AWS_SECRET_ACCESS_KEY="${S3_SECRET_ACCESS_KEY:-}" \
    -v "$VOLUME:/data:ro" \
    restic/restic:0.17.3 "$@"
}

# init once (ignore "already initialized")
restic_run snapshots >/dev/null 2>&1 || restic_run init

restic_run backup /data/pdf-store --tag rigo-pdfs
restic_run forget --tag rigo-pdfs --keep-daily 14 --keep-weekly 8 --prune

echo "$(date -u +%FT%TZ) pdf-store backup complete"
[ -n "${HEALTHCHECK_URL:-}" ] && docker run --rm curlimages/curl:8.11.1 -fsS -m 10 "$HEALTHCHECK_URL" >/dev/null || true
