# Rigo_sys — EU single-VPS deployment

A self-contained, GDPR-friendly deploy (ADR-012). **Caddy is the only public surface**; the
orchestrator never touches the internet — only the dashboard and the Shopify HMAC webhook are exposed.
Defaults to **sandbox + mock adapters**; production is opt-in via `/opt/rigo/.env` only.

```
            ┌─────────── public ───────────┐
 internet → │ Caddy :80/:443 (auto-HTTPS)  │
            └───┬───────────────────┬───────┘
   dashboard.<domain>      hooks.<domain>/webhook/shopify   (everything else → 404)
                │                   │
        ┌───────▼──────┐   ┌────────▼─────────┐
        │  dashboard   │──▶│  orchestrator    │  (no published ports — private net only)
        └──────────────┘   └───┬────────┬─────┘
                       rigo-data volume  │
                       (SQLite + PDFs)   ▼  litestream → EU bucket (continuous WAL replication)
```

## 1. Provision (one-time)

1. A small EU VPS (e.g. **Hetzner CX22**, Falkenstein/Nuremberg). Sign the self-serve DPA.
2. Install Docker + the compose plugin. Create an EU object-storage bucket (Hetzner Object Storage).
3. DNS **A records**: `dashboard.<domain>` and `hooks.<domain>` → the VPS IP. (Optional: `status.<domain>`.)
4. Put the repo on the box (clone or `rsync`), `cd deploy`.

## 2. Configure

```sh
sudo install -m 600 /dev/null /opt/rigo/.env
sudo cp .env.example /opt/rigo/.env && sudo chmod 600 /opt/rigo/.env
sudo nano /opt/rigo/.env      # set RIGO_DOMAIN, ACME_EMAIL, secrets (openssl rand -hex 32), S3/restic
```

Leave the **PRODUCTION INTERLOCK** block commented out — the stack runs sandbox + mock until you
explicitly uncomment `RIGO_ENV=production` + `RIGO_CONFIRM_PRODUCTION=yes` and provide live credentials.
(`buildContext` refuses to boot production with any mock adapter still active.)

## 3. Run

```sh
docker compose up -d --build                 # core: caddy + orchestrator + dashboard + litestream
docker compose --profile monitoring up -d    # + Uptime Kuma (optional)
docker compose ps                            # orchestrator shows NO host port — correct
```

Verify the edge: `https://dashboard.<domain>` serves the panel; `POST https://hooks.<domain>/webhook/shopify`
reaches the orchestrator; any other path on `hooks.<domain>` → 404.

## 4. Backups (WAL-safe — never raw-cp a live .sqlite)

- **Litestream** replicates both SQLite DBs continuously to the bucket (the `litestream` service).
- **restic** backs up the PDF store nightly. Add to host cron:

```cron
# nightly PDF backup + retention purge already runs in-app; this is the off-box copy
30 3 * * *  RIGO_ENV_FILE=/opt/rigo/.env /path/to/deploy/backup-pdfs.sh        >> /var/log/rigo-backup.log 2>&1
# NEEDS_REVIEW / ERROR_EMAIL digest every 6h
0 */6 * * * RIGO_ENV_FILE=/opt/rigo/.env /path/to/deploy/needs-review-digest.sh >> /var/log/rigo-digest.log 2>&1
```

**Validate restores before go-live** (and monthly):

```sh
RIGO_ENV_FILE=/opt/rigo/.env ./restore-validate.sh   # litestream restore + PRAGMA integrity_check + restic check
```

## 5. Monitoring

- **Uptime Kuma** (`--profile monitoring`): add HTTP monitors for `https://dashboard.<domain>`,
  `https://hooks.<domain>/webhook/shopify`, and the in-app `/health/env` (must read all `live` in prod).
- **healthchecks.io** dead-man's switch: set `HEALTHCHECK_URL`; `backup-pdfs.sh` pings it on success.
- **NEEDS_REVIEW digest**: `needs-review-digest.sh` alerts `ALERT_WEBHOOK` (Slack/Telegram) when orders
  need attention. The in-app daily retention purge (ADR-010) deletes expired PDFs + PII rows.

## 6. Going live

Walk `../docs/rollout-checklist.md`. In short: load BOX NOW stage → Oxygen sandbox creds, run the
contract tests, then uncomment the production block in `/opt/rigo/.env`, `docker compose up -d`, confirm
the boot log says **🔴 PRODUCTION** and `/health/env` reads all `live`, issue one real low-value order,
reconcile it in app.pelatologio.gr + myDATA + the Shopify fulfillment, then scale.

## Runbook notes

- **`node:sqlite` is experimental.** The orchestrator image pins `node:24-bookworm-slim` by digest
  (runs `node:sqlite` flagless — verified). Before bumping Node: re-run `pnpm -r test` (114) and
  re-confirm `node:sqlite` in the new image, then update the digest in `Dockerfile.orchestrator`.
- The orchestrator + dashboard images are built from the repo root (`context: ..`).
- All PII/legal data (SQLite, PDFs, backups) stays in the EU bucket + the VPS volume; keep both encrypted.
