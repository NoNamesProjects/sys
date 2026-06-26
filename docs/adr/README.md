# Architecture Decision Records

Immutable, numbered decisions. To reverse one, add a new ADR and mark the old "Superseded by NNN".
These ten lock the **cross-cutting contracts** that live exactly once in `@rigo/core`, so the
provider packages, the orchestrator, the n8n workflow, and the dashboard all integrate without
re-defining Money / the idempotency store / errors / the Order shape.

| #   | Title                                         | Status   |
| --- | --------------------------------------------- | -------- |
| 001 | One Money type (decimal.js, decimal strings)  | Accepted |
| 002 | One env-namespaced IdempotencyStore           | Accepted |
| 003 | One error taxonomy + HTTP envelope            | Accepted |
| 004 | One OrderStatus enum + chip map               | Accepted |
| 005 | Canonical Order schema (the only definition)  | Accepted |
| 006 | Orchestrator HTTP surface + X-Rigo-Secret     | Accepted |
| 007 | Oxygen non-idempotent: no retry on POST /invoices | Accepted |
| 008 | COD amount unit/type + gross reconciliation   | Accepted |
| 009 | Email channel = nodemailer SMTP               | Accepted |
| 010 | PII-to-DB redaction + PDF retention           | Accepted |
| 011 | BOX NOW app = locker capture only; Rigo = sole writer | Accepted |
| 012 | Single-VPS EU deployment topology              | Accepted |

Why these exist: a multi-agent design review found the components had each invented their own Money,
idempotency store, and error types — they would not have type-checked together, and two legal/financial
defects (Oxygen double-issue, sandbox marking production orders done) were unguarded. Phase 0 forces the
single definitions below before any feature code.
