# Sandbox → Production rollout checklist

Sandbox-only until every box below is checked. The system **refuses to boot in production** unless
`RIGO_ENV=production` **and** `RIGO_CONFIRM_PRODUCTION=yes`, and refuses to run any mock adapter in production.

## Stage 1 — Prove the mock flow (no credentials)
- [ ] `pnpm install && pnpm -r test` — all suites green (idempotency: 0 duplicate creates on re-run).
- [ ] Start the orchestrator (`pnpm --filter @rigo/orchestrator start`) → `GET /health/env` shows `mode: mock`.
- [ ] `POST /batches/dry-run` with a sample CSV → previews + validation errors, **no** issuance.
- [ ] `POST /batches` with the sample CSV → all `DONE`; re-run → still `DONE`, **0** new vouchers.
- [ ] Dashboard renders the batch, the 4-step pipeline, and the (empty) review queue; no customer PII in any response.

## Stage 1b — EU deploy skeleton (built; still mock) — `deploy/` + ADR-012
- [ ] Provision the EU VPS + object-storage bucket; DNS `dashboard.<domain>` + `hooks.<domain>` → the box.
- [ ] `cp deploy/.env.example /opt/rigo/.env` (chmod 600); set `RIGO_DOMAIN`, `ACME_EMAIL`, secrets, S3/restic. Leave the production block commented.
- [ ] `docker compose -f deploy/docker-compose.yml up -d --build` → `docker compose ps` shows the **orchestrator with no host port**; `https://dashboard.<domain>` serves; `hooks.<domain>/webhook/shopify` reaches the orchestrator, other paths → 404.
- [ ] **`./deploy/restore-validate.sh` passes** (Litestream restore + `PRAGMA integrity_check` + restic check) — proves backups are restorable *before* go-live.
- [ ] Host cron wired: `backup-pdfs.sh` (nightly + healthchecks ping) and `needs-review-digest.sh`.

## Stage 2 — BOX NOW stage
- [ ] Obtain `OAUTH_CLIENT_ID` / `OAUTH_CLIENT_SECRET` / `API_URL` from `sales@boxnow.gr` (Stage).
- [ ] Set `BOXNOW_*` + `MERCHANT_*` + `BOXNOW_ORIGIN_LOCATION_ID` in `.env`.
- [ ] `pnpm --filter @rigo/boxnow test` with creds present → the `contract.sandbox` test creates a real Stage voucher + label PDF.
- [ ] **Pin** `amountToBeCollected` unit/type and the error-envelope P-code location from the recorded responses (ADR-008, BOXNOW_API_FINDINGS §3/§1).

## Stage 3 — Oxygen sandbox
- [ ] Request a sandbox API key from Oxygen (`app.pelatologio.gr` → API, or `support@oxygen.gr`).
- [ ] Set `OXYGEN_API_KEY` (sandbox). `RIGO_ENV` stays `sandbox` → base URL is `sandbox-api.oxygen.gr/v1`.
- [ ] Run `oxygen:bootstrap` / the catalog test → confirm `/taxes` etc. field names; the catalog resolves a `tax_id` for standard VAT.
- [ ] `pnpm --filter @rigo/oxygen test` with the key → a sandbox B2C receipt **and** a B2B invoice each return a `mydata.mark` + `qrUrl` + a retrievable PDF.
- [ ] Resolve the **[NEEDS LIVE KEY]** items in `OXYGEN_API_FINDINGS.md` (required fields, `mydata_document_type`, sync-vs-async MARK).
- [ ] Confirm with the merchant's **accountant**: VAT categories per product, E3 classifications, payment-method codes, goods-vs-services per line.

## Stage 4 — Integrated sandbox end-to-end
- [ ] Process 2–3 real orders through the orchestrator (sandbox) → both PDFs attach, MARK on the receipt, email caught.
- [ ] Force each partial failure and confirm the policy: receipt-fail → `NEEDS_REVIEW` (no email); email-fail → `ERROR_EMAIL` (resend-only); label-fail → `FAILED`.
- [ ] Reconcile: every order ends `DONE` or a specific `NEEDS_REVIEW`/`ERROR_*` — no blanks.

## Stage 5 — Go live (one document first)
- [ ] Set `RIGO_ENV=production` + `RIGO_CONFIRM_PRODUCTION=yes` + production `OXYGEN_API_KEY` + BOX NOW Production creds + real SMTP.
- [ ] Confirm boot log says **🔴 PRODUCTION** and `mode` is all `live` (boot throws if any adapter is still mock).
- [ ] Issue **one** real low-value order → reconcile it in `app.pelatologio.gr` and confirm it appears in myDATA.
- [ ] Then scale. Watch the `NEEDS_REVIEW` count; never let a half-complete order ship.

## Standing
- [ ] Secrets stay in `.env` (git-ignored); HTTPS only; PDFs + idempotency DB on a permissioned EU host.
- [ ] `PDF_RETENTION_DAYS` purge runs; the reconciler drains stranded in-flight rows.
- [ ] B2B e-invoicing mandate (2026) obligations confirmed with the accountant.

Built this session (no go-live gate — informational):
- **CI** — `.github/workflows/ci.yml` lints, builds, and tests the whole monorepo on **Node 24** (every push + PR; `node:sqlite` runs flaglessly there).
- **`GET /metrics`** — Prometheus text exposition, **secret-gated** (`x-rigo-secret`, not in the public allowlist); aggregate order/uptime gauges only, zero PII.
- **`scripts/backup.mjs`** — dependency-free SQLite **`VACUUM INTO`** snapshot of the env-namespaced DBs + the PDF store, with snapshot pruning. A portable complement to the existing `deploy/backup-pdfs.sh` + `deploy/restore-validate.sh`, not a replacement.
