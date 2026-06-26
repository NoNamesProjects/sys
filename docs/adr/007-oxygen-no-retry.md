# 007 — Oxygen is non-idempotent: never retry POST /invoices

- **Status:** Accepted
- **Date:** 2026-06-26
- **Deciders:** Rigo_sys build

## Context

Highest-severity risk in the system. Oxygen `POST /invoices` issues an irreversible legal myDATA MARK and
has no documented idempotency key and no confirmed search-by-external-reference. A generic
retry-on-timeout wrapper, or a crash between the `201` and the local DONE commit, can issue a **second**
legally-marked receipt that can only be undone with a credit note.

## Decision

- `POST /invoices` (and any other document-creating Oxygen POST) is **excluded from the retry/timeout
  wrapper** — zero automatic retries. A test asserts 0 retries on a simulated timeout.
- On an ambiguous timeout/uncertain outcome after the create, the orchestrator transitions the order to
  `NEEDS_REVIEW` (`RECEIPT_UNCERTAIN`) and **never re-issues** automatically.
- Stamp `orderNumber` into the invoice `description`/`comments` as a human-reconciliation breadcrumb.
- Do **not** add `setOxygenClientRef`/a ref-search reconcile path unless a sandbox test proves Oxygen
  echoes/searches a client reference. Until then, reconciliation is manual via the review queue + the
  breadcrumb (documented in the rollout checklist runbook).
- Safe/idempotent reads (catalog GETs, contact lookup, PDF fetch) may be retried normally.

## Consequences

- Slightly more `NEEDS_REVIEW` items on flaky networks — the correct trade for never double-issuing a tax
  document. The dashboard review queue makes resolving them a one-click, calm operation.
