# 011 — BOX NOW app = locker capture only; Rigo_sys = sole voucher + fulfillment writer

- **Status:** Accepted
- **Date:** 2026-06-26
- **Deciders:** Rigo_sys build (go-live research)

## Context

The official "Box Now" Shopify app (Think Plus) can both (a) show the locker picker at checkout and
(b) create vouchers + fulfillments itself. Two facts surfaced in research:

1. **Double-issuance risk** — if both the BOX NOW app and Rigo_sys create a voucher/fulfillment for the
   same order, you get duplicate parcels and conflicting tracking.
2. **The 2024-10 fulfillment rule** — an app can only create a fulfillment for an order at a
   *merchant-managed* location (or a fulfillment service it owns). If the BOX NOW app registers itself as
   a fulfillment service and orders are *assigned* to it, Rigo_sys is **blocked** from writing tracking.

Also confirmed: a **store-admin custom app** (Settings → Apps → Develop apps) reads order/customer PII
(name/email/phone/address, `note_attributes`) with scope `read_orders` and writes tracking with
`write_merchant_managed_fulfillment_orders` — **no Protected Customer Data approval** is required (that
gate is only for Partner-distributed apps). This does not remove GDPR duties.

## Decision

- Use the BOX NOW app/widget **only** for the locker picker at checkout; **disable its voucher/fulfillment
  creation**. Rigo_sys (`@rigo/boxnow`) is the **single** voucher + fulfillment + tracking writer. Never run
  two voucher creators on one order.
- Rigo_sys reads the order via a custom app token, resolves the locker id (config-driven —
  `SHOPIFY_BOXNOW_LOCKER_ATTR_KEY`, store-specific), issues the voucher + myDATA receipt, then writes the
  voucher back via `fulfillmentCreate` + `trackingInfo` — but only after a **preflight** confirms a
  fulfillment order supports `CREATE_FULFILLMENT` (merchant-managed). If none does, it logs and skips
  rather than failing.
- Two store-specific facts are pinned from **one live test order** before relying on the real-time path:
  the exact locker attribute key, and whether the BOX NOW fulfillment order is merchant-managed.

## Consequences

- The CSV/dashboard path is unaffected and works today; the Shopify webhook path is hardened and
  mock-gated until the token + the one test order land.
- `apps/orchestrator/src/shopify.ts` (config-driven resolver, loud failure on an unresolved locker) and
  `shopify-client.ts` (preflight + idempotent fulfillment write) implement this; covered by tests.
