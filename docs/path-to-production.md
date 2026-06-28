# Path to production

Rigo_sys is architecturally complete and green in **mock mode** (114 tests). Going live is gated almost
entirely on **credentials + AADE/accountant declarations**, not new architecture. Research resolved every
structural unknown except **three store-specific facts** that one live Shopify test order + one Oxygen
sandbox call will pin: (a) the exact order attribute key holding the BOX NOW locker id, (b) whether the
BOX NOW fulfillment order is merchant-managed (so we can write tracking, ADR-011), (c) Oxygen's literal
`POST /invoices` required-field set + whether `mydata.mark` is synchronous.

This complements `rollout-checklist.md` (the credential/go-live gates). It lists what only you can do, and
the build status.

## User actions (only you can do these — start the longest-lead ones first)

1. **AADE / Oxygen declarations (longest lead — START NOW, with your accountant):** in the myDATA portal —
   authorize **Oxygen Pelatologio** as your transmission provider (Oxygen must accept within 10 days),
   file the "Δήλωση Αποκλειστικής Διαβίβασης μέσω Παρόχου", and the acceptance declaration. A missing/late
   declaration means issued documents aren't legally transmitted.
2. **Oxygen subscription:** ERP Pro (or OxygenONE) with the provider service so the account exposes the REST
   API. Request a **sandbox** key from `support@oxygen.gr`; generate the **production** key in
   app.pelatologio.gr later. Confirm any per-document/MARK volume cap.
3. **Accountant sign-off (blocks correct issuance):** default retail type **11.1 ΑΛΠ** (goods) vs **11.2 ΑΠΥ**
   (services) per SKU; per-line VAT (24→cat 1, 13→cat 2, 6→cat 3); the E3/myDATA classifications (AADE 8.8/8.9);
   the branch code (single-location e-shop = **0**); and `PDF_RETENTION_DAYS` (GDPR minimization vs tax-record
   retention).
4. **Shopify custom app:** Settings → Apps → Develop apps (no PCD approval needed). Scopes `read_orders` +
   `write_merchant_managed_fulfillment_orders`. Generate the Admin token + the `orders/paid` webhook HMAC.
5. **One decisive live test order:** place a real order using the BOX NOW shipping method + a selected locker,
   fetch it via the Admin API, and record (a) the **exact attribute key** holding the locker id → set
   `SHOPIFY_BOXNOW_LOCKER_ATTR_KEY`, and (b) each `fulfillmentOrder`'s assignment (merchant-managed vs assigned
   to a BOX NOW fulfillment service). Disable the BOX NOW app's voucher/fulfillment feature (ADR-011).
6. **BOX NOW creds** (stage then prod) from `sales@boxnow.gr`; **SMTP** mailbox; an **EU host** (recommended:
   Hetzner Falkenstein/Nuremberg VPS — sign the self-serve DPA).

## Build status (no credentials needed)

| Item | Status |
|------|--------|
| Config-driven Shopify locker/ΑΦΜ resolver (loud failure on unresolved locker) | ✅ done (`shopify.ts`) |
| Shopify fulfillment write-back (`fulfillmentCreate` + tracking) + preflight (2024-10 rule) | ✅ done (`shopify-client.ts`) |
| Webhook → process → write fulfillment (token-gated, idempotent, candidate-field logging) | ✅ done (`server.ts`) |
| ADR-010 retention purge: PDFs **+ PII order-log rows + payloads**, daily scheduler + `POST /admin/purge` | ✅ done |
| Per-line `mydata_document_type` (11.1 goods / 11.2 services) + VAT resolver | ✅ already in `@rigo/oxygen` payload mapper |
| EU deploy artifacts (Dockerfiles, docker-compose, Caddyfile — orchestrator internal, only webhook+dashboard exposed) | ✅ done (`deploy/`, ADR-012; topology verified) |
| Backups (Litestream for the WAL DBs + restic for pdf-store) + monitoring (Uptime Kuma, NEEDS_REVIEW digest) | ✅ done (`deploy/`: litestream.yml, backup/restore/digest scripts) |
| Operational queue: bulk actions + edit & fix-and-reprocess of a stuck order | ✅ done (mock) (`server.ts`, dashboard) |
| BOX NOW delivery tracking: `POST /webhook/boxnow` (HMAC) + `delivery_state` enum/labels | ✅ done (mock) (`delivery.ts`, `server.ts`) |
| Failure alerts: `NotifierPort` with email / Telegram / mock channels | ✅ done (mock) (`notifiers.ts`) |
| Analytics `GET /stats` + audit-log viewer `GET /audit` | ✅ done (mock) (`server.ts`, dashboard) |
| Returns / credit-notes (operator-confirmed) `POST /orders/:n/credit-note` | ✅ done (mock) |
| Public zero-PII customer tracker `GET /track/:n` (secret-exempt, rate-limited) + live auto-refresh | ✅ done (mock) |
| CI (`.github/workflows/ci.yml`, Node 24) + Prometheus `GET /metrics` (secret-gated) + `scripts/backup.mjs` (SQLite `VACUUM INTO`) | ✅ done |
| Pin the `[NEEDS LIVE KEY]` items via the contract tests | ⏳ needs sandbox keys |

## Phases (mirrors `rollout-checklist.md`)

0. **Parallel kickoff** — you start the AADE/Oxygen declarations + Shopify app + the one test order; I finish
   the buildable seams (deploy + backups). Gate: tests green; `/health/env` = mock; the test order's locker key
   + fulfillment assignment recorded in ADR-011.
1. **EU deploy skeleton (still mock)** — ✅ **DONE** (`deploy/`, ADR-012): Dockerfiles (digest-pinned
   node:24), docker-compose + Caddy (orchestrator internal, only webhook + dashboard exposed — verified),
   Litestream WAL replication + restic + restore-validate, NEEDS_REVIEW digest, in-app retention purge.
   Remaining for this phase: provision the actual Hetzner box + bucket (user action) and `docker compose up`.
2–4. **BOX NOW stage → Oxygen sandbox → integrated sandbox end-to-end** — load creds, run the contract tests to
   pin the `[NEEDS LIVE KEY]` items, force each partial failure.
5. **Production, one document first** — `RIGO_ENV=production` + `RIGO_CONFIRM_PRODUCTION=yes`; boot must read all
   `live`; issue one real low-value order, reconcile it in app.pelatologio.gr + myDATA + the Shopify fulfillment;
   then scale.

## Top risks (carried from the design critic)

- **MARK integrity** — never email a "receipt" without a MARK; `mydata.status:false`/`mark==null` → `NEEDS_REVIEW`.
- **Double-vouchering** — physically disable the BOX NOW app's voucher feature (ADR-011).
- **`node:sqlite` is experimental** — pin `node:24` by digest; re-run the suite before any Node bump.
- **WAL backups** — never raw-`cp` a live `.sqlite`; use Litestream/`.backup` and validate a restore before go-live.
