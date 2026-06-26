# 010 — PII-to-DB redaction + PDF retention

- **Status:** Accepted
- **Date:** 2026-06-26
- **Deciders:** Rigo_sys build

## Context

pino redaction only covers logs. Upstream error bodies echo recipient address/phone and were flowing,
unredacted, into SQLite `error_json`/`result_json` and the HTTP error envelope. Generated PDFs contain
customer PII and a legal MARK and sit on disk. Greek customer data is GDPR personal data; the receipt is a
legal tax record.

## Decision

- One **redaction-safe serializer** (`scrubForPersistence`) is applied to anything written to DB columns
  (`error_json`, `result_json`) and to HTTP `error.details`. It strips raw upstream bodies and known PII
  paths (email, phone, address, vatNumber, name) — only safe identifiers (orderNumber, voucher, MARK,
  status, error code) survive.
- `REDACT_PATHS` (pino) and the persistence scrubber share one source-of-truth path list in `@rigo/core`.
- PDFs are stored under a permissioned, git-ignored `pdf-store/` (0700). A `PDF_RETENTION_DAYS` purge job
  deletes expired PDFs **and** the matching PII-bearing order-log rows.
- An append-only `audit_log` records state-changing operator actions and any explicit PII "reveal" in the
  dashboard (lawful-basis trail).

## Consequences

- Tests assert a recipient phone/address embedded in a simulated upstream error never lands in the DB or
  the error envelope.
- The dashboard serves PII via a server-side masked projection; the only unmasked channel is the audited
  reveal.
- Retention/lawful-basis specifics remain the merchant's call; the knobs are configurable, not baked in.
