# Rigo_sys — Greek Shopify order automation

Per order: generate a **BOX NOW** parcel-locker label, issue a legal Greek **myDATA** receipt/invoice via
**Oxygen Pelatologio**, email the customer the voucher + receipt PDF, and log the result — safely and
idempotently (no duplicate legal documents, decimal-exact VAT).

Two entry points share one engine: a **CSV batch** (via n8n or the dashboard) now, and a **Shopify
`orders/paid` webhook** for real time. The admin dashboard is **«Αποστολή»**.

## Monorepo

```
packages/core    @rigo/core        the shared kernel: Money (decimal.js), the Order schema, the
                                    env-namespaced idempotency store, error taxonomy, PII redaction,
                                    config, CSV parser, status map. Every cross-cutting contract lives here once.
packages/boxnow  @rigo/boxnow      BOX NOW Partner API client (token cache, idempotent create, labels)
packages/oxygen  @rigo/oxygen      Oxygen myDATA client + pure buildInvoicePayload (types from the vendored spec)
apps/orchestrator @rigo/orchestrator  the processOrder state machine + Fastify HTTP API + Shopify webhook
apps/dashboard   @rigo/dashboard   the Αποστολή Next.js ops UI
n8n/                               importable CSV workflow + build doc
docs/adr/                          the 10 locked cross-cutting decisions
```

Architecture and the binding rules are in `docs/adr/`; the API surfaces in `OXYGEN_API_FINDINGS.md` /
`BOXNOW_API_FINDINGS.md`; going live is `docs/rollout-checklist.md`.

## Quick start (mock mode — no credentials needed)

```bash
pnpm install
pnpm -r test            # 99 tests across core/boxnow/oxygen/orchestrator

# build the packages, then run the orchestrator (defaults to SANDBOX, mock adapters)
pnpm -r --filter "./packages/*" build && pnpm --filter @rigo/orchestrator build
RIGO_SHARED_SECRET=dev RIGO_DATA_DIR=./data pnpm --filter @rigo/orchestrator start  # :8080

# in another shell — the dashboard
cd apps/dashboard && pnpm build
ORCHESTRATOR_URL=http://localhost:8080 RIGO_SHARED_SECRET=dev pnpm start            # :3000
```

Upload `n8n/sample-orders.csv` in the dashboard (Νέα παρτίδα), or:

```bash
curl -s -X POST localhost:8080/batches -H 'x-rigo-secret: dev' -H 'content-type: application/json' \
  -d "$(python3 -c 'import json;print(json.dumps({"csv":open("n8n/sample-orders.csv").read()}))')"
```

## How the safety works

- **Idempotency** — every order is keyed on `orderNumber` with a two-phase, env-namespaced SQLite ledger.
  A re-run reuses stored results and issues **zero** new documents/vouchers. CSV and webhook collapse to one
  record via a canonical hash.
- **Never double-issue** — Oxygen `POST /invoices` is excluded from all retries; an uncertain outcome →
  `NEEDS_REVIEW`, never a second MARK (ADR-007).
- **Partial-failure policy** — label fails → `FAILED`; receipt fails → `NEEDS_REVIEW` (never email); email
  fails → `ERROR_EMAIL` (resend-only is safe). The dashboard review queue makes each a one-click fix.
- **Decimal-exact money** — `Money` (decimal.js), per-line `ROUND_HALF_UP`, totals = sum of rounded lines.
- **PII** — secrets are env-only; logs and DB columns are redacted; the dashboard serves a masked projection;
  PDFs live in a permissioned, retention-purged store.
- **Production interlock** — defaults to sandbox; refuses to boot production without `RIGO_CONFIRM_PRODUCTION=yes`
  and refuses to run a mock adapter in production.

## Configuration

Copy `.env.example` → `.env` (git-ignored). Without `BOXNOW_*` / `OXYGEN_API_KEY` / `SMTP_HOST`, the matching
adapter runs in deterministic **mock** mode and live contract tests auto-skip.

## Status

All four backend packages are built and tested. The Oxygen and BOX NOW halves run against recorded
fixtures today; dropping in stage/sandbox credentials flips them to live and activates the
`contract.sandbox` tests.

On top of that, the full **operational roadmap** is now built in **mock mode** (uncommitted, branch
`claude/code-project-prompt-koykt6`): bulk actions over the review queue; edit & fix-and-reprocess of a
stuck order; **BOX NOW delivery tracking** (webhook + a `delivery_state` enum); **failure alerts** (a
`NotifierPort` with email / Telegram / mock channels); **analytics** (`/stats`); an **audit-log viewer**
(`/audit`); **returns / credit-notes** (operator-confirmed); live auto-refresh; and a **public, zero-PII
customer tracker** (`/track`). Plus CI (`.github/workflows/ci.yml`), a Prometheus `GET /metrics`, and
`scripts/backup.mjs`.

New endpoints:

- `GET /stats` — analytics
- `GET /audit` — audit-log viewer
- `POST /orders/bulk-action` — bulk actions over the queue
- `POST /orders/:n/edit` — edit & fix-and-reprocess a stuck order
- `POST /orders/:n/credit-note` — operator-confirmed returns / credit-notes
- `POST /webhook/boxnow` — BOX NOW delivery-state webhook (HMAC-verified)
- `GET /track/:n` — **public**, zero-PII customer tracker (secret-exempt, rate-limited)
- `GET /metrics` — Prometheus text exposition (secret-gated, aggregate counts only)

See the rollout checklist before issuing any production document.
