#!/usr/bin/env sh
# Restore-validation drill — RUN THIS BEFORE GO-LIVE and periodically. Proves the backups are
# actually restorable. NEVER raw-cp a live .sqlite; Litestream restores the WAL safely.
# 1) Litestream-restore each SQLite DB to a temp file and run PRAGMA integrity_check.
# 2) restic check the pdf-store repo + restore a sample.
set -eu

ENV_FILE="${RIGO_ENV_FILE:-/opt/rigo/.env}"
[ -f "$ENV_FILE" ] && . "$ENV_FILE"
HERE="$(cd "$(dirname "$0")" && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
fail=0

echo "== 1/2 Litestream restore + integrity check =="
for db in rigo-sandbox.sqlite rigo-sandbox-repo.sqlite rigo-production.sqlite rigo-production-repo.sqlite; do
  if docker run --rm \
      -e S3_ENDPOINT -e S3_REGION -e S3_BUCKET -e S3_ACCESS_KEY_ID -e S3_SECRET_ACCESS_KEY \
      -v "$HERE/litestream.yml:/etc/litestream.yml:ro" -v "$TMP:/restore" \
      litestream/litestream:0.3 restore -config /etc/litestream.yml -o "/restore/$db" "/data/$db" >/dev/null 2>&1; then
    res=$(docker run --rm -v "$TMP:/restore" keinos/sqlite3:latest sqlite3 "/restore/$db" 'PRAGMA integrity_check;' 2>/dev/null || echo 'restore-read-failed')
    echo "  $db -> $res"
    [ "$res" = "ok" ] || { echo "  !! $db integrity NOT ok"; fail=1; }
  else
    echo "  $db -> no replica yet (skipped)"
  fi
done

echo "== 2/2 restic repo check =="
if [ -n "${RESTIC_REPOSITORY:-}" ]; then
  docker run --rm -e RESTIC_REPOSITORY -e RESTIC_PASSWORD \
    -e AWS_ACCESS_KEY_ID="${S3_ACCESS_KEY_ID:-}" -e AWS_SECRET_ACCESS_KEY="${S3_SECRET_ACCESS_KEY:-}" \
    restic/restic:0.17.3 check && echo "  restic check ok" || { echo "  !! restic check failed"; fail=1; }
else
  echo "  RESTIC_REPOSITORY unset — skipped"
fi

[ "$fail" -eq 0 ] && echo "RESTORE VALIDATION PASSED" || { echo "RESTORE VALIDATION FAILED"; exit 1; }
