# 008 — COD amount unit/type + gross reconciliation

- **Status:** Accepted (pending live fixture pin)
- **Date:** 2026-06-26
- **Deciders:** Rigo_sys build

## Context

`amountToBeCollected` could be off by 100× if euros vs integer-minor-units is guessed, and the JSON type
(string vs number) is unconfirmed. Real money is collected at the locker.

## Decision

- Treat `amountToBeCollected` as **euros, sent as a decimal string** (the manual's examples use string
  euros, e.g. `"25.50"`). This is marked `// TODO-confirm-with-fixture` and **pinned from a recorded
  sandbox create-response** in Phase 2/9 before any production use.
- The orchestrator validates `codAmount == computed invoice gross` (gross including VAT). What `codAmount`
  includes (shipping?) is explicit: for launch it equals the order's line gross; shipping is handled
  separately and flagged.
- `paymentMode='prepaid'` ⇒ `amountToBeCollected = "0.00"`.

## Consequences

- A divergence between `codAmount` and computed gross raises a `ValidationError` before any label is
  created — no unreconciled collection amount ships.
- The unit/type is one of the `[NEEDS LIVE KEY]` items gated in Phase 9.
