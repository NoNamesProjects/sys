import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { BoxNowClient } from '../src/client.js';
import { BoxNowError, ConfigError } from '@rigo/core';

const fixtures = join(dirname(fileURLToPath(import.meta.url)), '../../../fixtures/boxnow');
const fx = (name: string) => JSON.parse(readFileSync(join(fixtures, name), 'utf8'));

interface Route {
  match: (url: string, init?: RequestInit) => boolean;
  respond: () => { status: number; body?: unknown; pdf?: Uint8Array };
}

function makeClient(routes: Route[]) {
  const calls: Array<{ url: string; method: string }> = [];
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, method: (init?.method ?? 'GET').toUpperCase() });
    const route = routes.find((r) => r.match(url, init));
    if (!route) throw new Error(`no mock route for ${init?.method ?? 'GET'} ${url}`);
    const r = route.respond();
    if (r.pdf) return new Response(r.pdf, { status: r.status });
    return new Response(r.body === undefined ? '' : JSON.stringify(r.body), {
      status: r.status,
      headers: { 'content-type': 'application/json' },
    });
  });
  const client = new BoxNowClient({
    apiUrl: 'https://api-stage.boxnow.gr',
    clientId: 'id',
    clientSecret: 'secret',
    fetch: fetch as never,
    sleep: async () => {},
    now: () => 1_000_000,
  });
  return { client, calls, fetch };
}

const authRoute: Route = { match: (u) => u.includes('/auth-sessions'), respond: () => ({ status: 200, body: fx('auth-session.json') }) };

describe('BoxNowClient', () => {
  it('requires credentials', () => {
    expect(() => new BoxNowClient({ apiUrl: 'x', clientId: '', clientSecret: '' })).toThrow(ConfigError);
  });

  it('creates a delivery request and returns the 10-digit voucher (one POST)', async () => {
    const { client, calls } = makeClient([
      authRoute,
      { match: (u, i) => u.endsWith('/delivery-requests') && i?.method === 'POST', respond: () => ({ status: 200, body: fx('delivery-request.json') }) },
    ]);
    const res = await client.createDeliveryRequest(baseInput());
    expect(res.voucher).toBe('9219709201');
    expect(res.recovered).toBe(false);
    expect(calls.filter((c) => c.url.endsWith('/delivery-requests') && c.method === 'POST')).toHaveLength(1);
  });

  it('caches the token across calls (single auth request)', async () => {
    const { client, calls } = makeClient([
      authRoute,
      { match: (u, i) => u.endsWith('/delivery-requests') && i?.method === 'POST', respond: () => ({ status: 200, body: fx('delivery-request.json') }) },
    ]);
    await client.createDeliveryRequest(baseInput());
    await client.createDeliveryRequest({ ...baseInput(), orderNumber: '1043' });
    expect(calls.filter((c) => c.url.includes('/auth-sessions'))).toHaveLength(1);
  });

  it('recovers idempotently from a P410 conflict without creating a second voucher', async () => {
    let createCalls = 0;
    const { client, calls } = makeClient([
      authRoute,
      {
        match: (u, i) => u.endsWith('/delivery-requests') && i?.method === 'POST',
        respond: () => {
          createCalls++;
          return { status: 422, body: fx('error-p410.json') };
        },
      },
      { match: (u) => u.includes('/parcels?orderNumber='), respond: () => ({ status: 200, body: fx('parcels-by-order.json') }) },
    ]);
    const res = await client.createDeliveryRequest(baseInput());
    expect(res.recovered).toBe(true);
    expect(res.voucher).toBe('9219709201');
    expect(createCalls).toBe(1); // never retried the create
    expect(calls.some((c) => c.url.includes('/parcels?orderNumber='))).toBe(true);
  });

  it('maps a P405 phone error to a non-retryable BoxNowError', async () => {
    const { client } = makeClient([
      authRoute,
      { match: (u, i) => u.endsWith('/delivery-requests') && i?.method === 'POST', respond: () => ({ status: 422, body: { code: 'P405', message: 'Invalid phone P405' } }) },
    ]);
    await expect(client.createDeliveryRequest(baseInput())).rejects.toMatchObject({
      code: 'BOXNOW_P405',
      retryable: false,
    });
  });

  it('retries transient 503s then succeeds', async () => {
    let n = 0;
    const { client } = makeClient([
      authRoute,
      {
        match: (u, i) => u.endsWith('/delivery-requests') && i?.method === 'POST',
        respond: () => (++n < 3 ? { status: 503, body: { message: 'unavailable' } } : { status: 200, body: fx('delivery-request.json') }),
      },
    ]);
    const res = await client.createDeliveryRequest(baseInput());
    expect(res.voucher).toBe('9219709201');
    expect(n).toBe(3);
  });

  it('fetches a label as PDF bytes', async () => {
    const pdf = new TextEncoder().encode('%PDF-1.4 fixture');
    const { client } = makeClient([
      authRoute,
      { match: (u) => u.includes('/label.pdf'), respond: () => ({ status: 200, pdf }) },
    ]);
    const bytes = await client.getParcelLabelPdf('9219709201');
    expect(new TextDecoder().decode(bytes.slice(0, 4))).toBe('%PDF');
  });

  it('refreshes the token once on a 401 then succeeds', async () => {
    let firstCall = true;
    let auths = 0;
    const { client } = makeClient([
      { match: (u) => u.includes('/auth-sessions'), respond: () => { auths++; return { status: 200, body: fx('auth-session.json') }; } },
      {
        match: (u, i) => u.endsWith('/delivery-requests') && i?.method === 'POST',
        respond: () => {
          if (firstCall) { firstCall = false; return { status: 401, body: { message: 'expired' } }; }
          return { status: 200, body: fx('delivery-request.json') };
        },
      },
    ]);
    const res = await client.createDeliveryRequest(baseInput());
    expect(res.voucher).toBe('9219709201');
    expect(auths).toBe(2); // re-authenticated after the 401
  });

  it('builds a customer tracking URL', () => {
    const { client } = makeClient([authRoute]);
    expect(client.buildTrackingUrl('9219709201')).toBe('https://boxnow.gr/track/9219709201');
  });
});

function baseInput() {
  return {
    orderNumber: '1042',
    invoiceValue: '24.80',
    paymentMode: 'prepaid' as const,
    amountToBeCollected: '0.00',
    origin: { contactName: 'Shop', contactNumber: '+302100000000', contactEmail: 'shop@x.gr', locationId: '2' },
    destination: { contactName: 'Π', contactNumber: '+306900000000', contactEmail: 'c@x.gr', locationId: 'LCK1' },
    items: [{ id: '1', name: 'Order 1042', value: '24.80', compartmentSize: 1 as const, weight: 500 }],
  };
}
