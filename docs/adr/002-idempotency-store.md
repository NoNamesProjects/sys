# 002 — One env-namespaced IdempotencyStore

- **Status:** Accepted
- **Date:** 2026-06-26
- **Deciders:** Rigo_sys build

## Context

Two ingestion paths (CSV batch + Shopify webhook) can process the same `orderNumber` concurrently, and
re-runs must never re-issue a legal document or a duplicate voucher. Designs diverged: one wide table vs
two tall tables; step names `boxnow|oxygen|email` vs `label|receipt|email`; `begin()` returning a claim
signal vs `void`; status stored vs derived. **Critical landmine:** the DB path was not namespaced by
environment — a sandbox/dry-run marks a real `orderNumber` DONE, then a later production run for that
same order short-circuits to **0 creates and silently never issues the real document**.

## Decision

One store in `@rigo/core`, driver `node:sqlite` (Node ≥22.5) behind a small interface (`better-sqlite3`
is a drop-in fallback):

- One wide table `order_idempotency` with sub-step columns; step vocabulary is **`boxnow | oxygen | email`**.
- `begin(orderNumber, step)` is an **atomic conditional UPDATE** returning `CLAIMED | ALREADY_DONE | IN_FLIGHT`
  (the orchestrator needs `IN_FLIGHT` to lose a concurrency race safely — TOCTOU-free).
- Two-phase: `begin` writes PENDING/IN_FLIGHT → `complete`/`fail` finalizes. Overall status is **derived**
  from sub-steps, never stored independently.
- **Env namespacing is mandatory:** the DB file is `rigo-<sandbox|production>.sqlite` AND every row carries
  an `env` column; the reader refuses to return or claim a row from a different env.
- A canonical `orderHash` (stable hash of the normalized Order) lets the CSV and webhook paths **collapse
  to one** record instead of conflicting; a *different* hash for the same `orderNumber` raises
  `IdempotencyConflictError`.
- `findStranded()` surfaces rows left IN_FLIGHT (crash between create and commit) for the reconciler.

## Consequences

- Single-writer assumption (one orchestrator process). Multi-instance scaling needs a server DB later.
- Request-spy tests prove ALREADY_DONE ⇒ 0 upstream creates; double-`begin` ⇒ exactly one CLAIMED.
- The env guard is covered by a test that writes a sandbox row and asserts a production reader skips it.
