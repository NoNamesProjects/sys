# BOX NOW Partner API — findings

Verified against the official Partner manual PDF (`boxnow.gr/media/hidden/BoxNow API Manual (v.7.2).pdf`;
internal title page self-identifies as **Partner API 1.65** — a real filename/version discrepancy to
confirm with `ict@boxnow.gr`) plus the live docs and Shopify App Store listing.

## Confirmed

| Topic | Detail |
|-------|--------|
| Auth | `POST /api/v1/auth-sessions` body `{grant_type:"client_credentials", client_id, client_secret}` → `{access_token, token_type:"Bearer", expires_in:3600}`. No refresh token — re-auth on expiry. 401 = expired/invalid, 403 = account disabled. |
| Base URL | issued **per-merchant** with credentials (not printed in the manual) — read from the onboarding email (`sales@boxnow.gr`). Stage vs Production differ. |
| Create shipment | `POST /api/v1/delivery-requests` — `orderNumber` (unique), `invoiceValue`, `paymentMode` `prepaid\|cod`, `amountToBeCollected`, `origin/destination {contactName, contactNumber, contactEmail, locationId}`, `items[] {id, name, value, compartmentSize 1-3, weight}`. → `{id, parcels:[{id}]}` where `parcels[].id` is the **10-digit voucher**. |
| Label | `GET /api/v1/parcels/{id}/label.{pdf\|zpl}`. All-in-one: `GET /api/v1/delivery-requests/{orderNumber}/label.pdf`. Multi-parcel merge: `POST /api/v1/labels:search`. |
| Simple create | `POST /api/v1/simple-delivery-requests` returns label URLs inline. |
| Locations | `GET /api/v1/origins`, `GET /api/v1/destinations` on dedicated hosts `locationapi-{stage,production}.boxnow.gr` (Any APM origin = locationId `"2"`). |
| Closest locker | `POST /api/v2/delivery-requests:checkAddressDelivery` (v1 deprecated). |
| Cancel | `POST /api/v1/parcels/{id}:cancel` — only while state `New`. |
| Track | `GET /api/v1/parcels` (limit ≤100). States: new, intransit, in-final-destination, delivered, returned, expired-return, cancelled, lost… |
| Error codes | P405 phone (force `+30…`), P406 compartmentSize 1-3, **P410 orderNumber conflict (idempotency signal)**, P408 amount 0–5000, P411/P416 COD eligibility, P421 weight, P442 limit ≤100, P401/P402 location refs. |
| Official Shopify app | "Box Now" by Think Plus — free, Greece + Cyprus, not Built-for-Shopify certified. |

## Still open / to confirm against the issued account

(Do not block the build; the client's error extractor + endpoints are tolerant and flagged in code.)

1. **Exact error envelope** — whether the P-code lives at `body.code`, `body.errors[].code`, or in `message`. `extractPCode` checks all three; confirm against a recorded error response (`TODO-confirm-with-fixture`).
2. **All-in-one label path casing** — manual shows both `delivery-requests/{orderNumber}/label.pdf` (hyphen) and `deliveryrequests/...` (no hyphen). Verify against the issued base URL.
3. **`amountToBeCollected` unit/type** — euros vs minor units, string vs number (ADR-008). The client sends decimal-string euros; **pin from a recorded sandbox response before production** (off-by-100 risk).
4. **`weight` unit** (grams assumed) and **`item.value`** semantics (net/gross).
5. **Public tracking URL** format for a voucher (config template `BOXNOW_TRACKING_URL_TEMPLATE`).
6. **COD eligibility / home-address rules** (P411/P416) — per-account, surfaced as runtime errors.
7. **`getByOrderNumber` recovery path** — the P410 recovery looks up `GET /api/v1/parcels?orderNumber=`; confirm this filter returns the existing parcel in the issued account.

Sources: BOX NOW Partner API manual (v7.2 / spec 1.65); `boxnow.gr/en/docs/api/partner-api/*`;
`apps.shopify.com/box-now`.
