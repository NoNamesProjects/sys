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
