import { computeOrderTotals, type Order } from '@rigo/core';
import { BoxNowClient, type CreateDeliveryRequestInput } from '@rigo/boxnow';
import { OxygenClient, buildInvoicePayload, buildContactRequest, buildCreditNotePayload, type OxygenCatalog } from '@rigo/oxygen';
import type { EmailAttachments, EmailPort, LabelPort, LabelResult, ReceiptPort, ReceiptResult } from './ports.js';

export interface MerchantOrigin {
  contactName: string;
  contactNumber: string;
  contactEmail: string;
  locationId: string;
}

/** Maps an Order to a BOX NOW delivery request (single-parcel assumption — multi-parcel flagged). */
export function buildDeliveryRequest(order: Order, origin: MerchantOrigin): CreateDeliveryRequestInput {
  const gross = computeOrderTotals(order).gross.toFixed2();
  const cod = order.shipping.paymentMode === 'cod';
  return {
    orderNumber: order.orderNumber,
    invoiceValue: gross,
    paymentMode: order.shipping.paymentMode,
    amountToBeCollected: cod ? (order.shipping.codAmount ?? gross) : '0.00',
    notifyOnAccepted: origin.contactEmail,
    origin: { ...origin, locationId: order.shipping.originWarehouseId ?? origin.locationId },
    destination: {
      contactName: order.customer.name,
      contactNumber: order.customer.phone,
      contactEmail: order.customer.email,
      locationId: order.shipping.lockerId ?? '',
    },
    items: [
      {
        id: '1',
        name: `Order ${order.orderNumber}`,
        value: gross,
        compartmentSize: order.shipping.compartmentSize,
        weight: order.shipping.parcelWeight,
      },
    ],
  };
}

export class BoxNowLabelAdapter implements LabelPort {
  constructor(
    private readonly client: BoxNowClient,
    private readonly origin: MerchantOrigin,
  ) {}
  buildRequest(order: Order): unknown {
    return buildDeliveryRequest(order, this.origin);
  }
  async createLabel(order: Order): Promise<LabelResult> {
    const req = buildDeliveryRequest(order, this.origin);
    const res = await this.client.createDeliveryRequest(req);
    const pdf = await this.client.getParcelLabelPdf(res.voucher);
    return { voucher: res.voucher, deliveryRequestId: res.deliveryRequestId, trackingUrl: this.client.buildTrackingUrl(res.voucher), pdf };
  }
}

export class OxygenReceiptAdapter implements ReceiptPort {
  constructor(
    private readonly client: OxygenClient,
    private readonly catalog: OxygenCatalog,
  ) {}
  buildPayload(order: Order): unknown {
    return buildInvoicePayload(order, this.catalog);
  }
  async issue(order: Order): Promise<ReceiptResult> {
    const contact = await this.client.findOrCreateContact(buildContactRequest(order));
    const payload = buildInvoicePayload(order, this.catalog, { contactId: contact.id });
    const res = await this.client.createInvoice(payload);
    const pdf = await this.client.getInvoicePdf(res.id, 'a4');
    return {
      invoiceId: res.id,
      mark: res.mydata.mark,
      qrUrl: res.mydata.qrUrl,
      ...(res.iview_url ? { iviewUrl: res.iview_url } : {}),
      transmitted: res.mydata.status === true,
      pdf,
    };
  }
  async issueCreditNote(order: Order, original: { invoiceId?: string; mark?: string | null }): Promise<{ mark: string; creditNoteId?: string }> {
    const contact = await this.client.findOrCreateContact(buildContactRequest(order));
    const payload = buildCreditNotePayload(order, original, this.catalog, { contactId: contact.id });
    // Same never-retry-on-uncertain discipline as createInvoice (the client throws CREATE_UNCERTAIN).
    const res = await this.client.issueCreditNote(payload);
    const mark = res.mydata?.mark ?? (res.number != null ? String(res.number) : res.id);
    return { mark, ...(res.id ? { creditNoteId: res.id } : {}) };
  }
}

export interface NodemailerTransport {
  sendMail(opts: Record<string, unknown>): Promise<{ messageId: string }>;
}

export class SmtpEmailAdapter implements EmailPort {
  constructor(
    private readonly transport: NodemailerTransport,
    private readonly from: string,
  ) {}
  async send(order: Order, a: EmailAttachments): Promise<{ messageId: string }> {
    const markLine = a.mark ? `\nΜΑΡΚ παραστατικού: ${a.mark}` : '';
    const info = await this.transport.sendMail({
      from: this.from,
      to: order.customer.email,
      subject: `Η παραγγελία σας #${order.orderNumber} — απόδειξη & αποστολή BOX NOW`,
      text:
        `Αγαπητέ/ή ${order.customer.name},\n\n` +
        `Η παραγγελία σας ετοιμάστηκε.\n` +
        `Αριθμός αποστολής BOX NOW (voucher): ${a.voucher}\n` +
        `Παρακολούθηση: ${a.trackingUrl}${markLine}\n\n` +
        `Επισυνάπτονται η ετικέτα αποστολής και η νόμιμη απόδειξη.\n`,
      attachments: [
        { filename: `receipt-${order.orderNumber}.pdf`, content: Buffer.from(a.receiptPdf) },
        { filename: `label-${order.orderNumber}.pdf`, content: Buffer.from(a.labelPdf) },
      ],
    });
    return { messageId: info.messageId };
  }
}
