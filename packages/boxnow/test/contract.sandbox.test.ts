import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { BoxNowClient } from '../src/index.js';

/**
 * Live contract test against the BOX NOW STAGE environment. Auto-skips unless BOXNOW_CLIENT_ID,
 * BOXNOW_CLIENT_SECRET and BOXNOW_API_URL are present. Never runs against production.
 * Set BOXNOW_TEST_LOCKER_ID (a stage APM, e.g. 9 "Aegean ΜΕΤΡΟ Ελαιώνας") to exercise create+label.
 */
const hasCreds = Boolean(process.env.BOXNOW_CLIENT_ID && process.env.BOXNOW_CLIENT_SECRET && process.env.BOXNOW_API_URL);

describe.skipIf(!hasCreds)('BOX NOW Stage contract', () => {
  // Construct lazily inside the test so collection doesn't run when skipped.
  const makeClient = () =>
    new BoxNowClient({
      apiUrl: process.env.BOXNOW_API_URL!,
      clientId: process.env.BOXNOW_CLIENT_ID!,
      clientSecret: process.env.BOXNOW_CLIENT_SECRET!,
      ...(process.env.BOXNOW_ORIGIN_LOCATION_ID ? { originLocationId: process.env.BOXNOW_ORIGIN_LOCATION_ID } : {}),
    });

  it('authenticates, creates a delivery request, and fetches a 10-digit voucher label', async () => {
    const client = makeClient();
    const locker = process.env.BOXNOW_TEST_LOCKER_ID;
    if (!locker) return; // need a stage locker to create
    const orderNumber = `rigo-stage-${randomUUID().slice(0, 8)}`;
    const res = await client.createDeliveryRequest({
      orderNumber,
      invoiceValue: '10.00',
      paymentMode: 'prepaid',
      amountToBeCollected: '0.00',
      origin: { contactName: 'Rigo Test', contactNumber: '+302100000000', contactEmail: 'test@example.gr', locationId: process.env.BOXNOW_ORIGIN_LOCATION_ID ?? '2' },
      destination: { contactName: 'Παραλήπτης', contactNumber: '+306900000000', contactEmail: 'recipient@example.gr', locationId: locker },
      items: [{ id: '1', name: orderNumber, value: '10.00', compartmentSize: 1, weight: 100 }],
    });
    expect(res.voucher).toMatch(/^\d{10}$/);

    // idempotency: same orderNumber → P410 recovered, same voucher, no second parcel
    const again = await client.createDeliveryRequest({
      orderNumber,
      invoiceValue: '10.00',
      paymentMode: 'prepaid',
      amountToBeCollected: '0.00',
      origin: { contactName: 'Rigo Test', contactNumber: '+302100000000', contactEmail: 'test@example.gr', locationId: process.env.BOXNOW_ORIGIN_LOCATION_ID ?? '2' },
      destination: { contactName: 'Παραλήπτης', contactNumber: '+306900000000', contactEmail: 'recipient@example.gr', locationId: locker },
      items: [{ id: '1', name: orderNumber, value: '10.00', compartmentSize: 1, weight: 100 }],
    });
    expect(again.voucher).toBe(res.voucher);

    const pdf = await client.getParcelLabelPdf(res.voucher);
    expect(new TextDecoder().decode(pdf.slice(0, 4))).toBe('%PDF');
  });
});
