import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { OxygenClient, CREATE_UNCERTAIN } from '../src/client.js';
import { buildCatalog } from '../src/catalog.js';
import { OxygenError } from '@rigo/core';

const fixtures = join(dirname(fileURLToPath(import.meta.url)), '../../../fixtures/oxygen');
const fx = (name: string) => JSON.parse(readFileSync(join(fixtures, name), 'utf8'));

interface Route {
  match: (url: string, init?: RequestInit) => boolean;
  respond: () => { status: number; body?: unknown } | Promise<never>;
}

function makeClient(routes: Route[], timeoutMs = 30_000) {
  const calls: Array<{ url: string; method: string }> = [];
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, method: (init?.method ?? 'GET').toUpperCase() });
    const route = routes.find((r) => r.match(url, init));
    if (!route) throw new Error(`no mock route for ${init?.method ?? 'GET'} ${url}`);
    const r = await route.respond();
    return new Response(r.body === undefined ? '' : JSON.stringify(r.body), {
      status: r.status,
      headers: { 'content-type': 'application/json' },
    });
  });
  const client = new OxygenClient({
    baseUrl: 'https://sandbox-api.oxygen.gr/v1',
    apiKey: 'sandbox-key',
    fetch: fetch as never,
    sleep: async () => {},
    timeoutMs,
  });
  return { client, calls };
}

describe('OxygenClient', () => {
  it('finds an existing contact by email (dedup, no create)', async () => {
    let creates = 0;
    const { client } = makeClient([
      { match: (u) => u.includes('/contacts?') && u.includes('email='), respond: () => ({ status: 200, body: fx('contacts-list.json') }) },
      { match: (u, i) => u.endsWith('/contacts') && i?.method === 'POST', respond: () => { creates++; return { status: 201, body: fx('contact-created.json') }; } },
    ]);
    const c = await client.findOrCreateContact({ type: 1, is_client: true, is_supplier: false, country: 'GR', email: 'g@example.gr' });
    expect(c.id).toBe('contact-1');
    expect(creates).toBe(0);
  });

  it('creates a contact when none exists', async () => {
    const { client } = makeClient([
      { match: (u) => u.includes('/contacts?'), respond: () => ({ status: 200, body: fx('contacts-empty.json') }) },
      { match: (u, i) => u.endsWith('/contacts') && i?.method === 'POST', respond: () => ({ status: 201, body: fx('contact-created.json') }) },
    ]);
    const c = await client.findOrCreateContact({ type: 1, is_client: true, is_supplier: false, country: 'GR', email: 'g@example.gr' });
    expect(c.id).toBe('contact-new-1');
  });

  it('issues an invoice and returns the MARK + iview url', async () => {
    const { client } = makeClient([
      { match: (u, i) => u.endsWith('/invoices') && i?.method === 'POST', respond: () => ({ status: 201, body: fx('invoice-with-mark.json') }) },
    ]);
    const res = await client.createInvoice({ document_type: 'rp', items: [] });
    expect(res.mydata.mark).toBe('400001234567890');
    expect(res.mydata.qrUrl).toContain('qr');
    expect(res.iview_url).toContain('iview.gr');
  });

  it('NEVER retries POST /invoices on a timeout — surfaces UNCERTAIN (ADR-007)', async () => {
    let posts = 0;
    const { client } = makeClient(
      [
        {
          match: (u, i) => u.endsWith('/invoices') && i?.method === 'POST',
          respond: async () => {
            posts++;
            // simulate an abort/timeout
            const e = new Error('The operation was aborted');
            e.name = 'AbortError';
            throw e;
          },
        },
      ],
      50,
    );
    await expect(client.createInvoice({ document_type: 'rp', items: [] })).rejects.toMatchObject({ code: CREATE_UNCERTAIN });
    expect(posts).toBe(1); // exactly one attempt, no retries
  });

  it('maps a 422 on /invoices to a non-uncertain validation error (document NOT created)', async () => {
    const { client } = makeClient([
      { match: (u, i) => u.endsWith('/invoices') && i?.method === 'POST', respond: () => ({ status: 422, body: { message: 'invalid', errors: { items: ['required'] } } }) },
    ]);
    await expect(client.createInvoice({ document_type: 'rp', items: [] })).rejects.toMatchObject({ code: 'OXYGEN_VALIDATION' });
  });

  it('treats a 5xx on /invoices as UNCERTAIN (document may have been issued)', async () => {
    const { client } = makeClient([
      { match: (u, i) => u.endsWith('/invoices') && i?.method === 'POST', respond: () => ({ status: 503, body: { message: 'unavailable' } }) },
    ]);
    await expect(client.createInvoice({ document_type: 'rp', items: [] })).rejects.toMatchObject({ code: CREATE_UNCERTAIN });
  });

  it('captures a partial-myDATA (rejected) response with a null mark', async () => {
    const { client } = makeClient([
      { match: (u, i) => u.endsWith('/invoices') && i?.method === 'POST', respond: () => ({ status: 201, body: fx('invoice-partial-mydata.json') }) },
    ]);
    const res = await client.createInvoice({ document_type: 'rp', items: [] });
    expect(res.mydata.status).toBe(false);
    expect(res.mydata.mark).toBeNull();
    expect(res.mydata.errors).not.toBeNull();
  });

  it('bootstraps the account catalog from the GET endpoints', async () => {
    const map: Record<string, string> = {
      '/taxes': 'taxes.json',
      '/payment-methods': 'payment-methods.json',
      '/numbering-sequences': 'numbering-sequences.json',
      '/branches': 'branches.json',
      '/measurement-units': 'measurement-units.json',
    };
    const { client } = makeClient(
      Object.entries(map).map(([path, file]) => ({ match: (u: string) => u.endsWith(path), respond: () => ({ status: 200, body: fx(file) }) })),
    );
    const catalog = await buildCatalog(client);
    expect(catalog.taxIdByVatCode[1]).toBe('tax-24');
    expect(catalog.taxIdByVatCode[2]).toBe('tax-13');
    expect(catalog.paymentMethodIdByName['card']).toBe('pm-card');
    expect(catalog.defaultNumberingSequenceId).toBe('seq-A');
  });

  it('rejects an empty/incomplete catalog (no standard VAT tax)', async () => {
    const { client } = makeClient([
      { match: (u) => u.endsWith('/taxes'), respond: () => ({ status: 200, body: { data: [] } }) },
      { match: (u) => /payment-methods|numbering-sequences|branches|measurement-units/.test(u), respond: () => ({ status: 200, body: { data: [] } }) },
    ]);
    await expect(buildCatalog(client)).rejects.toThrow(/standard VAT/);
  });
});
