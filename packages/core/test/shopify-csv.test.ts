import { describe, it, expect } from 'vitest';
import { detectCsvFormat, parseShopifyOrdersCsv, parseAnyOrdersCsv } from '../src/shopify-csv.js';

const HEADERS = [
  'Name', 'Email', 'Financial Status', 'Currency', 'Total', 'Shipping Method', 'Created at',
  'Lineitem quantity', 'Lineitem name', 'Lineitem price', 'Lineitem sku', 'Lineitem taxable',
  'Shipping Name', 'Shipping Phone', 'Shipping Address1', 'Shipping City', 'Shipping Zip', 'Shipping Company',
  'Notes', 'Note Attributes', 'Payment Method', 'Tax 1 Name', 'Tax 1 Value',
];

function cell(c: unknown): string {
  const s = String(c ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function csv(rows: unknown[][]): string {
  return [HEADERS, ...rows].map((r) => r.map(cell).join(',')).join('\n');
}

const NOTE_1001 = 'BOX NOW Locker: 7359\nΑΦΜ: 123456789\nΔΟΥ: Α΄ Αθηνών';

// #1001: B2B (has ΑΦΜ), 2 lines, tax-inclusive 24%, prepaid. #1002: COD, 1 line.
const SHOPIFY_CSV = csv([
  ['#1001', 'g@example.gr', 'paid', 'EUR', '49.60', 'BOX NOW Locker', '2026-06-26 14:30:00 +0300', '2', 'Μπλουζάκι', '12.40', 'SKU1', 'true', 'Γ. Παπαδόπουλος', '6900000001', 'Οδός 1', 'Αθήνα', '11111', '', '', NOTE_1001, 'Shopify Payments', 'ΦΠΑ 24%', '9.60'],
  ['#1001', '', '', '', '', '', '', '3', 'Κάλτσες', '5.00', 'SKU2', 'true', '', '', '', '', '', '', '', '', '', '', ''],
  ['#1002', 'm@example.gr', 'pending', 'EUR', '30.00', 'BOX NOW', '2026-06-26 15:00:00 +0300', '1', 'Παπούτσια', '30.00', 'SKU3', 'true', 'Μ. Ιωάννου', '6900000002', 'Οδός 2', 'Θεσσαλονίκη', '54321', '', '', 'BOX NOW Locker: 8800', 'Cash on Delivery (COD)', 'ΦΠΑ 24%', '5.81'],
]);

describe('Shopify orders CSV import', () => {
  it('detects the Shopify export format', () => {
    expect(detectCsvFormat(SHOPIFY_CSV)).toBe('shopify');
    expect(detectCsvFormat('order_number,recipient_name\n1,X')).toBe('native');
  });

  it('groups multi-line orders by Name and carries order-level fields from the first row', () => {
    const { orders, errors } = parseShopifyOrdersCsv(SHOPIFY_CSV);
    expect(errors).toHaveLength(0);
    expect(orders).toHaveLength(2);
    const o1 = orders.find((o) => o.orderNumber === '1001')!;
    expect(o1.lines).toHaveLength(2);
    expect(o1.customer.phone).toBe('+306900000001');
  });

  it('extracts the BOX NOW locker id + ΑΦΜ from the Note Attributes cell', () => {
    const { orders } = parseShopifyOrdersCsv(SHOPIFY_CSV);
    const o1 = orders.find((o) => o.orderNumber === '1001')!;
    expect(o1.shipping.lockerId).toBe('7359');
    expect(o1.isInvoice).toBe(true);
    expect(o1.customer.vatNumber).toBe('123456789');
  });

  it('derives NET from the tax-inclusive Lineitem price + the Tax 1 Name rate', () => {
    const { orders } = parseShopifyOrdersCsv(SHOPIFY_CSV);
    const o1 = orders.find((o) => o.orderNumber === '1001')!;
    expect(o1.lines[0]!.unitNetValue).toBe('10.0000'); // 12.40 / 1.24
    expect(o1.lines[0]!.vatCategory).toBe('STANDARD_24');
  });

  it('maps a Cash-on-Delivery order', () => {
    const { orders } = parseShopifyOrdersCsv(SHOPIFY_CSV);
    const o2 = orders.find((o) => o.orderNumber === '1002')!;
    expect(o2.shipping.paymentMode).toBe('cod');
    expect(o2.shipping.codAmount).toBe('30.00');
    expect(o2.shipping.lockerId).toBe('8800');
  });

  it('respects a configured locker/ΑΦΜ key', () => {
    const { orders } = parseShopifyOrdersCsv(SHOPIFY_CSV, { lockerKeys: ['BOX NOW Locker'], afmKeys: ['ΑΦΜ'] });
    expect(orders.find((o) => o.orderNumber === '1001')!.shipping.lockerId).toBe('7359');
  });

  it('treats a non-taxable line as 0 VAT', () => {
    const exempt = csv([
      ['#2001', 'e@x.gr', 'paid', 'EUR', '10.00', 'BOX NOW', '2026-06-26', '1', 'Άνευ ΦΠΑ', '10.00', 'S', 'false', 'X', '6900000003', 'Οδός', 'Αθήνα', '11111', '', '', 'BOX NOW Locker: 100', 'card', 'ΦΠΑ 24%', '0.00'],
    ]);
    const { orders } = parseShopifyOrdersCsv(exempt);
    expect(orders[0]!.lines[0]!.vatCategory).toBe('ZERO_0');
    expect(orders[0]!.lines[0]!.unitNetValue).toBe('10.0000'); // no tax backed out
  });

  it('parseAnyOrdersCsv auto-dispatches Shopify vs native', () => {
    expect(parseAnyOrdersCsv(SHOPIFY_CSV).orders).toHaveLength(2);
    const native = 'order_number,recipient_name,recipient_phone,recipient_email,locker_id,doc_type,line_description,line_quantity,line_net_value,vat_category\n5,Α,6900000009,a@x.gr,LCK,11.1,Π,1,10.00,1';
    expect(parseAnyOrdersCsv(native).orders[0]!.orderNumber).toBe('5');
  });
});
