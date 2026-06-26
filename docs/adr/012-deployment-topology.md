# 012 — Single-VPS EU deployment topology

- **Status:** Accepted
- **Date:** 2026-06-26
- **Deciders:** Rigo_sys build (go-live research)

## Context

Rigo_sys handles Greek customer PII + legal tax records, so data residency matters (GDPR). It is a
small-merchant system (one operator), so the deploy must be cheap, simple, and self-contained — not a
multi-node platform. The orchestrator's HTTP surface is mostly the `X-Rigo-Secret` internal API
(ADR-006); only the Shopify HMAC webhook and the dashboard need to face the internet.

## Decision

Deploy on a **single EU VPS** (recommended: Hetzner Falkenstein/Nuremberg) via `deploy/docker-compose.yml`:

- **Caddy is the only public surface** (80/443, auto-HTTPS). It exposes exactly two things:
  `dashboard.<domain>` → the dashboard, and `hooks.<domain>/webhook/shopify` → the orchestrator. Every
  other path on the webhook host returns 404. The orchestrator has **no published ports** — the
  `X-Rigo-Secret` API is reachable only on the private `rigo` bridge network. (Verified: `docker compose
  ps` shows no host mapping for the orchestrator; `/orders` via the edge → 404.)
- **Images:** multi-stage, built from the repo root. The orchestrator ships a self-contained `pnpm deploy
  --prod --legacy` bundle; the dashboard ships Next standalone (`outputFileTracingRoot` = repo root).
  Both pin **`node:24-bookworm-slim` by sha256 digest** (`node:sqlite` runs flagless on node 24 —
  verified). Non-root; `RIGO_DATA_DIR=/data` on a named volume.
- **Backups (WAL-safe — never raw-cp a live `.sqlite`):** Litestream streams both SQLite DBs continuously
  to an EU bucket; restic backs up the PDF store nightly. A `restore-validate.sh` drill (Litestream restore
  + `PRAGMA integrity_check` + restic check) must pass before go-live.
- **Monitoring:** Uptime Kuma (optional profile), a healthchecks.io dead-man's switch on the nightly job,
  and a NEEDS_REVIEW/ERROR_EMAIL digest alert.
- **Config + the production interlock live ONLY in `/opt/rigo/.env`** (root, 0600). The compose file never
  sets `RIGO_ENV`/`RIGO_CONFIRM_PRODUCTION`, so the default boot is sandbox + mock; production is a
  deliberate, one-file opt-in, and `buildContext` refuses to run a mock adapter in production.

## Consequences

- Strong data-residency posture (all PII/legal data on the EU VPS + EU bucket) without platform lock-in;
  re-deployable anywhere Docker runs.
- **`node:sqlite` is experimental** → the image digest is pinned and the runbook (deploy/README.md)
  requires re-running the suite + re-confirming `node:sqlite` before any Node bump.
- Single-node: no HA. Acceptable for the merchant's scale; the idempotency store assumes a single writer
  (ADR-002), which this topology guarantees.
- Implemented under `deploy/`; topology verified end-to-end in mock mode (114 tests unaffected).
