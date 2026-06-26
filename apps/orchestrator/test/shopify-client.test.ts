import { describe, it, expect, vi } from 'vitest';
import { ShopifyAdminClient } from '../src/shopify-client.js';

function makeClient(responder: (query: string) => unknown) {
  const fetch = vi.fn(async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    return new Response(JSON.stringify({ data: responder(body.query) }), { status: 200, headers: { 'content-type': 'application/json' } });
  });
  return new ShopifyAdminClient({ shop: 'test.myshopify.com', token: 't', fetch: fetch as never });
}

const fo = (supportedActions: string[], name = 'Shop') => ({
  order: { fulfillmentOrders: { nodes: [{ id: 'gid://shopify/FulfillmentOrder/1', status: 'OPEN', assignedLocation: { name }, supportedActions }] } },
});

describe('ShopifyAdminClient', () => {
  it('preflight reports canCreate when CREATE_FULFILLMENT is supported (merchant-managed)', async () => {
    const client = makeClient(() => fo(['CREATE_FULFILLMENT']));
    const pf = await client.preflight('gid://shopify/Order/1');
    expect(pf.canCreate).toBe(true);
    expect(pf.fulfillmentOrders[0]!.assignedLocation).toBe('Shop');
  });

  it('createFulfillment writes the BOX NOW voucher as tracking', async () => {
    const client = makeClient((q) =>
      q.includes('fulfillmentCreate') ? { fulfillmentCreate: { fulfillment: { id: 'gid://shopify/Fulfillment/9' }, userErrors: [] } } : fo(['CREATE_FULFILLMENT']),
    );
    const r = await client.createFulfillment('gid://shopify/Order/1', { number: '9219709201', url: 'https://boxnow.gr/track/9219709201' });
    expect(r.skipped).toBe(false);
    expect(r.fulfillmentId).toBe('gid://shopify/Fulfillment/9');
  });

  it('SKIPS when no fulfillment order supports CREATE_FULFILLMENT (assigned to a fulfillment service — 2024-10 rule)', async () => {
    const client = makeClient(() => fo(['REQUEST_FULFILLMENT'], 'BOX NOW'));
    const r = await client.createFulfillment('gid://shopify/Order/1', { number: 'v', url: 'u' });
    expect(r.skipped).toBe(true);
    expect(r.fulfillmentId).toBeNull();
  });

  it('throws on fulfillmentCreate userErrors', async () => {
    const client = makeClient((q) =>
      q.includes('fulfillmentCreate') ? { fulfillmentCreate: { fulfillment: null, userErrors: [{ field: ['trackingInfo'], message: 'bad' }] } } : fo(['CREATE_FULFILLMENT']),
    );
    await expect(client.createFulfillment('gid://shopify/Order/1', { number: 'v', url: 'u' })).rejects.toThrow(/userErrors/);
  });
});
