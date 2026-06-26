import { Decimal } from 'decimal.js';

/**
 * ADR-001 — the one Money value object. decimal.js engine, decimal-string I/O, single
 * ROUND_HALF_UP seam at scale 2 (EUR). No JS-number arithmetic in the tax path.
 */

// Base-10 exact; round half-up at the explicit seams only.
Decimal.set({ precision: 40, rounding: Decimal.ROUND_HALF_UP });

const DECIMAL_STRING = /^-?\d+(\.\d+)?$/;

export class Money {
  /** Full-precision value; rounding happens only via round2(). */
  private readonly d: Decimal;
  readonly currency: string;

  private constructor(d: Decimal, currency: string) {
    this.d = d;
    this.currency = currency;
  }

  static of(value: string | number | Money, currency = 'EUR'): Money {
    if (value instanceof Money) {
      if (value.currency !== currency) throw new Error(`currency mismatch: ${value.currency} vs ${currency}`);
      return value;
    }
    const s = typeof value === 'number' ? String(value) : value.trim();
    if (!DECIMAL_STRING.test(s)) throw new Error(`invalid money value: ${JSON.stringify(value)}`);
    return new Money(new Decimal(s), currency);
  }

  static zero(currency = 'EUR'): Money {
    return new Money(new Decimal(0), currency);
  }

  private assertSame(other: Money): void {
    if (this.currency !== other.currency) {
      throw new Error(`currency mismatch: ${this.currency} vs ${other.currency}`);
    }
  }

  add(other: Money): Money {
    this.assertSame(other);
    return new Money(this.d.plus(other.d), this.currency);
  }

  sub(other: Money): Money {
    this.assertSame(other);
    return new Money(this.d.minus(other.d), this.currency);
  }

  /** Multiply by a dimensionless quantity (string/number) — e.g. unit price × qty. */
  mul(factor: string | number): Money {
    return new Money(this.d.times(new Decimal(typeof factor === 'number' ? String(factor) : factor)), this.currency);
  }

  /** Multiply by a rate string (e.g. "0.24") — VAT. */
  percentage(rate: string): Money {
    return new Money(this.d.times(new Decimal(rate)), this.currency);
  }

  /** Round to 2 decimals, half-up. The only rounding seam. */
  round2(): Money {
    return new Money(this.d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP), this.currency);
  }

  isZero(): boolean {
    return this.d.isZero();
  }

  gt(other: Money): boolean {
    this.assertSame(other);
    return this.d.greaterThan(other.d);
  }

  gte(other: Money): boolean {
    this.assertSame(other);
    return this.d.greaterThanOrEqualTo(other.d);
  }

  eq(other: Money): boolean {
    this.assertSame(other);
    return this.d.equals(other.d);
  }

  /** Canonical wire string at scale 2, half-up (e.g. "10.34"). Use for provider payloads. */
  toFixed2(): string {
    return this.d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
  }

  /** Integer minor units (cents) as a string, for any API wanting them. */
  toMinorUnits(): string {
    return this.d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).times(100).toFixed(0);
  }

  /**
   * Lossy — BANNED in the tax/amount path (eslint guards `.toNumber()`). Display only.
   */
  toNumber(): number {
    return this.d.toNumber();
  }

  toString(): string {
    return this.toFixed2();
  }
}

export interface LineInput {
  unitNetValue: string;
  quantity: string | number;
  /** Optional pre-VAT discount, decimal string. */
  discount?: string;
  vatRate: string; // e.g. "0.24"
}

export interface LineTotals {
  net: Money; // rounded, scale 2
  vat: Money; // rounded, scale 2
  gross: Money; // net + vat
}

/** Per-line: round net and vat at scale 2 (ADR-001). gross = net + vat. */
export function computeLineTotals(line: LineInput, currency = 'EUR'): LineTotals {
  const rawNet = Money.of(line.unitNetValue, currency).mul(line.quantity);
  const discounted = line.discount ? rawNet.sub(Money.of(line.discount, currency)) : rawNet;
  const net = discounted.round2();
  const vat = net.percentage(line.vatRate).round2();
  return { net, vat, gross: net.add(vat) };
}

export interface InvoiceTotals {
  lines: LineTotals[];
  net: Money;
  vat: Money;
  gross: Money;
}

/**
 * Invoice totals = sum of ALREADY-ROUNDED per-line values (ADR-001) — this is what AADE
 * validates per line; rounding at invoice level would drift a cent and get rejected.
 */
export function computeInvoiceTotals(lines: LineInput[], currency = 'EUR'): InvoiceTotals {
  const lineTotals = lines.map((l) => computeLineTotals(l, currency));
  let net = Money.zero(currency);
  let vat = Money.zero(currency);
  for (const lt of lineTotals) {
    net = net.add(lt.net);
    vat = vat.add(lt.vat);
  }
  return { lines: lineTotals, net, vat, gross: net.add(vat) };
}

/**
 * Distribute `total` across integer `weights` so the parts re-sum exactly (largest-remainder),
 * at scale 2. Used when prorating a discount across lines.
 */
export function allocate(total: Money, weights: number[], currency = 'EUR'): Money[] {
  const weightSum = weights.reduce((a, b) => a + b, 0);
  if (weightSum <= 0) throw new Error('allocate: weights must sum to > 0');
  const totalCents = new Decimal(total.toMinorUnits());
  const exact = weights.map((w) => totalCents.times(w).dividedBy(weightSum));
  const floored = exact.map((e) => e.floor());
  let remainder = totalCents.minus(floored.reduce((a, b) => a.plus(b), new Decimal(0))).toNumber();
  // hand out the leftover cents to the largest fractional remainders first
  const order = exact
    .map((e, i) => ({ i, frac: e.minus(floored[i]!).toNumber() }))
    .sort((a, b) => b.frac - a.frac);
  const cents = floored.slice();
  for (const { i } of order) {
    if (remainder <= 0) break;
    cents[i] = cents[i]!.plus(1);
    remainder -= 1;
  }
  return cents.map((c) => Money.of(c.dividedBy(100).toFixed(2), currency));
}
