import { describe, it, expect } from 'vitest';
import { parseOrder, type OrderInput } from '@rigo/core';
import { buildInvoicePayload, buildContactRequest, selectDocumentType, selectMyDataDocumentType, athensDateOnly } from '../src/payload.js';
import type { OxygenCatalog } from '../src/types.js';

const catalog: OxygenCatalog = {
  taxIdByVatCode: { 1: 'tax-24', 2: 'tax-13', 3: 'tax-6', 7: 'tax-0' },
  paymentMethodIdByName: { card: 'pm-card', cod: 'pm-cod' },
  defaultPaymentMethodId: 'pm-card',
  numberingSequenceIdBySeries: { A: 'seq-A' },
  defaultNumberingSequenceId: 'seq-A',
  branchIdByCode: { '0': 'br-0' },
  defaultMeasurementUnitId: 'mu-1',
};

function order(o: Partial<OrderInput> = {}): ReturnType<typeof parseOrder> {
  return parseOrder({
    orderNumber: '1042',
    customer: { name: 'Γ. Παπαδόπουλος', email: 'g@example.gr', phone: '6900000000' },
    lines: [{ description: 'Προϊόν Α', quantity: 2, unitNetValue: '10.00', vatCategory: 'STANDARD_24' }],
    issueDate: '2026-06-25',
    ...o,
  });
}

describe('buildInvoicePayload (ADR-005 mapping)', () => {
  it('B2C goods → rp / 11.1', () => {
    const p = buildInvoicePayload(order(), catalog, { contactId: 'c1' });
    expect(p.document_type).toBe('rp');
    expect(p.mydata_document_type).toBe('11.1');
    expect(p.items[0]!.tax_id).toBe('tax-24');
    expect(p.items[0]!.net_amount).toBe(20);
    expect(p.items[0]!.vat_amount).toBe(4.8);
    expect(p.comments).toContain('1042'); // ADR-007 breadcrumb
    expect(p.is_paid).toBe(true);
  });

  it('B2C services → rs / 11.2', () => {
    const p = buildInvoicePayload(
      order({ lines: [{ description: 'Υπηρεσία', quantity: 1, unitNetValue: '50.00', vatCategory: 'STANDARD_24', kind: 'services' }] }),
      catalog,
    );
    expect(selectDocumentType(order({ lines: [{ description: 'x', quantity: 1, unitNetValue: '1', vatCategory: 'STANDARD_24', kind: 'services' }] }))).toBe('rs');
    expect(p.document_type).toBe('rs');
    expect(p.mydata_document_type).toBe('11.2');
  });

  it('B2B invoice goods → p / 1.1 with vat number', () => {
    const o = order({ isInvoice: true, customer: { name: 'Εταιρεία ΑΕ', email: 'b@b.gr', phone: '6900000000', vatNumber: '123456789' } });
    expect(selectMyDataDocumentType(o)).toBe('1.1');
    expect(selectDocumentType(o)).toBe('p');
    const contact = buildContactRequest(o);
    expect(contact.type).toBe(2);
    expect(contact.company_name).toBe('Εταιρεία ΑΕ');
    expect(contact.vat_number).toBe('123456789');
  });

  it('resolves per-line tax_id by VAT category for mixed lines', () => {
    const p = buildInvoicePayload(
      order({
        lines: [
          { description: 'A', quantity: 1, unitNetValue: '10.00', vatCategory: 'STANDARD_24' },
          { description: 'B', quantity: 1, unitNetValue: '10.00', vatCategory: 'REDUCED_13' },
        ],
      }),
      catalog,
    );
    expect(p.items.map((i) => i.tax_id)).toEqual(['tax-24', 'tax-13']);
    expect(p.items[1]!.vat_amount).toBe(1.3);
  });

  it('throws ConfigError (not a network call) when a tax_id is missing from the catalog', () => {
    const bad: OxygenCatalog = { ...catalog, taxIdByVatCode: {} };
    expect(() => buildInvoicePayload(order(), bad)).toThrow(/tax_id/);
  });

  it('handles a zero-VAT line', () => {
    const p = buildInvoicePayload(
      order({ lines: [{ description: 'Άνευ ΦΠΑ', quantity: 1, unitNetValue: '10.00', vatCategory: 'ZERO_0' }] }),
      catalog,
    );
    expect(p.items[0]!.vat_amount).toBe(0);
    expect(p.items[0]!.tax_id).toBe('tax-0');
  });

  it('keeps decimal-exact net for >2-decimal unit prices', () => {
    const p = buildInvoicePayload(
      order({ lines: [{ description: 'X', quantity: 3, unitNetValue: '10.3450', vatCategory: 'STANDARD_24' }] }),
      catalog,
    );
    expect(p.items[0]!.net_amount).toBe(31.04); // 31.035 → HALF_UP → 31.04
  });

  it('builds a private (type 1) contact splitting name/surname', () => {
    const c = buildContactRequest(order());
    expect(c.type).toBe(1);
    expect(c.name).toBe('Γ.');
    expect(c.surname).toBe('Παπαδόπουλος');
  });

  it('athensDateOnly returns YYYY-MM-DD', () => {
    expect(athensDateOnly(new Date('2026-06-25T22:30:00Z'))).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
