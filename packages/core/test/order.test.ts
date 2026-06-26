import { describe, it, expect } from 'vitest';
import { parseOrder, safeParseOrder, orderHash, normalizeGreekPhone, type OrderInput } from '../src/order.js';

function validOrder(overrides: Partial<OrderInput> = {}): OrderInput {
  return {
    orderNumber: '1042',
    customer: { name: 'Γ. Παπαδόπουλος', email: 'g@example.gr', phone: '6900000000' },
    lines: [{ description: 'Προϊόν Α', quantity: 2, unitNetValue: '10.00', vatCategory: 'STANDARD_24' }],
    ...overrides,
  };
}

describe('Order schema (ADR-005)', () => {
  it('parses a valid B2C order and defaults goods/prepaid', () => {
    const o = parseOrder(validOrder());
    expect(o.isInvoice).toBe(false);
    expect(o.lines[0]!.kind).toBe('goods');
    expect(o.shipping.paymentMode).toBe('prepaid');
    expect(o.customer.phone).toBe('+306900000000');
  });

  it('normalizes Greek phone numbers to +30', () => {
    expect(normalizeGreekPhone('6900000000')).toBe('+306900000000');
    expect(normalizeGreekPhone('+30 690 000 0000')).toBe('+306900000000');
    expect(normalizeGreekPhone('0030 6900000000')).toBe('+306900000000');
    expect(normalizeGreekPhone('123')).toBeNull();
  });

  it('rejects a missing email', () => {
    const r = safeParseOrder(validOrder({ customer: { name: 'X', email: '', phone: '6900000000' } }));
    expect(r.ok).toBe(false);
  });

  it('rejects a B2B invoice with no vatNumber', () => {
    const r = safeParseOrder(validOrder({ isInvoice: true }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.issues.some((i) => i.path.includes('vatNumber'))).toBe(true);
  });

  it('rejects empty lines and non-positive amounts', () => {
    expect(safeParseOrder(validOrder({ lines: [] })).ok).toBe(false);
    expect(
      safeParseOrder(validOrder({ lines: [{ description: 'x', quantity: 1, unitNetValue: '0', vatCategory: 'STANDARD_24' }] }))
        .ok,
    ).toBe(false);
  });

  it('rejects the Greek comma in money fields (ingestion must normalize)', () => {
    const r = safeParseOrder(
      validOrder({ lines: [{ description: 'x', quantity: 1, unitNetValue: '10,50', vatCategory: 'STANDARD_24' }] }),
    );
    expect(r.ok).toBe(false);
  });

  it('rejects an unknown VAT category', () => {
    const r = safeParseOrder(
      validOrder({ lines: [{ description: 'x', quantity: 1, unitNetValue: '10', vatCategory: 'BOGUS' as never }] }),
    );
    expect(r.ok).toBe(false);
  });

  it('requires codAmount>0 for COD and forbids it for prepaid', () => {
    expect(safeParseOrder(validOrder({ shipping: { paymentMode: 'cod' } })).ok).toBe(false);
    expect(safeParseOrder(validOrder({ shipping: { paymentMode: 'cod', codAmount: '24.80' } })).ok).toBe(true);
    expect(safeParseOrder(validOrder({ shipping: { paymentMode: 'prepaid', codAmount: '5.00' } })).ok).toBe(false);
  });

  it('never leaks the offending PII value in validation issues', () => {
    const r = safeParseOrder(validOrder({ customer: { name: 'Secret Person', email: 'not-an-email', phone: '6900000000' } }));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      const blob = JSON.stringify(r.error.issues);
      expect(blob).not.toContain('Secret Person');
      expect(blob).not.toContain('not-an-email');
    }
  });

  it('produces the SAME hash for CSV-shaped vs webhook-shaped input (dedup), DIFFERENT when content changes', () => {
    const a = parseOrder(validOrder());
    const b = parseOrder({ ...validOrder(), notes: 'irrelevant to hash', paymentMethod: 'card' });
    expect(orderHash(a)).toBe(orderHash(b));
    const c = parseOrder(validOrder({ lines: [{ description: 'Προϊόν Α', quantity: 3, unitNetValue: '10.00', vatCategory: 'STANDARD_24' }] }));
    expect(orderHash(a)).not.toBe(orderHash(c));
  });
});
