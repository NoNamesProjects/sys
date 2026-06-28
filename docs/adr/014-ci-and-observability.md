# 014 — CI pipeline, append-only audit_log, and audit retention

- **Status:** Accepted
- **Date:** 2026-06-28
- **Deciders:** Rigo_sys build (completion roadmap, Phase 1)

## Context

Two gaps blocked the "make it complete" roadmap. (1) There was **no CI**: `pnpm -r test` green was an
honour-system gate, so a regression could merge silently. (2) ADR-010 specifies an append-only
`audit_log` as the "lawful-basis trail" for state-changing operator actions, but **no such store
existed in code** — the invariant "every state-changing action writes an audit entry" was unmet, and
every later roadmap feature (bulk actions, edit/reprocess, credit notes) depends on it. Both had to
land before any new state-changing feature.

## Decision

- **CI** (`.github/workflows/ci.yml`) on **Node 25**: `pnpm install --frozen-lockfile → lint → build
  (packages) → typecheck → test → build (dashboard)`. Packages build before typecheck so the apps
  resolve `@rigo/*` dist types. A root `ci` script mirrors the sequence locally. A separate
  `backup-drill.yml` statically validates `deploy/*.sh` (`sh -n` + ShellCheck) and parses the
  compose/litestream files — no live S3, per ADR-012.
  - **Lint, not Prettier, is the style gate.** The existing codebase predates a Prettier baseline (it
    uses long lines Prettier's default would rewrap, and there is no `.prettierignore`), so `format:check`
    fails on ~97 pre-existing files. Reformatting the tree is deliberately left to its own cleanup PR
    rather than bundled here; ESLint (which passes) enforces correctness-level style in CI meanwhile.
- **`audit_log` store** (`packages/core/src/audit.ts`, `AuditLog`): env-namespaced SQLite in its **own
  file** `rigo-{env}-audit.sqlite` (the legal trail is isolated from the operational stores),
  **append-only** (insert + retention purge only — no update/delete), with `scrubForPersistence`
  applied **inside `append()`** so no call site can persist raw PII or an upstream body. Each row is
  `{action, actor, orderNumber, context, at}`; `actor` is a fixed role
  (`operator | webhook:shopify | webhook:boxnow | system`) — single-operator product, no per-user id.
- **Emission at the server/route layer, never inside `processOrder`**, so batch and resume paths write
  exactly one row per action (no double-counting). Wired actions: `order.process` (covers the n8n
  `POST /process-order`, each CSV-batch order, and the Shopify webhook), `order.retry`,
  `order.resend_email`, `batch.create`, `settings.update`, `admin.purge`, `shopify.fulfillment` (the
  external Shopify write-back), and `reconcile.stranded` (crash recovery — `reconcileStranded` now
  takes the audit appender explicitly; its `main.ts` caller passes `ctx.audit`).
- **Audit retention is SEPARATE from PII retention.** `AUDIT_RETENTION_DAYS` (default **3650**, i.e.
  10y) is distinct from `PDF_RETENTION_DAYS` (default 30). `purgeExpired` purges payloads/PDFs/order
  rows on the short PII-minimization window but the `audit_log` on its own long window — purging the
  lawful-basis trail on the short window would destroy the record ADR-010 requires.
- **Observability:** a PII-free `GET /metrics` (counts only) + `GET /admin/audit` (both behind
  `X-Rigo-Secret`), an `onResponse` request-log hook (path + status + ms only), and a periodic
  heartbeat log line.

## Consequences

- The audit invariant is now real and testable before Phases 2–4 ship; those phases treat `ctx.audit`
  as a live, non-optional dependency.
- Tests assert: PII fixtures passed to `append()` never survive into `list()`; `/admin/audit` and
  `/metrics` require the secret; the wired actions each emit exactly one row; and an audit row is **not**
  deleted by `purgeExpired` on the PDF window.
- The separate audit DB file and long retention window are a deliberate GDPR trade-off: the trail is a
  lawful-basis record (legitimate interest / legal obligation), not PII-minimized operational data. The
  knob remains the merchant's to tune.
- Node 25 is ahead of the repo's `>=22.5.0` engines floor; `node:sqlite` runs flagless there. A future
  Node bump still re-runs the suite + re-confirms `node:sqlite` (ADR-012).
