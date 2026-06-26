# 004 — One OrderStatus enum + chip map

- **Status:** Accepted
- **Date:** 2026-06-26
- **Deciders:** Rigo_sys build

## Context

Three status enums appeared (`COMPLETED` vs `DONE`, `NEW` vs `RECEIVED`, an invented `ERROR_LABEL` no
producer emits). The dashboard cannot render a status the orchestrator never sends.

## Decision

One enum in `@rigo/core`, derived from sub-step state, plus one status→chip map (Greek labels + the
prototype's semantic colours):

| status        | Greek (Αποστολή)   | chip colour      | meaning                                            |
| ------------- | ------------------ | ---------------- | -------------------------------------------------- |
| `PENDING`     | Σε αναμονή         | idle / grey      | not started                                        |
| `IN_PROGRESS` | Σε εξέλιξη         | indigo `#3a4a8a` | a sub-step is running                              |
| `DONE`        | Ολοκληρώθηκε       | green `#0e7a6b`  | label + receipt + email all succeeded              |
| `NEEDS_REVIEW`| Χρειάζεται έλεγχο  | terra `#b5642e`  | label OK but receipt failed/uncertain — never email |
| `ERROR_EMAIL` | Σφάλμα email       | terra `#b5642e`  | label + receipt OK, email failed — resend is safe   |
| `FAILED`      | Απέτυχε            | terra `#b5642e`  | label step failed — nothing issued                  |
| `DRY_RUN_OK`  | Δοκιμή OK          | indigo           | dry-run validated; no external calls made           |

Overall status is computed by `deriveOverallStatus(subSteps)` — there is no independently-stored status.

## Consequences

- The dashboard's status chips and the orchestrator's projections share this one map.
- `NEEDS_REVIEW` vs `ERROR_EMAIL` is the load-bearing distinction that gates which recovery action the
  review queue offers (retry-issue vs resend-email-only).
