import { createHmac, timingSafeEqual } from 'node:crypto';
import { parseOrder, type Order, type OrderInput } from '@rigo/core';

/** Verify a Shopify webhook HMAC over the raw request body. */
export function verifyShopifyHmac(rawBody: Buffer | string, hmacHeader: string | undefined, secret: string): boolean {
  if (!hmacHeader) return false;
  const digest = createHmac('sha256', secret).update(rawBody).digest('base64');
  const a = Buffer.from(digest);
  const b = Buffer.from(hmacHeader);
  return a.length === b.length && timingSafeEqual(a, b);
}

interface ShopifyLineItem {
  title: string;
  sku?: string;
  quantity: number;
  price: string; // unit price (often tax-inclusive in GR)
  tax_lines?: Array<{ rate?: number; price?: string }>;
}

interface ShopifyOrder {
  name?: string;
  order_number?: number | string;
  created_at?: string;
  email?: string;
  taxes_included?: boolean;
  customer?: { first_name?: string; last_name?: string; phone?: string };
  shipping_address?: { name?: string; phone?: string; address1?: string; city?: string; zip?: string };
  line_items?: ShopifyLineItem[];
  note_attributes?: Array<{ name: string; value: string }>;
  financial_status?: string;
}

function noteAttr(order: ShopifyOrder, key: string): string | undefined {
  return order.note_attributes?.find((a) => a.name.toLowerCase() === key.toLowerCase())?.value;
}

/** Map a vat rate (e.g. 0.24) to our VatCategory key. */
function vatCategoryFromRate(rate: number | undefined): OrderInput['lines'][number]['vatCategory'] {
  if (rate === undefined) return 'STANDARD_24';
  if (rate >= 0.235) return 'STANDARD_24';
  if (rate >= 0.125) return 'REDUCED_13';
  if (rate >= 0.055) return 'SUPER_REDUCED_6';
  return 'ZERO_0';
}

/**
 * Map a Shopify orders/paid payload to the normalized Order.
 *
 * STORE-SPECIFIC UNKNOWNS (TODO-confirm-with-merchant, see Phase 9): how the BOX NOW locker id is
 * captured at checkout (assumed note_attribute "boxnow_locker_id"), whether prices are tax-inclusive
 * (uses `taxes_included`), and the per-product myDATA E3 classification (left to the order defaults).
 * Net is derived from the (possibly tax-inclusive) unit price using the line's tax rate.
 */
export function mapShopifyOrder(raw: unknown): Order {
  const order = raw as ShopifyOrder;
  const taxIncluded = order.taxes_included ?? true;
  const lines: OrderInput['lines'] = (order.line_items ?? []).map((li) => {
    const rate = li.tax_lines?.[0]?.rate ?? 0.24;
    const vatCategory = vatCategoryFromRate(rate);
    const unitGross = Number(li.price);
    const unitNet = taxIncluded ? unitGross / (1 + rate) : unitGross;
    return {
      description: li.title,
      ...(li.sku ? { sku: li.sku } : {}),
      kind: 'goods' as const,
      quantity: li.quantity,
      unitNetValue: unitNet.toFixed(4),
      vatCategory,
    };
  });

  const lockerId = noteAttr(order, 'boxnow_locker_id') ?? noteAttr(order, 'locker_id');
  const afm = noteAttr(order, 'afm') ?? noteAttr(order, 'vat_number');
  const name = order.shipping_address?.name ?? ([order.customer?.first_name, order.customer?.last_name].filter(Boolean).join(' ') || 'Πελάτης');

  const input: OrderInput = {
    orderNumber: String(order.name ?? order.order_number ?? '').replace(/^#/, ''),
    issueDate: order.created_at ? order.created_at.slice(0, 10) : undefined,
    isInvoice: Boolean(afm),
    customer: {
      name,
      email: order.email ?? '',
      phone: order.shipping_address?.phone ?? order.customer?.phone ?? '',
      vatNumber: afm ?? null,
      address: {
        line1: order.shipping_address?.address1,
        city: order.shipping_address?.city,
        postalCode: order.shipping_address?.zip,
      },
    },
    lines,
    paymentStatus: order.financial_status === 'paid' ? 'paid' : 'unpaid',
    shipping: { paymentMode: 'prepaid', ...(lockerId ? { lockerId } : {}) },
  };
  return parseOrder(input);
}
