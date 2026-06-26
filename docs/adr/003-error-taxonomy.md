# 003 — One error taxonomy + HTTP error envelope

- **Status:** Accepted
- **Date:** 2026-06-26
- **Deciders:** Rigo_sys build

## Context

Three incompatible `RigoError` hierarchies appeared across designs, so `catch (BoxNowError)` in the
orchestrator would not match the class the provider package actually throws. Error envelopes and
retryability flags differed. Upstream error bodies (which echo recipient address/phone) were being put
verbatim into a `details` field destined for SQLite and HTTP responses — a PII leak outside the pino seam.

## Decision

One base `RigoError` in `@rigo/core`:

```
class RigoError extends Error {
  code: string;            // stable, namespaced (e.g. BOXNOW_P410, OXYGEN_VALIDATION, RIGO_VALIDATION)
  category: 'validation' | 'upstream' | 'transient' | 'config' | 'conflict';
  retryable: boolean;
  httpStatus: number;
  context?: Record<string, unknown>;  // SCRUBBED — never raw PII or raw upstream bodies
  safeMessage: string;     // operator-facing, PII-free
}
```

- Provider subclasses (`BoxNowError`, `OxygenError`, `EmailError`, `ValidationError`, `ConfigError`,
  `TransientError`, `IdempotencyConflictError`) live in core and are thrown by the provider packages
  (which depend on core). No package defines its own base.
- One HTTP envelope, one code namespace, used by orchestrator + n8n + dashboard:
  `{ ok: false, orderNumber, error: { code, message, retryable, details } }`.
- A single redaction-safe serializer produces `details`/`context`; raw upstream bodies and PII are
  scrubbed **before** an error is persisted or returned. `isRetryable(err)` is the one retry decision.

## Consequences

- The orchestrator can route on `category`/`retryable` deterministically.
- Tests assert a recipient phone/address in an upstream body never appears in `details` or the DB.
