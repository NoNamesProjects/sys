import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createHmac } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { FastifyInstance } from 'fastify';
import { ConfigError } from '@rigo/core';
import { buildContext, type OrchestratorContext } from '../src/context.js';
import { buildServer } from '../src/server.js';
import { MockNotifier } from '../src/mocks.js';
import type { LabelPort, ReceiptPort } from '../src/ports.js';

// Read the append-only audit log directly (the repo exposes no reader) to prove order.edit is logged
// with field NAMES only. node:sqlite is loaded via createRequire to match the source's resolver dance.
const requireNode = createRequire(import.meta.url);
function readAuditActions(dataDir: string): Array<{ action: string; detail: string }> {
  const { DatabaseSync } = requireNode('node:sqlite') as typeof import('node:sqlite');
  const db = new DatabaseSync(join(dataDir, 'rigo-sandbox-repo.sqlite'));
  db.exec('PRAGMA busy_timeout = 3000;');
  try {
    return db.prepare('SELECT action, detail FROM audit_log ORDER BY id').all() as Array<{ action: string; detail: string }>;
  } finally {
    db.close();
  }
}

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

  it('GET /health/env reports mock mode + credential presence + alerts diagnostic', async () => {
    const r = await app.inject({ method: 'GET', url: '/health/env', headers: auth });
    expect(r.statusCode).toBe(200);
    expect(r.json().mode).toMatchObject({ boxnow: 'mock', oxygen: 'mock', email: 'mock', alerts: 'mock' });
    expect(r.json().credentials).toEqual({ boxnow: false, oxygen: false, email: false });
    // alerts diagnostic: channel + configured boolean only (no token/recipient value ever)
    expect(r.json().alerts).toEqual({ channel: 'mock', configured: false });
    expect(JSON.stringify(r.json())).not.toContain('TELEGRAM');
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

// ── Bulk actions ──────────────────────────────────────────────────────────────────────────────
describe('POST /orders/bulk-action', () => {
  let appB: FastifyInstance;
  let dirB: string;

  beforeAll(async () => {
    dirB = join(tmpdir(), `rigo-bulk-${randomUUID()}`);
    const ctx = await buildContext({ RIGO_ENV: 'sandbox', RIGO_DATA_DIR: dirB, RIGO_SHARED_SECRET: SECRET });
    // Force order 5002 into ERROR_EMAIL by making its email send always throw (others stay DONE).
    const origEmail = ctx.deps.email;
    ctx.deps.email = {
      send: (order, attachments) =>
        order.orderNumber === '5002' ? Promise.reject(new Error('mock smtp down')) : origEmail.send(order, attachments),
    };
    appB = buildServer(ctx);
    await appB.ready();
    await appB.inject({ method: 'POST', url: '/process-order', headers: auth, payload: validOrder('5001') }); // → DONE
    await appB.inject({ method: 'POST', url: '/process-order', headers: auth, payload: validOrder('5002') }); // → ERROR_EMAIL
  });

  afterAll(async () => {
    await appB.close();
    rmSync(dirB, { recursive: true, force: true });
  });

  it('returns one result row per orderNumber with ok booleans; a missing order never aborts the batch', async () => {
    const r = await appB.inject({ method: 'POST', url: '/orders/bulk-action', headers: auth, payload: { orderNumbers: ['5001', '5002', 'ghost'], action: 'retry' } });
    expect(r.statusCode).toBe(200);
    const results = r.json().results as Array<{ orderNumber: string; ok: boolean; status: string | null; error: string | null }>;
    expect(results).toHaveLength(3);
    const by = Object.fromEntries(results.map((x) => [x.orderNumber, x]));
    expect(by['5001'].ok).toBe(true);
    expect(by['5001'].status).toBe('DONE');
    // the ERROR_EMAIL order still "ran" — the action surfaces its status rather than throwing
    expect(by['5002'].ok).toBe(true);
    expect(by['5002'].status).toBe('ERROR_EMAIL');
    // a gone/unknown payload is reported per-row, not as a 500
    expect(by['ghost'].ok).toBe(false);
    expect(by['ghost'].status).toBeNull();
    expect(by['ghost'].error).toBeTruthy();
  });

  it('rejects without the shared secret (401)', async () => {
    const r = await appB.inject({ method: 'POST', url: '/orders/bulk-action', payload: { orderNumbers: ['5001'], action: 'retry' } });
    expect(r.statusCode).toBe(401);
  });

  it('rejects an unknown action (400)', async () => {
    const r = await appB.inject({ method: 'POST', url: '/orders/bulk-action', headers: auth, payload: { orderNumbers: ['5001'], action: 'delete' } });
    expect(r.statusCode).toBe(400);
  });
});

// ── Edit + fix-and-reprocess ────────────────────────────────────────────────────────────────────
describe('POST /orders/:n/edit', () => {
  let appE: FastifyInstance;
  let dirE: string;

  beforeAll(async () => {
    dirE = join(tmpdir(), `rigo-edit-${randomUUID()}`);
    const ctx = await buildContext({ RIGO_ENV: 'sandbox', RIGO_DATA_DIR: dirE, RIGO_SHARED_SECRET: SECRET });
    appE = buildServer(ctx);
    await appE.ready();
    await appE.inject({ method: 'POST', url: '/process-order', headers: auth, payload: validOrder('6001') }); // stored payload
  });

  afterAll(async () => {
    await appE.close();
    rmSync(dirE, { recursive: true, force: true });
  });

  it('edits a field (reprocess:false) → 200 dossier with the new value, persisted + audited (names only)', async () => {
    const r = await appE.inject({
      method: 'POST',
      url: '/orders/6001/edit',
      headers: auth,
      payload: { patch: { customer: { email: 'fixed@example.gr' } }, reprocess: false },
    });
    expect(r.statusCode).toBe(200);
    const body = r.json();
    expect(body.payloadAvailable).toBe(true);
    expect(body.customer.email).toBe('fixed@example.gr');
    // persisted: a fresh detail read reflects the edit
    const d = await appE.inject({ method: 'GET', url: '/orders/6001/detail', headers: auth });
    expect(d.json().customer.email).toBe('fixed@example.gr');
    // audit row carries field NAMES only — never the value/PII
    const edit = readAuditActions(dirE).find((a) => a.action === 'order.edit');
    expect(edit).toBeTruthy();
    expect(edit!.detail).toContain('customer.email');
    expect(edit!.detail).not.toContain('fixed@example.gr');
  });

  it('a subsequent retry does not 409 — updateOrderHash re-pointed the canonical hash', async () => {
    const r = await appE.inject({ method: 'POST', url: '/orders/6001/retry', headers: auth });
    expect(r.statusCode).toBe(200);
  });

  it('an edit that makes the order invalid (bad email) → 422 with PII-free field issues', async () => {
    const r = await appE.inject({ method: 'POST', url: '/orders/6001/edit', headers: auth, payload: { patch: { customer: { email: 'not-an-email' } } } });
    expect(r.statusCode).toBe(422);
    const err = r.json().error;
    expect(err.code).toBe('RIGO_VALIDATION');
    expect(err.details.issues.some((i: { path: string }) => i.path.includes('email'))).toBe(true);
  });

  it('a B2C edit that omits vatNumber still succeeds (ΑΦΜ optional unless isInvoice)', async () => {
    const r = await appE.inject({ method: 'POST', url: '/orders/6001/edit', headers: auth, payload: { patch: { customer: { phone: '6900000123' } }, reprocess: false } });
    expect(r.statusCode).toBe(200);
    const body = r.json();
    expect(body.isInvoice).toBe(false);
    expect(body.customer.vatNumber).toBeNull();
  });

  it('editing an order whose payload is gone → 409 RIGO_PAYLOAD_GONE', async () => {
    const r = await appE.inject({ method: 'POST', url: '/orders/no-such-order/edit', headers: auth, payload: { patch: { customer: { email: 'x@example.gr' } } } });
    expect(r.statusCode).toBe(409);
    expect(r.json().error.code).toBe('RIGO_PAYLOAD_GONE');
  });
});

// ── BOX NOW delivery tracking (Phase B) — uses the shared `app` (sandbox, no BOXNOW secret →
// accepts unauthenticated; order 1042 was seeded DONE by the suite above). ──────────────────────
describe('POST /webhook/boxnow + delivery projection', () => {
  it('maps a status onto a seeded order; the dossier then carries delivery.{state,label,updatedAt}', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/webhook/boxnow',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ orderNumber: '1042', status: 'Delivered' }),
    });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ ok: true, mapped: true, state: 'DELIVERED' });
    const d = await app.inject({ method: 'GET', url: '/orders/1042/detail', headers: auth });
    expect(d.json().delivery).toMatchObject({ state: 'DELIVERED', label: 'Παραδόθηκε' });
    expect(typeof d.json().delivery.updatedAt).toBe('string');
  });

  it('returns { ok:true, mapped:false } for an unknown order — never 500', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/webhook/boxnow',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ orderNumber: 'no-such-order', status: 'InTransit' }),
    });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ ok: true, mapped: false });
  });

  it('resolves the order by its stored BOX NOW voucher when no orderNumber is given', async () => {
    const masked = await app.inject({ method: 'GET', url: '/orders/1042', headers: auth });
    const voucher = masked.json().voucher as string;
    expect(voucher).toMatch(/^\d{10}$/);
    const r = await app.inject({
      method: 'POST',
      url: '/webhook/boxnow',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ voucher, status: 'delivered_to_locker' }),
    });
    expect(r.json()).toMatchObject({ ok: true, mapped: true, state: 'IN_LOCKER' });
  });

  it('the masked list projection carries the delivery hint (state+label) and STILL no PII', async () => {
    const r = await app.inject({ method: 'GET', url: '/orders', headers: auth });
    const orders = r.json().orders as Array<Record<string, unknown>>;
    const o = orders.find((x) => x.orderNumber === '1042')!;
    expect(o.delivery).toBeTruthy();
    const hint = o.delivery as { state: string; label: string };
    expect(hint.state).toBeTruthy();
    expect(hint.label).toBeTruthy();
    expect(hint).not.toHaveProperty('updatedAt'); // hint is state+label only
    expect(o).not.toHaveProperty('customer');
    expect(JSON.stringify(o)).not.toContain('g@example.gr');
    expect(JSON.stringify(o)).not.toContain('Παπαδόπουλος');
  });

  it('DEV simulate POST /orders/:n/dev-delivery (sandbox, secret-gated) sets state + returns dossier', async () => {
    const r = await app.inject({ method: 'POST', url: '/orders/1042/dev-delivery', headers: auth, payload: { state: 'IN_TRANSIT' } });
    expect(r.statusCode).toBe(200);
    expect(r.json().delivery).toMatchObject({ state: 'IN_TRANSIT', label: 'Σε μεταφορά' });
  });

  it('dev-delivery rejects an invalid state (422) and an unknown order (404)', async () => {
    const bad = await app.inject({ method: 'POST', url: '/orders/1042/dev-delivery', headers: auth, payload: { state: 'NOPE' } });
    expect(bad.statusCode).toBe(422);
    const missing = await app.inject({ method: 'POST', url: '/orders/ghost/dev-delivery', headers: auth, payload: { state: 'DELIVERED' } });
    expect(missing.statusCode).toBe(404);
  });

  it('dev-delivery requires the shared secret (401, since it is NOT a /webhook/* route)', async () => {
    const r = await app.inject({ method: 'POST', url: '/orders/1042/dev-delivery', payload: { state: 'DELIVERED' } });
    expect(r.statusCode).toBe(401);
  });
});

// ── BOX NOW webhook HMAC (secret configured) — mirrors the Shopify HMAC tests. ──────────────────
describe('POST /webhook/boxnow — HMAC verification', () => {
  let appH: FastifyInstance;
  let dirH: string;
  const BXSEC = 'boxnow-webhook-secret';

  beforeAll(async () => {
    dirH = join(tmpdir(), `rigo-bxhmac-${randomUUID()}`);
    const ctx = await buildContext({ RIGO_ENV: 'sandbox', RIGO_DATA_DIR: dirH, RIGO_SHARED_SECRET: SECRET, BOXNOW_WEBHOOK_SECRET: BXSEC });
    appH = buildServer(ctx);
    await appH.ready();
    await appH.inject({ method: 'POST', url: '/process-order', headers: auth, payload: validOrder('9100') });
  });

  afterAll(async () => {
    await appH.close();
    rmSync(dirH, { recursive: true, force: true });
  });

  it('rejects a bad HMAC (401)', async () => {
    const r = await appH.inject({
      method: 'POST',
      url: '/webhook/boxnow',
      headers: { 'content-type': 'application/json', 'x-boxnow-hmac-sha256': 'wrong' },
      payload: JSON.stringify({ orderNumber: '9100', status: 'Delivered' }),
    });
    expect(r.statusCode).toBe(401);
  });

  it('accepts a valid HMAC and maps the delivery state', async () => {
    const raw = JSON.stringify({ orderNumber: '9100', status: 'Delivered' });
    const hmac = createHmac('sha256', BXSEC).update(raw).digest('base64');
    const r = await appH.inject({
      method: 'POST',
      url: '/webhook/boxnow',
      headers: { 'content-type': 'application/json', 'x-boxnow-hmac-sha256': hmac },
      payload: raw,
    });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ ok: true, mapped: true, state: 'DELIVERED' });
  });
});

// ── Failure alerts (Phase B) — notifier fires on TRANSITION into a problem status, deduped, PII-free.
describe('failure alerts — notifier transitions', () => {
  let appN: FastifyInstance;
  let dirN: string;
  let notifier: MockNotifier;

  beforeAll(async () => {
    dirN = join(tmpdir(), `rigo-alert-${randomUUID()}`);
    const ctx = await buildContext({ RIGO_ENV: 'sandbox', RIGO_DATA_DIR: dirN, RIGO_SHARED_SECRET: SECRET });
    notifier = new MockNotifier();
    ctx.deps.notifier = notifier;
    // Force order 8002's BOX NOW label to always fail → FAILED; everything else issues normally.
    const origLabel = ctx.deps.label;
    const failingLabel: LabelPort = {
      buildRequest: (o) => origLabel.buildRequest(o),
      createLabel: (o) => (o.orderNumber === '8002' ? Promise.reject(new Error('boxnow down')) : origLabel.createLabel(o)),
    };
    ctx.deps.label = failingLabel;
    appN = buildServer(ctx);
    await appN.ready();
  });

  afterAll(async () => {
    await appN.close();
    rmSync(dirN, { recursive: true, force: true });
  });

  it('does NOT alert for a clean DONE order', async () => {
    const r = await appN.inject({ method: 'POST', url: '/process-order', headers: auth, payload: validOrder('8001') });
    expect(r.json().status).toBe('DONE');
    expect(notifier.events.some((e) => e.orderNumber === '8001')).toBe(false);
  });

  it('fires exactly once on the transition into FAILED, with a PII-FREE event', async () => {
    const r = await appN.inject({ method: 'POST', url: '/process-order', headers: auth, payload: validOrder('8002') });
    expect(r.json().status).toBe('FAILED');
    const evs = notifier.events.filter((e) => e.orderNumber === '8002');
    expect(evs).toHaveLength(1);
    expect(evs[0]!.status).toBe('FAILED');
    expect(evs[0]!.step).toBe('Ετικέτα');
    // the AlertEvent must carry NO customer PII (name / email / phone)
    const blob = JSON.stringify(evs[0]);
    expect(blob).not.toContain('g@example.gr');
    expect(blob).not.toContain('Παπαδόπουλος');
    expect(blob).not.toContain('6900000000');
  });

  it('does NOT re-alert when a still-FAILED order is reprocessed (dedupe on unchanged status)', async () => {
    const r = await appN.inject({ method: 'POST', url: '/orders/8002/retry', headers: auth });
    expect(r.json().status).toBe('FAILED');
    expect(notifier.events.filter((e) => e.orderNumber === '8002')).toHaveLength(1); // unchanged
  });
});

// ── Phase C (5) analytics — GET /stats ──────────────────────────────────────────────────────────
describe('GET /stats — analytics aggregates', () => {
  let appS: FastifyInstance;
  let dirS: string;

  beforeAll(async () => {
    dirS = join(tmpdir(), `rigo-stats-${randomUUID()}`);
    const ctx = await buildContext({ RIGO_ENV: 'sandbox', RIGO_DATA_DIR: dirS, RIGO_SHARED_SECRET: SECRET });
    // Force a known status mix: 7012 label fails → FAILED; 7011 email fails → ERROR_EMAIL; rest DONE.
    // Throw RigoErrors so the persisted error_json carries a `code` (proves topFailures wiring).
    const origLabel = ctx.deps.label;
    ctx.deps.label = {
      buildRequest: (o) => origLabel.buildRequest(o),
      createLabel: (o) => (o.orderNumber === '7012' ? Promise.reject(new ConfigError('boxnow down', 'BOXNOW_TEST_FAIL')) : origLabel.createLabel(o)),
    };
    const origEmail = ctx.deps.email;
    ctx.deps.email = {
      send: (o, a) => (o.orderNumber === '7011' ? Promise.reject(new ConfigError('smtp down', 'EMAIL_TEST_FAIL')) : origEmail.send(o, a)),
    };
    appS = buildServer(ctx);
    await appS.ready();
    for (const n of ['7001', '7002', '7011', '7012']) {
      await appS.inject({ method: 'POST', url: '/process-order', headers: auth, payload: validOrder(n) });
    }
  });

  afterAll(async () => {
    await appS.close();
    rmSync(dirS, { recursive: true, force: true });
  });

  it('requires the shared secret (401)', async () => {
    const r = await appS.inject({ method: 'GET', url: '/stats' });
    expect(r.statusCode).toBe(401);
  });

  it('aggregates byStatus / successRate / issued totals / topFailures / volumeByDay', async () => {
    const r = await appS.inject({ method: 'GET', url: '/stats', headers: auth });
    expect(r.statusCode).toBe(200);
    const s = r.json();
    expect(s.total).toBe(4);
    expect(s.byStatus.DONE).toBe(2);
    expect(s.byStatus.ERROR_EMAIL).toBe(1);
    expect(s.byStatus.FAILED).toBe(1);
    expect(s.successRate).toBe(0.5); // DONE / total
    // issued totals over the 2 DONE orders (2×€10 net + 24% = €24.80 gross each) as "d.dd" strings
    expect(s.issued.count).toBe(2);
    expect(typeof s.issued.gross).toBe('string');
    expect(s.issued.gross).toMatch(/^\d+\.\d{2}$/);
    expect(s.issued.gross).toBe('49.60');
    expect(s.issued.vat).toBe('9.60');
    // topFailures surfaces the seeded FAILED code
    expect(s.topFailures.some((f: { code: string }) => f.code === 'BOXNOW_TEST_FAIL')).toBe(true);
    // volumeByDay buckets by created_at calendar day (all 4 seeded today)
    expect(Array.isArray(s.volumeByDay)).toBe(true);
    expect(s.volumeByDay[0].day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(s.volumeByDay.reduce((a: number, d: { count: number }) => a + d.count, 0)).toBe(4);
    // avgHoursToDone is a number (mock issues instantly ⇒ ~0), never a raw ms count
    expect(typeof s.avgHoursToDone).toBe('number');
  });

  it('honors the created_at window (a future `from` yields an empty, zero-money stats view)', async () => {
    const r = await appS.inject({ method: 'GET', url: '/stats?from=2999-01-01', headers: auth });
    expect(r.statusCode).toBe(200);
    const s = r.json();
    expect(s.total).toBe(0);
    expect(s.issued).toEqual({ count: 0, gross: '0.00', vat: '0.00' });
    expect(s.avgHoursToDone).toBeNull();
  });
});

// ── Phase C (6) audit viewer — GET /audit ───────────────────────────────────────────────────────
describe('GET /audit — append-only viewer', () => {
  let appA: FastifyInstance;
  let dirA: string;

  beforeAll(async () => {
    dirA = join(tmpdir(), `rigo-audit-${randomUUID()}`);
    const ctx = await buildContext({ RIGO_ENV: 'sandbox', RIGO_DATA_DIR: dirA, RIGO_SHARED_SECRET: SECRET });
    appA = buildServer(ctx);
    await appA.ready();
    await appA.inject({ method: 'POST', url: '/process-order', headers: auth, payload: validOrder('A100') });
    // two auditable actions in order: settings.update (id 1) then order.edit (id 2)
    await appA.inject({ method: 'PUT', url: '/settings', headers: auth, payload: { pdfRetentionDays: 30 } });
    await appA.inject({ method: 'POST', url: '/orders/A100/edit', headers: auth, payload: { patch: { customer: { phone: '6900000999' } }, reprocess: false } });
  });

  afterAll(async () => {
    await appA.close();
    rmSync(dirA, { recursive: true, force: true });
  });

  it('requires the shared secret (401)', async () => {
    const r = await appA.inject({ method: 'GET', url: '/audit' });
    expect(r.statusCode).toBe(401);
  });

  it('returns entries newest-first with a total, and the detail carries NO PII', async () => {
    const r = await appA.inject({ method: 'GET', url: '/audit', headers: auth });
    expect(r.statusCode).toBe(200);
    const body = r.json();
    expect(body.total).toBe(2);
    expect(body.entries[0].action).toBe('order.edit'); // newest first
    expect(body.entries[1].action).toBe('settings.update');
    // the edit detail logs field NAMES only — never the phone value
    expect(body.entries[0].detail).toContain('customer.phone');
    expect(JSON.stringify(body.entries)).not.toContain('6900000999');
    expect(JSON.stringify(body.entries)).not.toContain('6900000000');
  });

  it('paginates (limit/offset), newest page first', async () => {
    const p0 = await appA.inject({ method: 'GET', url: '/audit?limit=1&offset=0', headers: auth });
    const p1 = await appA.inject({ method: 'GET', url: '/audit?limit=1&offset=1', headers: auth });
    expect(p0.json().entries).toHaveLength(1);
    expect(p1.json().entries).toHaveLength(1);
    expect(p0.json().entries[0].action).toBe('order.edit');
    expect(p1.json().entries[0].action).toBe('settings.update');
    expect(p0.json().entries[0].id).not.toBe(p1.json().entries[0].id);
  });
});

// ── Phase C (7) credit notes / returns — POST /orders/:n/credit-note ─────────────────────────────
describe('POST /orders/:n/credit-note — operator-confirmed returns', () => {
  let appC: FastifyInstance;
  let dirC: string;

  beforeAll(async () => {
    dirC = join(tmpdir(), `rigo-credit-${randomUUID()}`);
    const ctx = await buildContext({ RIGO_ENV: 'sandbox', RIGO_DATA_DIR: dirC, RIGO_SHARED_SECRET: SECRET });
    // 4090's receipt issuance always fails → oxygen never DONE → NEEDS_REVIEW (no ΜΑΡΚ issued).
    const orig = ctx.deps.receipt;
    const wrapped: ReceiptPort = {
      buildPayload: (o) => orig.buildPayload(o),
      issue: (o) => (o.orderNumber === '4090' ? Promise.reject(new Error('oxygen down')) : orig.issue(o)),
      issueCreditNote: (o, original) => orig.issueCreditNote!(o, original),
    };
    ctx.deps.receipt = wrapped;
    appC = buildServer(ctx);
    await appC.ready();
    await appC.inject({ method: 'POST', url: '/process-order', headers: auth, payload: validOrder('4080') }); // → DONE
    await appC.inject({ method: 'POST', url: '/process-order', headers: auth, payload: validOrder('4090') }); // → NEEDS_REVIEW
  });

  afterAll(async () => {
    await appC.close();
    rmSync(dirC, { recursive: true, force: true });
  });

  it('requires the shared secret (401)', async () => {
    const r = await appC.inject({ method: 'POST', url: '/orders/4080/credit-note' });
    expect(r.statusCode).toBe(401);
  });

  it('409 RIGO_NO_RECEIPT when no receipt was issued (oxygen not DONE)', async () => {
    const r = await appC.inject({ method: 'POST', url: '/orders/4090/credit-note', headers: auth });
    expect(r.statusCode).toBe(409);
    expect(r.json().error.code).toBe('RIGO_NO_RECEIPT');
  });

  it('404 for an unknown order', async () => {
    const r = await appC.inject({ method: 'POST', url: '/orders/no-such/credit-note', headers: auth });
    expect(r.statusCode).toBe(404);
  });

  it('issues a mock credit note on a DONE order → detail.creditNote.mark set + audit row (PII-free)', async () => {
    const r = await appC.inject({ method: 'POST', url: '/orders/4080/credit-note', headers: auth });
    expect(r.statusCode).toBe(200);
    const body = r.json();
    expect(body.creditNote).toBeTruthy();
    expect(body.creditNote.mark).toMatch(/^CN\d{10}$/); // deterministic mock mark
    expect(typeof body.creditNote.issuedAt).toBe('string');
    // persisted: a fresh detail read still carries it
    const d = await appC.inject({ method: 'GET', url: '/orders/4080/detail', headers: auth });
    expect(d.json().creditNote.mark).toBe(body.creditNote.mark);
    // audit row recorded with the order number only
    const cn = readAuditActions(dirC).find((a) => a.action === 'order.credit-note');
    expect(cn).toBeTruthy();
    expect(cn!.detail).toContain('4080');
  });

  it('a second credit-note call → 409 RIGO_CREDIT_EXISTS (idempotent guard)', async () => {
    const r = await appC.inject({ method: 'POST', url: '/orders/4080/credit-note', headers: auth });
    expect(r.statusCode).toBe(409);
    expect(r.json().error.code).toBe('RIGO_CREDIT_EXISTS');
  });
});

// ── Phase D — PUBLIC customer tracking GET /track/:n (NO shared secret, no PII, IP rate-limited) ──
// Isolated app + a fresh shared secret so we can prove the route is reachable WITHOUT the secret
// while the rest of the API still demands it. Distinct remoteAddress per test keeps the module-level
// rate limiter (shared across the whole process) from leaking between cases.
describe('GET /track/:n — public customer tracking (Phase D)', () => {
  let appT: FastifyInstance;
  let dirT: string;

  beforeAll(async () => {
    dirT = join(tmpdir(), `rigo-track-${randomUUID()}`);
    const ctx = await buildContext({ RIGO_ENV: 'sandbox', RIGO_DATA_DIR: dirT, RIGO_SHARED_SECRET: SECRET });
    appT = buildServer(ctx);
    await appT.ready();
    // Seed a DONE order (mock pipeline issues a 10-digit voucher + a boxnow.gr tracking URL).
    await appT.inject({ method: 'POST', url: '/process-order', headers: auth, payload: validOrder('T100') });
    // Give it a delivery state so /track can surface the delivery hint (secret-gated dev route).
    await appT.inject({ method: 'POST', url: '/orders/T100/dev-delivery', headers: auth, payload: { state: 'IN_LOCKER' } });
  });

  afterAll(async () => {
    await appT.close();
    rmSync(dirT, { recursive: true, force: true });
  });

  it('serves the tracking projection WITHOUT the shared secret (the route is public)', async () => {
    const r = await appT.inject({ method: 'GET', url: '/track/T100', remoteAddress: '203.0.113.1' });
    expect(r.statusCode).toBe(200);
    const body = r.json();
    expect(body.orderNumber).toBe('T100');
    expect(body.status).toBe('DONE');
    expect(body.statusLabel).toBe('Ολοκληρώθηκε');
    // the 4 pipeline steps, all DONE for a DONE order
    expect(body.steps).toHaveLength(4);
    expect(body.steps.map((s: { label: string }) => s.label)).toEqual(['Ετικέτα', 'Απόδειξη', 'Email', 'Έτοιμο']);
    expect(body.steps.every((s: { state: string }) => s.state === 'done')).toBe(true);
    // the customer's own BOX NOW tracking link (OK to expose)
    expect(typeof body.trackingUrl).toBe('string');
    expect(body.trackingUrl).toContain('boxnow.gr/track/');
    // the delivery hint is state + Greek label ONLY — never the updatedAt detail
    expect(body.delivery).toEqual({ state: 'IN_LOCKER', label: 'Στο locker' });
    expect(body.delivery).not.toHaveProperty('updatedAt');
    expect(typeof body.updatedAt).toBe('string');
  });

  it('exposes ZERO customer PII — no PII keys and the seeded email/surname appear nowhere', async () => {
    const r = await appT.inject({ method: 'GET', url: '/track/T100', remoteAddress: '203.0.113.2' });
    expect(r.statusCode).toBe(200);
    const body = r.json() as Record<string, unknown>;
    // no PII / operational keys leak into the public shape
    for (const k of ['customer', 'email', 'name', 'phone', 'address', 'mark', 'voucher', 'lines', 'totals', 'qrUrl', 'iviewUrl']) {
      expect(body).not.toHaveProperty(k);
    }
    // and the raw body string carries neither the seeded customer's email nor surname
    expect(r.payload).not.toContain('g@example.gr');
    expect(r.payload).not.toContain('Παπαδόπουλος');
    // the exact allow-listed key set, nothing more
    expect(Object.keys(body).sort()).toEqual(['delivery', 'orderNumber', 'status', 'statusLabel', 'steps', 'trackingUrl', 'updatedAt']);
  });

  it('returns 404 RIGO_NOT_FOUND for an unknown order (reveals nothing else)', async () => {
    const r = await appT.inject({ method: 'GET', url: '/track/does-not-exist', remoteAddress: '203.0.113.3' });
    expect(r.statusCode).toBe(404);
    expect(r.json()).toEqual({ ok: false, error: { code: 'RIGO_NOT_FOUND', message: 'order not found', retryable: false } });
  });

  it('a normal single call is 200; one IP past the fixed-window cap gets 429', async () => {
    const ip = '198.51.100.42'; // dedicated IP so this case owns its own window bucket
    const statuses: number[] = [];
    let limitedBody: { error?: { code?: string } } | null = null;
    for (let i = 0; i < 35; i++) {
      const r = await appT.inject({ method: 'GET', url: '/track/T100', remoteAddress: ip });
      statuses.push(r.statusCode);
      if (r.statusCode === 429 && !limitedBody) limitedBody = r.json();
    }
    expect(statuses[0]).toBe(200); // a normal single call within the window
    expect(statuses.filter((s) => s === 200)).toHaveLength(30); // exactly the 30/window cap pass
    expect(statuses[30]).toBe(429); // the first call past the cap is throttled
    expect(statuses.includes(429)).toBe(true);
    expect(limitedBody!.error!.code).toBe('RIGO_RATE_LIMITED');
  });

  it('the secret-protected routes are unchanged — GET /orders still 401s without the secret', async () => {
    const r = await appT.inject({ method: 'GET', url: '/orders', remoteAddress: '203.0.113.9' });
    expect(r.statusCode).toBe(401);
    expect(r.json().error.code).toBe('RIGO_UNAUTHORIZED');
  });
});

describe('GET /metrics — Prometheus exposition (Phase E)', () => {
  it('requires the shared secret (401)', async () => {
    const r = await app.inject({ method: 'GET', url: '/metrics' });
    expect(r.statusCode).toBe(401);
  });

  it('exposes rigo_orders_total by status, aggregate-only (no PII)', async () => {
    await app.inject({ method: 'POST', url: '/process-order', headers: auth, payload: validOrder('9100') });
    const r = await app.inject({ method: 'GET', url: '/metrics', headers: auth });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toContain('text/plain');
    expect(r.body).toContain('rigo_up 1');
    expect(r.body).toContain('rigo_process_uptime_seconds');
    expect(r.body).toMatch(/rigo_orders_total\{env="sandbox",status="[A-Z_]+"\} \d+/);
    // aggregate counts must never carry order/customer identifiers
    expect(r.body).not.toContain('9100');
    expect(r.body).not.toContain('g@example.gr');
  });
});
