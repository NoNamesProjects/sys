import { createHmac, timingSafeEqual } from 'node:crypto';
import { parseOrder, ValidationError, type Order, type OrderInput } from '@rigo/core';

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
  id?: number | string;
  admin_graphql_api_id?: string;
  name?: string;
  order_number?: number | string;
  created_at?: string;
  email?: string;
  taxes_included?: boolean;
  customer?: { first_name?: string; last_name?: string; phone?: string };
  shipping_address?: { name?: string; phone?: string; company?: string; address1?: string; address2?: string; city?: string; zip?: string };
  line_items?: ShopifyLineItem[];
  note_attributes?: Array<{ name: string; value: string }>;
  shipping_lines?: Array<{ title?: string; code?: string }>;
  financial_status?: string;
}

/**
 * Where the BOX NOW locker id and the customer ΑΦΜ live on the order is STORE-SPECIFIC and not
 * publicly documented — it is pinned by dumping ONE live test order. This config makes the lookup
 * key-driven (set SHOPIFY_BOXNOW_LOCKER_ATTR_KEY / SHOPIFY_AFM_ATTR_KEY once the key is known);
 * absent a configured key it falls back to a tolerant priority ladder.
 */
export interface ShopifyMapConfig {
  lockerKeys: string[];
  afmKeys: string[];
}

export function shopifyMapConfigFromEnv(env: NodeJS.ProcessEnv = process.env): ShopifyMapConfig {
  const split = (v: string | undefined) => (v ? v.split(',').map((s) => s.trim()).filter(Boolean) : []);
  return {
    lockerKeys: split(env.SHOPIFY_BOXNOW_LOCKER_ATTR_KEY),
    afmKeys: split(env.SHOPIFY_AFM_ATTR_KEY),
  };
}

function noteAttr(order: ShopifyOrder, key: string): string | undefined {
  return order.note_attributes?.find((a) => a.name.toLowerCase() === key.toLowerCase())?.value;
}

const LOCKER_KEY_RE = /boxnow|locker|apm/i;
const AFM_KEY_RE = /afm|vat|tax.?id/i;

function noteAttrByPattern(order: ShopifyOrder, re: RegExp): string | undefined {
  return order.note_attributes?.find((a) => re.test(a.name))?.value?.trim() || undefined;
}

/** True when the order chose a BOX NOW shipping method (so a locker id is required). */
export function isBoxNowOrder(order: ShopifyOrder): boolean {
  return (order.shipping_lines ?? []).some((s) => /box\s*now/i.test(`${s.title ?? ''} ${s.code ?? ''}`));
}

/** Resolve the BOX NOW locker id via the configured key, then a tolerant priority ladder. */
export function resolveLockerId(order: ShopifyOrder, config: ShopifyMapConfig): { lockerId: string; source: string } | null {
  for (const key of config.lockerKeys) {
    const v = noteAttr(order, key)?.trim();
    if (v) return { lockerId: v, source: `note_attribute:${key}` };
  }
  const byPattern = noteAttrByPattern(order, LOCKER_KEY_RE);
  if (byPattern) return { lockerId: byPattern, source: 'note_attribute:pattern' };
  // BOX NOW integrations frequently stuff the locker id into the shipping address company/line.
  const company = order.shipping_address?.company?.trim();
  if (company && /^\d{3,}$/.test(company)) return { lockerId: company, source: 'shipping_address.company' };
  return null;
}

function resolveAfm(order: ShopifyOrder, config: ShopifyMapConfig): string | undefined {
  for (const key of config.afmKeys) {
    const v = noteAttr(order, key)?.trim();
    if (v) return v;
  }
  return noteAttrByPattern(order, AFM_KEY_RE);
}

/** The Shopify Order GID needed to write a fulfillment back. */
export function shopifyOrderGid(raw: unknown): string | null {
  const o = raw as ShopifyOrder;
  if (o.admin_graphql_api_id) return o.admin_graphql_api_id;
  if (o.id != null) return `gid://shopify/Order/${o.id}`;
  return null;
}

/** The raw candidate fields to log on first run / show in preflight, so the operator can set the key. */
export function lockerCandidateFields(raw: unknown): Record<string, unknown> {
  const o = raw as ShopifyOrder;
  return {
    note_attributes: (o.note_attributes ?? []).map((a) => a.name),
    shipping_company: o.shipping_address?.company ?? null,
    shipping_lines: (o.shipping_lines ?? []).map((s) => s.title ?? s.code),
  };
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
 * Map a Shopify orders/paid payload to the normalized Order. The locker id + ΑΦΜ resolution is
 * config-driven (the attribute key is store-specific — pin it from one live test order, then set
 * SHOPIFY_BOXNOW_LOCKER_ATTR_KEY). A BOX NOW order with no resolvable locker FAILS LOUDLY rather
 * than silently shipping a label with an empty destination (BOX NOW P402).
 * Net is derived from the (possibly tax-inclusive) unit price using the line's tax rate.
 */
export function mapShopifyOrder(raw: unknown, config: ShopifyMapConfig = { lockerKeys: [], afmKeys: [] }): Order {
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

  const resolved = resolveLockerId(order, config);
  if (isBoxNowOrder(order) && !resolved) {
    throw new ValidationError(
      'BOX NOW order has no resolvable locker id — set SHOPIFY_BOXNOW_LOCKER_ATTR_KEY to the order attribute that holds it',
      [{ path: 'shipping.lockerId', code: 'locker_unresolved', message: 'no locker id found on a BOX NOW order' }],
      'SHOPIFY_LOCKER_UNRESOLVED',
    );
  }
  const lockerId = resolved?.lockerId;
  const afm = resolveAfm(order, config);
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
