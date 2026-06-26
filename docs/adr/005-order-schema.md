# 005 — Canonical Order schema (the only definition)

- **Status:** Accepted
- **Date:** 2026-06-26
- **Deciders:** Rigo_sys build

## Context

The Order shape was redefined in several packages with breaking differences (shipping flat vs nested;
`vatCategory` a string vs a closed enum; no goods-vs-services axis even though Oxygen needs it to pick
`rp/rs` and `11.1/11.2`; no defined `tax_id` match key). myDATA correctness depends on these.

## Decision

One Zod schema in `@rigo/core` is the only `Order`. Highlights:

- Money fields (`unitNetValue`, `codAmount`) are **decimal strings** (reject the Greek comma — that is an
  ingestion-layer concern); validated `> 0`.
- `vatCategory` is a **closed enum** carrying `{ rate, aadeVatCategory }` — this is the defined match key
  the Oxygen client uses to resolve a runtime `tax_id` (core never hardcodes account `tax_id`s).
- Each line carries **`kind: 'goods' | 'services'`** (default `goods`) → drives `rp`/`11.1` vs `rs`/`11.2`
  (and `p`/`1.1` vs `s`/`2.1` for B2B), plus `e3Classification`/`e3Category` (shape-checked, not enum-locked).
- Shipping fields nested under `shipping` (`lockerId`, `originWarehouseId`, `paymentMode`, `codAmount`,
  `compartmentSize` 1–3, `parcelWeight`).
- Cross-field rules (superRefine): email required; `isInvoice ⇒ vatNumber`; ≥1 line; positive amounts;
  `paymentMode='cod' ⇒ codAmount>0` and `'prepaid' ⇒ no codAmount`; phone coerced to `+30…` (BOX NOW P405);
  `compartmentSize ∈ {1,2,3}` (P406); ≤100 lines (P442).
- `issueDate` = the order's **paid date**, date-only, interpreted **Europe/Athens** (UTC→Athens conversion
  owned here so late-evening orders get the correct AADE date).
- VAT catalog for launch = standard **24/13/6/0/exempt**; island-reduced rates are out of scope and
  configurable (confirm with the merchant's accountant).

## Consequences

- `parseOrder` throws a `ValidationError` with a PII-free issue list (paths + codes, never the offending
  PII value). `safeParseOrder` returns a discriminated result for the HTTP 422 path.
- Goods-vs-services and the VAT catalog are explicit, configurable assumptions — not silent defaults.
