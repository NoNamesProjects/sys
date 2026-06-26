# 006 — Orchestrator HTTP surface + single auth scheme

- **Status:** Accepted
- **Date:** 2026-06-26
- **Deciders:** Rigo_sys build

## Context

The dashboard design called a batch/order-query/health-env/PDF API and a bearer scheme that the
orchestrator design never exposed (it only had per-order endpoints + a shared-secret header). As specified,
the dashboard was unbuildable against the orchestrator.

## Decision

Define the orchestrator HTTP surface **once**, covering both the n8n path and everything the dashboard
needs, with one auth scheme.

- **Auth:** a single `X-Rigo-Secret` shared-header (server-to-server only: n8n and the dashboard's Next.js
  server layer; the browser never holds it). Timing-safe compare.
- **Per-order:** `POST /process-order`, `POST /orders/:n:process`, `POST /create-label`, `POST /issue-receipt`,
  `POST /orders/:n:resend-email`, `POST /orders/:n:retry`.
- **Query/projection (PII-masked):** `GET /orders` (filtered list), `GET /orders/:n`,
  `GET /orders/:n/label.pdf`, `GET /orders/:n/receipt.pdf`.
- **Batches:** `POST /batches:dry-run`, `POST /batches`, `GET /batches/:id`.
- **Ops:** `GET /healthz`, `GET /health/env` (env + credential **presence**, never values),
  `POST /webhook/shopify` (HMAC, idempotent, fast-200 + async worker).
- Implies an **order/batch query projection** in the store and a permissioned **PDF store**.
- **CSV parsing lives in `@rigo/core`** (shared by the dashboard upload via `/batches:dry-run`; available
  to n8n too).

## Consequences

- The dashboard imports the request/response types from `@rigo/core` and Zod-validates responses at its
  boundary, so schema drift surfaces as a test failure, not a runtime surprise.
- Every dashboard-consumed endpoint has a contract test in Phase 6.
