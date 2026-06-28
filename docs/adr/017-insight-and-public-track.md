# 017 — Analytics extension, live refresh, and the public tracking surface

- **Status:** Accepted
- **Date:** 2026-06-28
- **Deciders:** Rigo_sys build (completion roadmap, Phase 5)

## Context

Three read-only surfaces close out the roadmap: richer analytics, a live-updating panel, and a public
customer tracking page. None changes state, but the public page introduces the first unauthenticated
route — so the PII boundary must be airtight.

## Decision

- **Analytics** extend the existing PII-free `/stats` aggregation additively: `volumeByDay` (UTC day
  buckets, capped to the last 30 non-empty days to bound the `all` window), `successRate`, issued
  net/vat/gross over **DONE orders only** (decimal-exact `Money`), and top-5 `topFailureReasons`
  (stage + error code). Existing fields are unchanged.
- **Live refresh**: an adaptive client poller (`useLivePoll`, ~3s active / ~15s idle, pauses on a
  hidden tab, STOPS when nothing is processing) inside `OrderExplorer`, fed by a session-gated
  `GET /api/orders` proxy that returns the same masked projection. No SSE/WebSocket (matches the
  single-VPS topology). Filter/sort/selection state is preserved across refreshes.
- **Public `/track`**: a deliberately NARROW `PublicTrack` type — NOT `OrderProjection` — exposing only
  the order number, status + step labels, and the public BOX NOW tracking URL. It omits voucher, MARK,
  QR, iview and review. `GET /track/:n` is added to the auth-exempt set via a **narrow explicit
  pattern** `^/track/[^/]+$` (GET only) so the exemption can never broaden to a future `/track-admin`
  route. The dashboard reaches it through a SEPARATE server-only `lib/track.ts` that never sends
  `X-Rigo-Secret`; unknown orders return a generic 404 (no existence hint). A short `max-age=30`
  public cache is set since the response carries no PII.

## Consequences

- Tests assert: `GET /track/:n` succeeds with NO secret while sibling routes (`/orders/:n`,
  `/admin/audit`) still 401; the public body contains none of voucher/MARK/QR/iview/review or any
  customer field; an unknown order returns a generic 404. The `/api/orders` poll payload and the new
  `/stats` fields are PII-free; `issued` is decimal-exact over DONE only.
- Order-number enumeration is possible on the public page; it is mitigated by the generic 404 and the
  zero-identity response. A rate-limiter (no `@fastify/rate-limit` in the repo today) is a recommended
  follow-up. Live-poll cadence is acceptable load for a single operator (a cheap SQLite SELECT).
