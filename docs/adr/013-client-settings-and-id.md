# 013 — Per-client settings store + PII-safe client identity

- **Status:** Accepted
- **Date:** 2026-06-26
- **Deciders:** Rigo_sys build (dashboard clients/stats work)

## Context

The dashboard gained a per-client (recipient) section and a company statistics section. Both need to
group orders **by customer** and surface per-recipient preferences — but the dashboard must never
receive customer identity (ADR-010), and the idempotency store deliberately holds no PII (ADR-002).
The only place raw customer data lives is `order_payloads` in the orchestrator's repo (lawful basis:
fulfilment; git-ignored; retention-purged). "Client" is not a first-class entity in this one-merchant
product — orders carry a recipient, nothing more.

## Decision

- **"Client" = order recipient, keyed by a PII-safe stable id.** `clientId = sha256(normalizedPhone |
  lowercased(email)).slice(0,12)`, computed **only inside the orchestrator** (`src/clients.ts`) from the
  stored `Order`. The raw phone/email never leave the process; the dashboard sees only the hash id and a
  masked label `Πελάτης #abcdef`.
- **Aggregation is server-side and PII-free.** `GET /clients`, `GET /clients/:id`, and `GET /stats`
  join `order_payloads` (PII) to the masked idempotency records and emit only hash ids, masked labels,
  counts, statuses, timestamps, and decimal-string money (`computeOrderTotals` + `Money`, ADR-001).
  `OrderProjection` is **not** widened. Tests assert no recipient name/email/phone appears in any of
  these responses.
- **Per-client settings** (default payment mode, preferred locker, auto-send-email, free-text note) are
  persisted in a new `client_settings(client_id, settings_json, …)` table in the existing repo
  (`src/repo.ts`), keyed by the same hash. Exposed via `GET`/`PATCH /clients/:id/settings`. The note is
  operator-authored handling text, explicitly not a place for customer PII.
- **Channel provenance** (`csv` | `shopify` | `api`) is recorded on `order_payloads` via an idempotent
  `source` column migration, feeding the stats channel split.

## Consequences

- The settings store is bound to the ADR-010 retention window: when a client's payloads are purged the
  hash can no longer be re-derived, so orphaned `client_settings` rows may remain. Acceptable — they hold
  no PII and are keyed by an irreversible hash; a future purge can sweep settings with no surviving payload.
- The hash is a pseudonymous identifier, not reversible to the customer; it is safe to render and to use
  as a URL segment in the dashboard.
- No new PII channel is introduced; this reinforces ADR-010 rather than amending it.
