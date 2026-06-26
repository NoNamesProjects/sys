import { describe, it, expect } from 'vitest';
import { parseOrdersCsv, parseCsv } from '../src/csv.js';

const HEADER =
  'order_number,recipient_name,recipient_phone,recipient_email,locker_id,payment_mode,cod_amount,compartment_size,parcel_weight,doc_type,customer_afm,line_description,line_quantity,line_net_value,vat_category';

describe('CSV parsing (ADR-006)', () => {
  it('parses quoted fields and Greek comma decimals', () => {
    const csv = `${HEADER}\n1042,"Παπαδόπουλος, Γ.",6900000000,g@x.gr,LCK1,prepaid,,1,500,11.1,,Προϊόν Α,2,"10,00",1`;
    const { orders, errors } = parseOrdersCsv(csv);
    expect(errors).toHaveLength(0);
    expect(orders).toHaveLength(1);
    expect(orders[0]!.customer.name).toBe('Παπαδόπουλος, Γ.');
    expect(orders[0]!.lines[0]!.unitNetValue).toBe('10.00');
    expect(orders[0]!.customer.phone).toBe('+306900000000');
  });

  it('groups multiple rows with the same order_number into one multi-line order', () => {
    const csv =
      `${HEADER}\n` +
      `1050,Μ. Ιωάννου,6911111111,m@x.gr,LCK2,prepaid,,1,800,11.1,,Γραμμή 1,1,20.00,1\n` +
      `1050,Μ. Ιωάννου,6911111111,m@x.gr,LCK2,prepaid,,1,800,11.1,,Γραμμή 2,3,5.00,2`;
    const { orders } = parseOrdersCsv(csv);
    expect(orders).toHaveLength(1);
    expect(orders[0]!.lines).toHaveLength(2);
    expect(orders[0]!.lines[1]!.vatCategory).toBe('REDUCED_13');
  });

  it('maps doc_type 1.1 to a B2B invoice and 11.2 to a retail service receipt', () => {
    const csv =
      `${HEADER}\n` +
      `2001,Εταιρεία ΑΕ,6922222222,b2b@x.gr,LCK3,prepaid,,1,0,1.1,123456789,Υπηρεσία,1,100.00,1\n` +
      `3001,Ι. Πελάτης,6933333333,svc@x.gr,LCK4,prepaid,,1,0,11.2,,Υπηρεσία,1,50.00,1`;
    const { orders } = parseOrdersCsv(csv);
    const b2b = orders.find((o) => o.orderNumber === '2001')!;
    const svc = orders.find((o) => o.orderNumber === '3001')!;
    expect(b2b.isInvoice).toBe(true);
    expect(svc.lines[0]!.kind).toBe('services');
  });

  it('reports invalid orders per-order without throwing', () => {
    const csv = `${HEADER}\n9999,No Email,6900000000,,LCK1,prepaid,,1,0,11.1,,Προϊόν,1,10.00,1`;
    const { orders, errors } = parseOrdersCsv(csv);
    expect(orders).toHaveLength(0);
    expect(errors).toHaveLength(1);
    expect(errors[0]!.orderNumber).toBe('9999');
  });

  it('low-level parseCsv handles escaped quotes and skips blank lines', () => {
    expect(parseCsv('a,b\n"x""y",z\n\n')).toEqual([
      ['a', 'b'],
      ['x"y', 'z'],
    ]);
  });
});
