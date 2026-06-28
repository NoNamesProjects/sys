# 016 — Operator-confirmed credit notes (returns)

- **Status:** Accepted
- **Date:** 2026-06-28
- **Deciders:** Rigo_sys build (completion roadmap, Phase 4)

## Context

Returns require issuing a credit note (πιστωτικό) against an already-issued myDATA receipt. A credit
note is itself a legal document, so the ADR-007 "never auto-reissue" rule must extend to it, and it
must never be created automatically.

## Decision

- **Operator-confirmed only.** `issueCreditNote` lives outside `processOrder` and is reached solely via
  the authed `POST /orders/:n/credit-note` with a constrained `reason` enum (return / cancellation /
  error_correction) and a two-step dashboard confirmation. It refuses (409) unless the oxygen receipt
  is `DONE` — there must be a real receipt to credit — and writes no success audit on a refusal.
- **Separate state, not a 4th sub-step.** Credit-note state is a SEPARATE optional column
  (`creditnote_state` / `creditnote_result`, idempotent migration), NOT a member of `SUB_STEPS`. This
  keeps `SubStepStates`, `rowToRecord`, `findStranded`, `purgeOlderThan`, the stats failing-stage, and
  the projection untouched, and — critically — `deriveOverallStatus` is unchanged: a `DONE` delivery
  never flips to `NEEDS_REVIEW` because of an optional later credit note (golden-tested).
- **No-auto-reissue (ADR-007 extension).** `OxygenClient.createCreditNote` mirrors `createInvoice`: it
  is never retried; a non-422/401/404 outcome is `CREATE_UNCERTAIN`. `issueCreditNote` claims via
  `beginCreditNote` BEFORE any HTTP call (CLAIMED/ALREADY_DONE/UNCERTAIN/IN_FLIGHT), so a retry after
  an uncertain or completed credit note makes ZERO additional `create()` calls (tested). A
  myDATA-unconfirmed credit note becomes `UNCERTAIN` and is surfaced for manual reconciliation;
  `reconcileStranded` marks a stranded credit note `UNCERTAIN`, never reclaimable.
- **Mock-first.** `CreditNotePort` ships a deterministic `MockCreditNoteAdapter` and a live
  `OxygenCreditNoteAdapter` (gated by the existing oxygen credential). The production-refuses-mocks
  interlock now lists `creditnote` (a legal document); `mode.creditnote` is surfaced in `/health/env`.
- The credit-note PDF is stored in the permissioned `FilePdfStore` (`creditnote` kind) exactly like a
  receipt, served at `GET /orders/:n/creditnote.pdf`; the projection carries only a PII-free
  `creditNote` block. Each issuance writes a `creditnote.issue` / `creditnote.issue_uncertain` /
  `creditnote.refused` audit row.

## Consequences

- Tests assert: `deriveOverallStatus` is unchanged for all sub-step tuples; a credit note never alters
  the overall status; a second request issues zero duplicates; an UNCERTAIN credit note is never
  re-issued; issuance is refused without an issued receipt; and the response/audit are PII-free.
- **Open (confirm in an Oxygen/AADE sandbox before go-live):** the exact `mydata_document_type`
  (5.1 vs 5.2 / correlated-MARK handling), whether credit notes need a separate numbering sequence in
  the catalog, and that full-refund (all original lines) is the intended MVP — operator-selected
  partial refunds are deferred.
