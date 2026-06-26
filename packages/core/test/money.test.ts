import { describe, it, expect } from 'vitest';
import { Money, computeLineTotals, computeInvoiceTotals, allocate } from '../src/money.js';

describe('Money', () => {
  it('has zero float drift on 0.1 + 0.2', () => {
    expect(Money.of('0.1').add(Money.of('0.2')).toFixed2()).toBe('0.30');
  });

  it('round2 is ROUND_HALF_UP', () => {
    expect(Money.of('1.005').round2().toFixed2()).toBe('1.01');
    expect(Money.of('1.015').round2().toFixed2()).toBe('1.02');
    expect(Money.of('2.344').round2().toFixed2()).toBe('2.34');
  });

  it('keeps >2-decimal unit prices before multiplying', () => {
    // 10.3450 × 3 = 31.035 → round2 → 31.04 (truncating to 10.34 first would give 31.02)
    const { net } = computeLineTotals({ unitNetValue: '10.3450', quantity: 3, vatRate: '0.24' });
    expect(net.toFixed2()).toBe('31.04');
  });

  it('rejects invalid money values and the Greek comma', () => {
    expect(() => Money.of('10,50')).toThrow();
    expect(() => Money.of('abc')).toThrow();
  });

  it('throws on cross-currency arithmetic', () => {
    expect(() => Money.of('1.00', 'EUR').add(Money.of('1.00', 'USD'))).toThrow(/currency mismatch/);
  });

  it('computes per-line net/vat/gross at scale 2', () => {
    const lt = computeLineTotals({ unitNetValue: '10.00', quantity: 2, vatRate: '0.24' });
    expect(lt.net.toFixed2()).toBe('20.00');
    expect(lt.vat.toFixed2()).toBe('4.80');
    expect(lt.gross.toFixed2()).toBe('24.80');
  });

  it('invoice totals are the sum of already-rounded lines (AADE per-line)', () => {
    // Two lines whose VAT each rounds independently; summing rounded values is the legal total.
    const totals = computeInvoiceTotals([
      { unitNetValue: '0.105', quantity: 1, vatRate: '0.24' }, // net 0.11, vat 0.03
      { unitNetValue: '0.105', quantity: 1, vatRate: '0.24' }, // net 0.11, vat 0.03
    ]);
    expect(totals.net.toFixed2()).toBe('0.22');
    expect(totals.vat.toFixed2()).toBe('0.06');
    expect(totals.gross.toFixed2()).toBe('0.28');
  });

  it('applies a per-line discount before VAT', () => {
    const lt = computeLineTotals({ unitNetValue: '10.00', quantity: 2, discount: '5.00', vatRate: '0.24' });
    expect(lt.net.toFixed2()).toBe('15.00');
    expect(lt.vat.toFixed2()).toBe('3.60');
  });

  it('allocate distributes remainder cents so parts re-sum exactly', () => {
    const parts = allocate(Money.of('10.00'), [1, 1, 1]);
    expect(parts.map((p) => p.toFixed2())).toEqual(['3.34', '3.33', '3.33']);
    const sum = parts.reduce((a, b) => a.add(b), Money.zero());
    expect(sum.toFixed2()).toBe('10.00');
  });

  it('serializes minor units', () => {
    expect(Money.of('10.34').toMinorUnits()).toBe('1034');
  });
});
