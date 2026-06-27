import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createHmac } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import type { FastifyInstance } from 'fastify';
import { buildContext, type OrchestratorContext } from '../src/context.js';
import { buildServer } from '../src/server.js';

const SECRET = 'test-shared-secret';
const WHSEC = 'test-webhook-secret';
let app: FastifyInstance;
let dir: string;

beforeAll(async () => {
  dir = join(tmpdir(), `rigo-srv-${randomUUID()}`);
  const ctx = await buildContext({ RIGO_ENV: 'sandbox', RIGO_DATA_DIR: dir, RIGO_SHARED_SECRET: SECRET, SHOPIFY_WEBHOOK_SECRET: WHSEC });
  app = buildServer(ctx);
  await app.ready();
});

afterAll(async () => {
  await app.close();
  rmSync(dir, { recursive: true, force: true });
});

const auth = { 'x-rigo-secret': SECRET };

function validOrder(orderNumber = '1042') {
  return {
    orderNumber,
    customer: { name: 'Γ. Παπαδόπουλος', email: 'g@example.gr', phone: '6900000000' },
    lines: [{ description: 'Προϊόν Α', quantity: 2, unitNetValue: '10.00', vatCategory: 'STANDARD_24' }],
    shipping: { lockerId: 'LCK1' },
  };
}

describe('orchestrator HTTP', () => {
  it('GET /healthz is open', async () => {
    const r = await app.inject({ method: 'GET', url: '/healthz' });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ ok: true, env: 'sandbox' });
  });

  it('rejects protected routes without the shared secret', async () => {
    const r = await app.inject({ method: 'GET', url: '/health/env' });
    expect(r.statusCode).toBe(401);
  });

  it('GET /health/env reports mock mode + credential presence', async () => {
    const r = await app.inject({ method: 'GET', url: '/health/env', headers: auth });
    expect(r.statusCode).toBe(200);
    expect(r.json().mode).toEqual({ boxnow: 'mock', oxygen: 'mock', email: 'mock' });
    expect(r.json().credentials).toEqual({ boxnow: false, oxygen: false, email: false });
  });

  it('POST /process-order issues end-to-end (mock) → DONE with voucher + MARK', async () => {
    const r = await app.inject({ method: 'POST', url: '/process-order', headers: auth, payload: validOrder() });
    expect(r.statusCode).toBe(200);
    const body = r.json();
    expect(body.status).toBe('DONE');
    expect(body.voucher).toMatch(/^\d{10}$/);
    expect(body.mark).toBeTruthy();
    expect(body.pipeline).toHaveLength(4);
  });

  it('rejects an invalid order with 422', async () => {
    const r = await app.inject({ method: 'POST', url: '/process-order', headers: auth, payload: { orderNumber: 'x', customer: { name: 'X', email: 'bad', phone: '1' }, lines: [] } });
    expect(r.statusCode).toBe(422);
    expect(r.json().error.code).toBe('RIGO_VALIDATION');
  });

  it('GET /orders lists the processed order (PII-masked projection)', async () => {
    const r = await app.inject({ method: 'GET', url: '/orders', headers: auth });
    const orders = r.json().orders;
    expect(orders.some((o: { orderNumber: string }) => o.orderNumber === '1042')).toBe(true);
    // projection must not carry customer PII
    expect(JSON.stringify(orders)).not.toContain('@example.gr');
    expect(JSON.stringify(orders)).not.toContain('Παπαδόπουλος');
  });

  it('GET /orders/:n/detail (operator-only) exposes customer PII + lines + decimal money', async () => {
    const r = await app.inject({ method: 'GET', url: '/orders/1042/detail', headers: auth });
    expect(r.statusCode).toBe(200);
    const body = r.json();
    expect(body.payloadAvailable).toBe(true);
    expect(body.customer.name).toBe('Γ. Παπαδόπουλος');
    expect(body.customer.email).toBe('g@example.gr');
    expect(body.lines.length).toBeGreaterThan(0);
    // money is a decimal string ("xx.yy"), not a number — 2 lines × €10 net + 24% VAT = €24.80 gross
    expect(typeof body.totals.gross).toBe('string');
    expect(body.totals.gross).toMatch(/^\d+\.\d{2}$/);
    expect(body.totals.net).toBe('20.00');
    expect(body.totals.gross).toBe('24.80');
    expect(body.totals.currency).toBe('EUR');
    expect(body.lines[0].net).toBe('20.00');
  });

  it('GET /orders/:n/detail requires the shared secret (401)', async () => {
    const r = await app.inject({ method: 'GET', url: '/orders/1042/detail' });
    expect(r.statusCode).toBe(401);
  });

  it('GET /orders/:n/detail returns 404 for an unknown order', async () => {
    const r = await app.inject({ method: 'GET', url: '/orders/does-not-exist/detail', headers: auth });
    expect(r.statusCode).toBe(404);
    expect(r.json().error.code).toBe('RIGO_NOT_FOUND');
  });

  it('GET /orders (list) projection stays PII-masked — no customer/email/lines fields', async () => {
    const r = await app.inject({ method: 'GET', url: '/orders', headers: auth });
    const orders = r.json().orders as Array<Record<string, unknown>>;
    const o = orders.find((x) => x.orderNumber === '1042')!;
    expect(o).toBeTruthy();
    expect(o).not.toHaveProperty('customer');
    expect(o).not.toHaveProperty('lines');
    expect(o).not.toHaveProperty('totals');
    expect(JSON.stringify(o)).not.toContain('g@example.gr');
    expect(JSON.stringify(o)).not.toContain('Παπαδόπουλος');
  });

  it('serves the receipt PDF with no-store', async () => {
    const r = await app.inject({ method: 'GET', url: '/orders/1042/receipt.pdf', headers: auth });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toContain('application/pdf');
    expect(r.headers['cache-control']).toContain('no-store');
  });

  it('POST /batches/dry-run validates without issuing (DRY_RUN_OK)', async () => {
    const r = await app.inject({ method: 'POST', url: '/batches/dry-run', headers: auth, payload: { orders: [validOrder('2001'), validOrder('2002')] } });
    expect(r.statusCode).toBe(200);
    expect(r.json().valid).toBe(2);
    expect(r.json().previews[0].status).toBe('DRY_RUN_OK');
  });

  it('POST /batches processes and GET /batches/:id returns projections', async () => {
    const r = await app.inject({ method: 'POST', url: '/batches', headers: auth, payload: { batchId: 'b1', orders: [validOrder('3001'), validOrder('3002')] } });
    expect(r.json().processed).toBe(2);
    const g = await app.inject({ method: 'GET', url: '/batches/b1', headers: auth });
    expect(g.json().orders).toHaveLength(2);
    expect(g.json().batch.total).toBe(2);
  });

  it('retries a stored order by orderNumber', async () => {
    const r = await app.inject({ method: 'POST', url: '/orders/1042/retry', headers: auth });
    expect(r.statusCode).toBe(200);
    expect(r.json().status).toBe('DONE');
  });

  it('GET /settings returns effective config; PUT edits it (audited) and takes effect', async () => {
    const g = await app.inject({ method: 'GET', url: '/settings', headers: auth });
    expect(g.statusCode).toBe(200);
    expect(g.json().effective).toHaveProperty('pdfRetentionDays');
    const p = await app.inject({ method: 'PUT', url: '/settings', headers: auth, payload: { pdfRetentionDays: 45, shopifyNotifyCustomer: true } });
    expect(p.statusCode).toBe(200);
    expect(p.json().effective.pdfRetentionDays).toBe(45);
    expect(p.json().effective.shopifyNotifyCustomer).toBe(true);
    expect(p.json().overridden.pdfRetentionDays).toBe(true);
    // /health/env reflects the override
    const h = await app.inject({ method: 'GET', url: '/health/env', headers: auth });
    expect(h.json().pdfRetentionDays).toBe(45);
  });

  it('PUT /settings rejects an out-of-range retention', async () => {
    const r = await app.inject({ method: 'PUT', url: '/settings', headers: auth, payload: { pdfRetentionDays: -5 } });
    expect(r.statusCode).toBe(422);
  });

  it('POST /admin/purge runs the retention purge and returns counts (ADR-010)', async () => {
    const r = await app.inject({ method: 'POST', url: '/admin/purge', headers: auth });
    expect(r.statusCode).toBe(200);
    expect(r.json().purged).toHaveProperty('pdfs');
    expect(r.json().purged).toHaveProperty('orders');
    expect(r.json().purged).toHaveProperty('payloads');
  });

  it('rejects a Shopify webhook with a bad HMAC', async () => {
    const r = await app.inject({ method: 'POST', url: '/webhook/shopify', headers: { 'content-type': 'application/json', 'x-shopify-hmac-sha256': 'wrong' }, payload: JSON.stringify({ name: '#9001' }) });
    expect(r.statusCode).toBe(401);
  });

  it('accepts a Shopify webhook with a valid HMAC (fast 200)', async () => {
    const shopifyOrder = {
      name: '#9001',
      email: 'shop-customer@example.gr',
      taxes_included: true,
      financial_status: 'paid',
      shipping_address: { name: 'Α. Δοκιμή', phone: '6900000001', address1: 'Οδός 1', city: 'Αθήνα', zip: '11111' },
      line_items: [{ title: 'Προϊόν', quantity: 1, price: '24.80', tax_lines: [{ rate: 0.24 }] }],
      note_attributes: [{ name: 'boxnow_locker_id', value: 'LCK9' }],
    };
    const raw = JSON.stringify(shopifyOrder);
    const hmac = createHmac('sha256', WHSEC).update(raw).digest('base64');
    const r = await app.inject({ method: 'POST', url: '/webhook/shopify', headers: { 'content-type': 'application/json', 'x-shopify-hmac-sha256': hmac }, payload: raw });
    expect(r.statusCode).toBe(200);
    expect(r.json().accepted).toBe('9001');
  });
});

// Isolated context so purging this DB never affects the suite above (GDPR retention, ADR-010).
describe('GET /orders/:n/detail — GDPR-purged payload', () => {
  let app2: FastifyInstance;
  let ctx2: OrchestratorContext;
  let dir2: string;

  beforeAll(async () => {
    dir2 = join(tmpdir(), `rigo-srv-${randomUUID()}`);
    ctx2 = await buildContext({ RIGO_ENV: 'sandbox', RIGO_DATA_DIR: dir2, RIGO_SHARED_SECRET: SECRET });
    app2 = buildServer(ctx2);
    await app2.ready();
  });

  afterAll(async () => {
    await app2.close();
    rmSync(dir2, { recursive: true, force: true });
  });

  it('returns payloadAvailable:false with customer/totals/shipping null + empty lines once the payload is purged', async () => {
    const seed = await app2.inject({ method: 'POST', url: '/process-order', headers: auth, payload: validOrder('7777') });
    expect(seed.statusCode).toBe(200);
    // Purge only the PII payload (repo), leaving the idempotency record (store) intact.
    const purged = ctx2.repo.purgeOlderThan(0, new Date(Date.now() + 60_000));
    expect(purged).toBeGreaterThanOrEqual(1);

    const r = await app2.inject({ method: 'GET', url: '/orders/7777/detail', headers: auth });
    expect(r.statusCode).toBe(200);
    const body = r.json();
    expect(body.orderNumber).toBe('7777'); // base projection still present
    expect(body.payloadAvailable).toBe(false);
    expect(body.customer).toBeNull();
    expect(body.totals).toBeNull();
    expect(body.shipping).toBeNull();
    expect(body.lines).toEqual([]);
    expect(body.isInvoice).toBe(false);
    expect(body.notes).toBeNull();
  });
});
