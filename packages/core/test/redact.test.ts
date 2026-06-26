import { describe, it, expect } from 'vitest';
import { scrubForPersistence, REDACT_PATHS } from '../src/redact.js';

describe('scrubForPersistence (ADR-010)', () => {
  it('censors PII keys anywhere in the tree', () => {
    const out = scrubForPersistence({
      orderNumber: '1042',
      customer: { name: 'Γ. Παπαδόπουλος', email: 'a@b.gr', phone: '+306900000000' },
      voucher: '9219709201',
    });
    expect(out.orderNumber).toBe('1042');
    expect(out.voucher).toBe('9219709201');
    expect(out.customer.name).toBe('[redacted]');
    expect(out.customer.email).toBe('[redacted]');
    expect(out.customer.phone).toBe('[redacted]');
  });

  it('drops raw upstream bodies (the recipient-address leak path)', () => {
    const upstream = {
      code: 'P405',
      body: '<html>recipient Γ. Παπαδόπουλος, Λεωφ. Κηφισίας 1, 11523, +306900000000</html>',
    };
    const out = scrubForPersistence(upstream);
    expect(out.code).toBe('P405');
    expect(out.body).toBe('[redacted]');
  });

  it('keeps safe identifiers (mark, orderNumber, status)', () => {
    const out = scrubForPersistence({ mark: '400001', status: 'DONE', orderNumber: '1042' });
    expect(out).toEqual({ mark: '400001', status: 'DONE', orderNumber: '1042' });
  });

  it('exposes a non-empty pino path list', () => {
    expect(REDACT_PATHS.length).toBeGreaterThan(0);
    expect(REDACT_PATHS).toContain('email');
  });
});
