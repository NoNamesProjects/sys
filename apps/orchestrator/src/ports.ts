import type { Order } from '@rigo/core';

/**
 * Ports the processOrder state machine depends on. Real adapters (BOX NOW / Oxygen / nodemailer)
 * live in adapters.ts; tests inject spies, so the state machine is verified with zero HTTP.
 */

export interface LabelResult {
  voucher: string;
  deliveryRequestId: string;
  trackingUrl: string;
  pdf: Uint8Array;
}

export interface LabelPort {
  /** Pure preview for dry-run (no network). */
  buildRequest(order: Order): unknown;
  createLabel(order: Order): Promise<LabelResult>;
}

export interface ReceiptResult {
  invoiceId: string;
  mark: string | null;
  qrUrl: string | null;
  iviewUrl?: string;
  /** false = issued locally but myDATA rejected/not transmitted → NEEDS_REVIEW, never re-issue. */
  transmitted: boolean;
  pdf: Uint8Array;
}

export interface ReceiptPort {
  /** Pure preview for dry-run (no network). */
  buildPayload(order: Order): unknown;
  issue(order: Order): Promise<ReceiptResult>;
  /**
   * Phase C — issue a credit note (return) referencing the ORIGINAL issued document. Operator-
   * confirmed, NEVER automatic. Follows the same never-retry-on-uncertain discipline as issue().
   * Optional: a provider that cannot issue credit notes simply omits it (the route then 409s).
   */
  issueCreditNote?(order: Order, original: { invoiceId?: string; mark?: string | null }): Promise<{ mark: string; creditNoteId?: string }>;
}

export interface EmailAttachments {
  voucher: string;
  trackingUrl: string;
  mark: string | null;
  labelPdf: Uint8Array;
  receiptPdf: Uint8Array;
}

export interface EmailPort {
  send(order: Order, attachments: EmailAttachments): Promise<{ messageId: string }>;
}

/**
 * Phase B (4) — failure alerts. The orchestrator fires this when an order TRANSITIONS into a
 * problem status. The event is deliberately PII-FREE: only the order number, the derived status,
 * and a PII-free step/reason — never the customer name/email/phone/address.
 */
export interface AlertEvent {
  orderNumber: string;
  status: 'NEEDS_REVIEW' | 'ERROR_EMAIL' | 'FAILED';
  step?: string;
  reason?: string;
}

export interface NotifierPort {
  notify(e: AlertEvent): Promise<void>;
}

export type PdfKind = 'label' | 'receipt';

export interface PdfStore {
  save(orderNumber: string, kind: PdfKind, bytes: Uint8Array): Promise<void>;
  load(orderNumber: string, kind: PdfKind): Promise<Uint8Array | null>;
}

/** In-memory PdfStore for tests/dry environments. */
export class MemoryPdfStore implements PdfStore {
  private readonly map = new Map<string, Uint8Array>();
  private key(orderNumber: string, kind: PdfKind) {
    return `${orderNumber}:${kind}`;
  }
  async save(orderNumber: string, kind: PdfKind, bytes: Uint8Array): Promise<void> {
    this.map.set(this.key(orderNumber, kind), bytes);
  }
  async load(orderNumber: string, kind: PdfKind): Promise<Uint8Array | null> {
    return this.map.get(this.key(orderNumber, kind)) ?? null;
  }
}
