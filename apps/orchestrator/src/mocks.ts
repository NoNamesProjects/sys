import { buildInvoicePayload, buildContactRequest, type OxygenCatalog } from '@rigo/oxygen';
import { computeOrderTotals, type Order } from '@rigo/core';
import type { EmailAttachments, EmailPort, LabelPort, LabelResult, ReceiptPort, ReceiptResult } from './ports.js';

/**
 * Mock adapters for mock-first development (no live credentials). Deterministic results so the
 * orchestrator + dashboard run end-to-end. NEVER used when RIGO_ENV=production.
 */

const fakePdf = (label: string) => new TextEncoder().encode(`%PDF-1.4\n% MOCK ${label}\n`);

function voucherFor(orderNumber: string): string {
  // deterministic 10-digit voucher derived from the order number
  let h = 0;
  for (const ch of orderNumber) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return (9_000_000_000 + (h % 1_000_000_000)).toString().slice(0, 10);
}

export class MockLabelAdapter implements LabelPort {
  buildRequest(order: Order): unknown {
    return { mock: true, orderNumber: order.orderNumber };
  }
  async createLabel(order: Order): Promise<LabelResult> {
    const voucher = voucherFor(order.orderNumber);
    return { voucher, deliveryRequestId: `mock-${order.orderNumber}`, trackingUrl: `https://boxnow.gr/track/${voucher}`, pdf: fakePdf(`label ${order.orderNumber}`) };
  }
}

export class MockReceiptAdapter implements ReceiptPort {
  constructor(private readonly catalog: OxygenCatalog) {}
  buildPayload(order: Order): unknown {
    return buildInvoicePayload(order, this.catalog);
  }
  async issue(order: Order): Promise<ReceiptResult> {
    // exercise the real pure mapper so dry-run/issue surface mapping errors even in mock mode
    buildContactRequest(order);
    buildInvoicePayload(order, this.catalog);
    const gross = computeOrderTotals(order).gross.toFixed2();
    const mark = `40000${voucherFor(order.orderNumber)}`;
    return {
      invoiceId: `mock-inv-${order.orderNumber}`,
      mark,
      qrUrl: `https://www.iview.gr/check/${order.orderNumber}`,
      iviewUrl: `https://www.iview.gr/check/${order.orderNumber}`,
      transmitted: true,
      pdf: fakePdf(`receipt ${order.orderNumber} total ${gross}`),
    };
  }
}

export class MockEmailAdapter implements EmailPort {
  public readonly sent: Array<{ to: string; attachments: EmailAttachments }> = [];
  async send(order: Order, attachments: EmailAttachments): Promise<{ messageId: string }> {
    this.sent.push({ to: order.customer.email, attachments });
    return { messageId: `mock-msg-${order.orderNumber}` };
  }
}

/** A mock catalog so mock-mode resolves every tax_id. */
export const MOCK_CATALOG: OxygenCatalog = {
  taxIdByVatCode: { 1: 'mock-tax-24', 2: 'mock-tax-13', 3: 'mock-tax-6', 7: 'mock-tax-0', 8: 'mock-tax-exempt' },
  paymentMethodIdByName: { card: 'mock-pm-card', cod: 'mock-pm-cod', bank: 'mock-pm-bank' },
  defaultPaymentMethodId: 'mock-pm-card',
  numberingSequenceIdBySeries: { '': 'mock-seq', A: 'mock-seq-A' },
  defaultNumberingSequenceId: 'mock-seq',
  branchIdByCode: { '0': 'mock-br-0' },
  defaultMeasurementUnitId: 'mock-mu',
};
