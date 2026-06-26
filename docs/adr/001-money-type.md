# 001 — One Money type: decimal.js with decimal-string I/O

- **Status:** Accepted
- **Date:** 2026-06-26
- **Deciders:** Rigo_sys build

## Context

Receipts are legal tax documents; a mis-rounded net/VAT/gross is a real myDATA compliance problem. JS
`number` drifts (`0.1 + 0.2`). Component designs disagreed: core proposed a `decimal.js` value object;
the orchestrator proposed integer-minor-units (cents); the Oxygen client serialized via
`Number(money.toFixed(2))` — the very float-in-tax-path the others forbid. Unit prices can legitimately
carry more than 2 decimals (e.g. `10.3450`), so integer-cents storage truncates before multiplication.

## Decision

Exactly one `Money` value object in `@rigo/core`, backed by `decimal.js`:

- I/O is **decimal strings** (`"10.34"`), never JS numbers. CSV/n8n hand us strings anyway.
- A single rounding seam: `round2()` = `ROUND_HALF_UP`, scale 2, EUR.
- Per-line then sum: `lineNet = round2(unit × qty − discount)`, `lineVat = round2(lineNet × rate)`;
  invoice totals are the **sum of already-rounded per-line values** (this is what AADE validates per
  line — rounding at invoice level drifts a cent and gets rejected).
- `allocate(weights)` distributes a remainder cent (largest-remainder) so splits re-sum exactly.
- `toNumber()` exists but is lossy and **banned in the tax path** (eslint `no-restricted-syntax` warns).
- Per-provider wire serializers are explicit and pinned by fixture (Oxygen vs BOX NOW string/number).

## Consequences

- The orchestrator's integer-cents Money is deleted; every package imports `@rigo/core` Money.
- Exact-arithmetic tests (per-line HALF_UP, >2-decimal price, allocate re-sums, cross-currency throws).
- `decimal.js` is a tiny pure-JS dep — no native build, keeps the host-agnostic decision intact.
