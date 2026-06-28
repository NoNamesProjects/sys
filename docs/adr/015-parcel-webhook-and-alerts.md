# 015 — BOX NOW delivery webhook + pluggable failure alerts

- **Status:** Accepted
- **Date:** 2026-06-28
- **Deciders:** Rigo_sys build (completion roadmap, Phase 3)

## Context

After an order is issued, the operator had no post-fulfilment awareness: no parcel delivery state, and
no proactive signal when an order lands in a non-OK terminal state (NEEDS_REVIEW / ERROR_EMAIL /
FAILED). Both must be added without weakening the PII or no-auto-reissue invariants.

## Decision

- **BOX NOW delivery webhook** (`POST /webhook/boxnow`): HMAC-verified exactly like the Shopify webhook
  (auth-exempt via the `/webhook/` prefix), but **read-side only** — the handler records parcel state
  and never calls `processOrder` / `store.begin|complete|fail`, so it can never trigger a re-issue.
  PII is dropped at the `mapBoxNowEvent` boundary: only voucher / orderNumber / normalized state /
  timestamp are extracted (a callback may echo recipient name/phone/address — none is persisted).
  State is stored append-only in an env-namespaced `parcel_events` SQLite store and surfaced as an
  optional PII-free `parcel` block on the order projection (`/orders`, `/orders/:n`, `/batches/:id`).
  If a callback carries only a voucher, the order is resolved via `IdempotencyStore.findByVoucher`.
- **Failure alerts** (`AlertPort`): a `MockAlertAdapter` (default / unconfigured), `SmtpAlertAdapter`
  (reuses the existing nodemailer transport but sends to **`ALERT_EMAIL_TO`, the operator — never the
  order recipient**), and a `TelegramAlertAdapter`. The alert seam runs at the server layer after a
  terminal status, best-effort (never throws out, never changes status), deduped per
  `orderNumber+status`. The `AlertEvent` carries only `{orderNumber, status, stage, errorCode}` and is
  rendered without any customer field.
- **Interlock scope.** The production-refuses-mocks interlock is **document-adapter only**
  (boxnow/oxygen/email): a mock there would silently fail to issue a legal document. Alerts are
  observability, not a legal document, so a mock alerter in production only logs a loud **warning**
  (it does not brick boot). `mode.alerts` is surfaced in `/health/env`. The BOX NOW webhook needs only
  a deterministic mock signer for tests — no live/mock outbound adapter pair.

## Consequences

- Tests assert: a webhook body deliberately carrying recipient PII leaves no trace in `parcel_events`,
  the order projection, or the audit row; the handler never re-processes the order; an alert fires once
  for a failing order, dedupes on retry, never fires for DONE, and the rendered SMTP subject/body are
  PII-free.
- Each persisted parcel event writes a `parcel.event` audit row (actor `webhook:boxnow`); each fired
  alert writes an `alert.sent` row (actor `system`).
- Exact BOX NOW signature header and state vocabulary are isolated in `verifyBoxNowWebhook` /
  `normalizeParcelState` (unknown states map to `unknown` but are still stored), to be pinned from the
  provider docs or one live callback before go-live. Rate-limiting and alert throttling/digest are
  noted as follow-ups.
