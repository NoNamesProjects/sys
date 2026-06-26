# n8n workflow — CSV → BOX NOW + Oxygen → Email → Log

`workflow.json` is an importable n8n workflow. It is a **thin orchestration layer**: the correctness
(idempotency, decimal math, the partial-failure policy, the Oxygen no-retry rule) lives once in the
`@rigo/orchestrator` HTTP service. n8n owns ingestion, the per-row loop, and the Google-Sheets write-back.

## Import

n8n → **Workflows → Import from File** → `workflow.json`. Then set:

- **Config** node → `orchestratorUrl` (default `http://localhost:8080`); `sharedSecret` reads `$env.RIGO_SHARED_SECRET`.
- **Read CSV from Disk** → the CSV path (default `./orders.csv`).
- **Google Sheets** (two nodes) → connect your Google credential and set the spreadsheet ID + `Log` sheet.

## Node-by-node

| # | Node | Purpose / settings |
|---|------|--------------------|
| 1 | **When clicking Test** (Manual Trigger) | Dev trigger. For production, swap to a **Schedule Trigger** so `workflowStaticData` persists and you can run unattended. |
| 2 | **Config** (Edit Fields) | One place for `orchestratorUrl` + `sharedSecret`. Flipping sandbox→prod is one URL change. |
| 3 | **Read CSV from Disk** (Read/Write Files from Disk) | Reads the CSV into binary. |
| 4 | **Extract From File** | Operation **Extract From CSV** → one item per row (flat columns). |
| 5 | **Loop Over Items** (Split in Batches) | **Batch Size 1** — isolates each order so one failure can't corrupt the batch. |
| 6 | **Build Order JSON** (Code) | Maps the flat CSV row to the normalized Order. Single line per order; for multi-line orders use the batch route (below). |
| 7 | **Orchestrator /process-order** (HTTP Request) | `POST {orchestratorUrl}/process-order`, header `X-Rigo-Secret`. **Retry On Fail = OFF**, **On Error = Continue (using error output)**. Timeout 60 s. |
| 8 | **Log: write-back (success)** (Google Sheets) | **Append or Update**, matched on `orderNumber` → writes `status, voucher, mark, trackingUrl, qrUrl, updatedAt`. Idempotent: re-runs update the row in place. |
| 9 | **Log: write-back (error)** (Google Sheets) | The HTTP node's **error output** → writes `status=ERROR_INFRA` + the error. |

Both write-back nodes loop back to **Loop Over Items** for the next order.

## Two binding rules (from the build's verified gotchas)

1. **Never combine Retry-On-Fail with Continue-on-error-output on the HTTP node** (n8n issue #10763): a
   successful retry is still routed to the error output. So Retry is **OFF** here — all retries live inside
   the orchestrator (BOX NOW transient retries; Oxygen `POST /invoices` is deliberately never retried).
2. **The orchestrator owns idempotency.** Re-running the whole CSV is safe: a finished order returns its
   stored result and issues **0** new documents/vouchers. The `status` column is your reconciliation view —
   every row should end `DONE` or a specific `NEEDS_REVIEW`/`ERROR_*`.

## Timeout reconciliation

A single order's chain (BOX NOW create + label + Oxygen contact + invoice + PDF + email) normally completes
in a few seconds, well under the 60 s node timeout. If a live call ever exceeds it, the order may still have
been issued — the orchestrator's idempotency store means a re-run **resumes** it (skipping done sub-steps)
rather than re-issuing. An order whose receipt outcome is uncertain lands in `NEEDS_REVIEW`, never silently
shipped.

## Alternative: batch route (multi-line orders, large files)

Instead of the per-row loop, POST the whole CSV once and fan out the results:

```
POST {orchestratorUrl}/batches      body: { "csv": "<file contents>" }
→ { batchId, orders: [ projections ], errors: [...] }
```

Then **Split Out** the `orders` array → Google Sheets append-or-update. This uses the core CSV parser
(multi-line orders supported) and the same idempotency. Use **`/batches/dry-run`** first to preview the
mapped payloads without issuing anything.

## Operator summary (optional)

Add a **Filter** (`status` is `NEEDS_REVIEW` or starts with `ERROR`) → **Gmail / Send Email** to alert the
operator with the list to review. Keep customer PII out of that summary (use orderNumber + status only).
