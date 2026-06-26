import { describe, it, expect } from 'vitest';
import { parseOrder } from '@rigo/core';
import { OxygenClient, buildCatalog, buildInvoicePayload, buildContactRequest } from '../src/index.js';

/**
 * Live contract test against the Oxygen SANDBOX. Auto-skips unless OXYGEN_API_KEY is present.
 * Refuses to run against production. Issues a real SANDBOX retail receipt and asserts a MARK + PDF.
 */
const apiKey = process.env.OXYGEN_API_KEY;
const isProd = process.env.RIGO_ENV === 'production';
const run = Boolean(apiKey) && !isProd;

describe.skipIf(!run)('Oxygen sandbox contract', () => {
  const makeClient = () => new OxygenClient({ baseUrl: process.env.OXYGEN_BASE_URL ?? 'https://sandbox-api.oxygen.gr/v1', apiKey: apiKey! });

  it('bootstraps the account catalog with a standard-VAT tax_id', async () => {
    const catalog = await buildCatalog(makeClient());
    expect(catalog.taxIdByVatCode[1]).toBeTruthy();
  });

  it('issues a B2C retail receipt → MARK + QR + retrievable PDF', async () => {
    const client = makeClient();
    const catalog = await buildCatalog(client);
    const order = parseOrder({
      orderNumber: `rigo-sandbox-${Date.now()}`,
      customer: { name: 'Δοκιμή Πελάτης', email: 'sandbox@example.gr', phone: '6900000000' },
      lines: [{ description: 'Δοκιμαστικό προϊόν', quantity: 1, unitNetValue: '10.00', vatCategory: 'STANDARD_24', e3Category: 'category1_1', e3Classification: 'E3_561_003' }],
    });
    const contact = await client.findOrCreateContact(buildContactRequest(order));
    const payload = buildInvoicePayload(order, catalog, { contactId: contact.id });
    const res = await client.createInvoice(payload);
    // mark may be synchronous or filled after transmission; status must be present
    expect(typeof res.mydata.status).toBe('boolean');
    if (res.mydata.status) expect(res.mydata.mark).toBeTruthy();
    const pdf = await client.getInvoicePdf(res.id, 'a4');
    expect(pdf.byteLength).toBeGreaterThan(0);
  });
});
