import { orderHash, isRigoError, type IdempotencyStore, type Order, type OrderRecord, type OrderStatus, type Logger } from '@rigo/core';
import { CREATE_UNCERTAIN } from '@rigo/oxygen';
import type { EmailPort, LabelPort, PdfStore, ReceiptPort } from './ports.js';

export interface ProcessDeps {
  store: IdempotencyStore;
  label: LabelPort;
  receipt: ReceiptPort;
  email: EmailPort;
  pdfStore: PdfStore;
  logger?: Logger;
}

export interface ProcessOptions {
  dryRun?: boolean;
}

export interface ProcessResult {
  orderNumber: string;
  status: OrderStatus;
  record?: OrderRecord;
  dryRun?: boolean;
  preview?: { label: unknown; receipt: unknown };
}

function errCtx(err: unknown): Record<string, unknown> {
  if (isRigoError(err)) return { code: err.code, message: err.safeMessage, retryable: err.retryable };
  return { message: err instanceof Error ? err.message : String(err) };
}

function result(order: Order, record: OrderRecord): ProcessResult {
  return { orderNumber: order.orderNumber, status: record.status, record };
}

/**
 * The per-order state machine. Strict order label → receipt → email, each gated on the previous
 * sub-step being DONE, so the partial-failure policy (ADR-004) is enforced structurally:
 *   - label fails        → FAILED (nothing issued)
 *   - receipt fails/unsure→ NEEDS_REVIEW (never email, never re-issue)
 *   - email fails        → ERROR_EMAIL (resend-only safe)
 * Idempotent: an ALREADY_DONE sub-step is reused without calling its port (proven by spy tests).
 */
export async function processOrder(order: Order, deps: ProcessDeps, opts: ProcessOptions = {}): Promise<ProcessResult> {
  const { store } = deps;
  const on = order.orderNumber;

  // Collapse CSV + webhook for the same order; mismatched content → IdempotencyConflictError (409).
  store.ensureOrder(on, orderHash(order));

  if (opts.dryRun) {
    const preview = { label: deps.label.buildRequest(order), receipt: deps.receipt.buildPayload(order) };
    const record = store.markDryRun(on);
    return { orderNumber: on, status: 'DRY_RUN_OK', record, dryRun: true, preview };
  }

  // ── 1. BOX NOW label ─────────────────────────────────────────────────────
  const labelClaim = store.begin(on, 'boxnow');
  if (labelClaim === 'CLAIMED') {
    try {
      const r = await deps.label.createLabel(order);
      await deps.pdfStore.save(on, 'label', r.pdf);
      store.complete(on, 'boxnow', { voucher: r.voucher, deliveryRequestId: r.deliveryRequestId, trackingUrl: r.trackingUrl });
    } catch (err) {
      deps.logger?.warn({ orderNumber: on, err: errCtx(err) }, 'label step failed');
      return result(order, store.fail(on, 'boxnow', errCtx(err))); // FAILED
    }
  } else if (labelClaim === 'IN_FLIGHT') {
    return result(order, store.getOrder(on)!); // another worker owns it
  }

  let record = store.getOrder(on)!;
  if (record.subSteps.boxnow !== 'DONE') return result(order, record);

  // ── 2. Oxygen receipt (ADR-007: never re-issue on uncertainty) ────────────
  const receiptClaim = store.begin(on, 'oxygen');
  if (receiptClaim === 'UNCERTAIN') {
    return result(order, store.getOrder(on)!); // NEEDS_REVIEW, reconcile manually
  }
  if (receiptClaim === 'CLAIMED') {
    try {
      const r = await deps.receipt.issue(order);
      await deps.pdfStore.save(on, 'receipt', r.pdf);
      if (!r.transmitted) {
        // Issued locally but myDATA rejected — never re-issue; surface for review with the id.
        return result(order, store.fail(on, 'oxygen', { invoiceId: r.invoiceId, reason: 'mydata-not-transmitted' }, { uncertain: true }));
      }
      store.complete(on, 'oxygen', { invoiceId: r.invoiceId, mark: r.mark, qrUrl: r.qrUrl, iviewUrl: r.iviewUrl ?? null });
    } catch (err) {
      const uncertain = isRigoError(err) && err.code === CREATE_UNCERTAIN;
      deps.logger?.warn({ orderNumber: on, uncertain, err: errCtx(err) }, 'receipt step failed');
      return result(order, store.fail(on, 'oxygen', errCtx(err), { uncertain })); // NEEDS_REVIEW
    }
  } else if (receiptClaim === 'IN_FLIGHT') {
    return result(order, store.getOrder(on)!);
  }

  record = store.getOrder(on)!;
  if (record.subSteps.oxygen !== 'DONE') return result(order, record);

  // ── 3. Email (both PDFs) ──────────────────────────────────────────────────
  const emailClaim = store.begin(on, 'email');
  if (emailClaim === 'CLAIMED') {
    try {
      const [labelPdf, receiptPdf] = await Promise.all([deps.pdfStore.load(on, 'label'), deps.pdfStore.load(on, 'receipt')]);
      const bx = record.results.boxnow ?? {};
      const ox = record.results.oxygen ?? {};
      const { messageId } = await deps.email.send(order, {
        voucher: String(bx.voucher ?? ''),
        trackingUrl: String(bx.trackingUrl ?? ''),
        mark: (ox.mark as string | null) ?? null,
        labelPdf: labelPdf ?? new Uint8Array(),
        receiptPdf: receiptPdf ?? new Uint8Array(),
      });
      store.complete(on, 'email', { messageId });
    } catch (err) {
      deps.logger?.warn({ orderNumber: on, err: errCtx(err) }, 'email step failed');
      return result(order, store.fail(on, 'email', errCtx(err))); // ERROR_EMAIL — resend safe
    }
  }

  return result(order, store.getOrder(on)!);
}

/**
 * Drain stranded IN_FLIGHT rows (crash recovery). Safe steps (boxnow/email) become FAILED so the
 * next run retries them (BOX NOW P410-recovers; email resend is safe). Oxygen becomes UNCERTAIN —
 * never auto-retried (ADR-007).
 */
export function reconcileStranded(store: IdempotencyStore, olderThanMs: number, ref: Date = new Date()): number {
  const stranded = store.findStranded(olderThanMs, ref);
  for (const rec of stranded) {
    if (rec.subSteps.oxygen === 'IN_FLIGHT') {
      store.fail(rec.orderNumber, 'oxygen', { reason: 'stranded-in-flight' }, { uncertain: true });
    }
    if (rec.subSteps.boxnow === 'IN_FLIGHT') {
      store.fail(rec.orderNumber, 'boxnow', { reason: 'stranded-in-flight' });
    }
    if (rec.subSteps.email === 'IN_FLIGHT') {
      store.fail(rec.orderNumber, 'email', { reason: 'stranded-in-flight' });
    }
  }
  return stranded.length;
}
