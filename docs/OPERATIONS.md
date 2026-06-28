# Operations (Phase E)

Engineering-hygiene surfaces for running Rigo in production. No multi-tenant / multi-user concerns —
single store, single operator.

## CI — `.github/workflows/ci.yml`

Runs on every push + PR: `pnpm install --frozen-lockfile` → build packages → build orchestrator →
lint → format check → `pnpm -r run test` → build the dashboard. Pinned to **pnpm 10.30.3** and
**Node 24** (Node 24 runs `node:sqlite` flaglessly; Node 22 would need `--experimental-sqlite`).

## Metrics — `GET /metrics`

Prometheus text exposition, **secret-gated** (send `x-rigo-secret`; it's not on the public allowlist).
Aggregate counts only — **zero PII**. Series:

- `rigo_up` — 1 while serving
- `rigo_process_uptime_seconds`
- `rigo_orders_total{env,status}` — orders by overall status (env-scoped), from `IdempotencyStore.statusCounts()`

Prometheus scrape config:

```yaml
scrape_configs:
  - job_name: rigo-orchestrator
    metrics_path: /metrics
    static_configs: [{ targets: ['orchestrator:8080'] }]
    authorization: { type: '', credentials: '' }   # or send x-rigo-secret via a header relay
```

(Most setups front this with a header-injecting proxy since Prometheus sends a Bearer, not a custom header.)

## Backups — `scripts/backup.mjs`

Consistent **online** snapshot of the env-namespaced SQLite DBs (via SQLite `VACUUM INTO` — safe while
the orchestrator is live) plus the PDF store, with retention. Dependency-free.

```bash
RIGO_DATA_DIR=/srv/rigo/data RIGO_BACKUP_DIR=/srv/backups/rigo RIGO_BACKUP_KEEP=30 \
  node scripts/backup.mjs
```

Daily cron (keep 30, then sync offsite for durability):

```cron
15 3 * * *  cd /srv/rigo && RIGO_DATA_DIR=/srv/rigo/data RIGO_BACKUP_DIR=/srv/backups/rigo \
            RIGO_BACKUP_KEEP=30 /usr/bin/node scripts/backup.mjs >> /var/log/rigo-backup.log 2>&1
# then e.g.: rclone sync /srv/backups/rigo remote:rigo-backups
```

Restore = stop the orchestrator, copy a snapshot's `*.sqlite` + PDF dirs back into `RIGO_DATA_DIR`, restart.

## Error tracking (Sentry) — integration point, dependency NOT added

To avoid pulling a heavy dependency before it's wanted, Sentry is **not** installed. To wire it when
ready (one env + one package):

1. `pnpm --filter @rigo/orchestrator add @sentry/node` (and `@sentry/nextjs` for the dashboard).
2. In `apps/orchestrator/src/main.ts`, gate init on the env so dev/test stay clean:
   ```ts
   if (process.env.SENTRY_DSN) {
     const Sentry = await import('@sentry/node');
     Sentry.init({ dsn: process.env.SENTRY_DSN, environment: process.env.RIGO_ENV });
   }
   ```
   The pipeline already logs structured, **PII-redacted** errors via pino — Sentry is additive, and any
   Sentry `beforeSend` must keep the same redaction (never send customer name/email/phone/ΑΦΜ/address).
