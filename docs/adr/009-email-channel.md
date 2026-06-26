# 009 — Email channel = nodemailer SMTP

- **Status:** Accepted
- **Date:** 2026-06-26
- **Deciders:** Rigo_sys build

## Context

Email could be Gmail API or SMTP. The choice fixes the result shape (`messageId`), the config keys, the
contract-test skip signal, and the double-send guard. The deploy host is undecided (host-agnostic).

## Decision

- **nodemailer SMTP** via the store's own mailbox (`SMTP_HOST/PORT/SECURE/USER/PASS/FROM`). Host-agnostic
  and works with cPanel/host mail, matching the merchant's likely setup.
- The email sub-step is two-phase: it records the returned `messageId` on success, so a resume/resend
  after a transient failure cannot double-send (resend is only offered for `ERROR_EMAIL`).
- The optional n8n operator-summary email may use a Gmail node — that is a separate, non-customer channel.
- The customer email carries both PDFs (BOX NOW label + Oxygen receipt) and the voucher/tracking + MARK.

## Consequences

- `EmailError` (core taxonomy) is retryable; `ERROR_EMAIL` never blocks a successfully-issued document.
- Contract tests skip when `SMTP_HOST` is absent; a fake transport is used in unit tests.
