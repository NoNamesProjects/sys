# Oxygen Pelatologio API — findings

The Oxygen API is **fully documented after all**. `docs.oxygen.gr` is a Swagger UI whose
`swagger-initializer.js` loads a complete live OpenAPI 3.1.1 spec at
**`https://docs.oxygen.gr/oxygen-api.json`** (title *Oxygen Pelatologio API*, version **1.14.0**, 41
endpoints). That file is **vendored + sha-pinned** at `packages/oxygen/spec/oxygen-api.json`
(`…oxygen-api.json.sha256`) and TypeScript types are generated from it (`pnpm --filter @rigo/oxygen gen:types`).

Everything below was read from that spec and confirmed by live probes (HTTP 401 without a key proves
host + auth). Items still needing a sandbox key to confirm exact behaviour are marked **[NEEDS LIVE KEY]**.

## Confirmed

| Question | Answer |
|----------|--------|
| Base URL + version | `https://sandbox-api.oxygen.gr/v1` (sandbox) · `https://api.oxygen.gr/v1` (production) |
| Auth header | `Authorization: Bearer <api-key>` **and** `Accept: application/json`. Not `X-Api-Key`/`apikey`. |
| Errors | 401 auth · 404 missing · 422 validation (`errors` keyed by field). Laravel-style pagination (`page`, `per_page≤2000`). |
| Create document | `POST /invoices` — issues **both** receipts and invoices. |
| Receipt vs invoice | `document_type` enum: `rp` retail goods receipt, `rs` retail services receipt, `p` B2B invoice (goods/mixed), `s` B2B services invoice. |
| myDATA type | string `mydata_document_type` (free per AADE table 8.1) — `"11.1"` / `"11.2"` (retail) · `"1.1"` / `"2.1"` (invoice). |
| `is_paid` | `true` marks the document paid + auto-creates a receipt. |
| Line items `items[]` | `code, description, quantity, unit_net_value, tax_id, discount_type/value, net_amount_pre_discount, net_amount, vat_amount, measurement_unit_id, mydata_classification_category` (AADE 8.8), `mydata_classification_type` (AADE 8.9). |
| Contacts | `POST /contacts` (required `type` 1=private/2=company, `is_client`, `is_supplier`, `country`; conditional `name`/`surname` or `company_name`/`vat_number`/`tax_office`). Lookup `GET /contacts?vat=&code=&email=&id=`. |
| VAT helpers | `GET /vat-check?vat=` (GSIS) · `GET /vies?vat=&country_code=` (EU). |
| PDF | `GET /invoices/{id}/pdf?template=a4\|a4_landscape\|80mm` → `application/pdf`. |
| MARK / QR | response `mydata.{status, mark, uid, qrUrl, authentication_code, errors}` + top-level `iview_code` / `iview_url`. |
| Account IDs | fetch first via `GET /taxes`, `/payment-methods`, `/numbering-sequences`, `/branches`, `/measurement-units` (see `packages/oxygen/src/catalog.ts`). |

## Still open / [NEEDS LIVE KEY]

These do not block the build (mock-first), but must be confirmed against a sandbox key before production
(gated in Phase 9 of the rollout checklist):

1. **How a sandbox API key is obtained** — likely `app.pelatologio.gr` → API (ERP Pro), or `support@oxygen.gr`.
2. **Minimal required fields for `POST /invoices`** — top-level `required` is empty (conditional validation). Confirm whether `contact_id` is mandatory for B2B and optional for retail, and whether `payment_method_id`/`items` are mandatory (probe sandbox 422s).
3. **`mydata_document_type` values** — confirm the literal strings match AADE table 8.1 and whether it is auto-derived when `null`.
4. **Synchronous vs async myDATA** — whether `mydata.mark` is populated in the 201 or filled asynchronously (then we'd poll). The client treats `mydata.status === false` as not-transmitted → `NEEDS_REVIEW`.
5. **`qrUrl` vs `iview_url`** — which to print as the QR (the client captures both).
6. **Field names** of the catalog objects (`/taxes` rate/category, `/payment-methods` name, `/numbering-sequences` series) — the bootstrap reader is tolerant; confirm live.
7. **Rate limits** — not documented in the spec.
8. **External-reference reconciliation** — the spec shows no idempotency key/ref-search, so ADR-007 stands: `POST /invoices` is never retried and the `orderNumber` is stamped in `comments` for manual reconciliation.

Sources: `https://docs.oxygen.gr/oxygen-api.json` (primary); live 401 probes on both base URLs; the public
Postman collection (`postman.com/crimson-sunset-989977/oxygen`) and the WooCommerce plugin (corroborating).
