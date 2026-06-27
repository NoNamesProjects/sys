import { timingSafeEqual } from 'node:crypto';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { isRigoError, safeParseOrder, parseAnyOrdersCsv, describeEnv, type Order, type OrderStatus } from '@rigo/core';
import { processOrder, type ProcessDeps } from './process-order.js';
import { toProjection, toDetailProjection } from './projection.js';
import { verifyShopifyHmac, mapShopifyOrder, shopifyOrderGid, lockerCandidateFields } from './shopify.js';
import { purgeExpired, getEffectiveSettings, type OrchestratorContext } from './context.js';

function constantTimeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

interface RawBodyRequest extends FastifyRequest {
  rawBody?: string;
}

export interface BuildServerOptions {
  /** Inject a clock for deterministic created_at in tests. */
  now?: () => Date;
}

export function buildServer(ctx: OrchestratorContext, opts: BuildServerOptions = {}): FastifyInstance {
  const app = Fastify({ logger: false });
  const repo = ctx.repo;
  const deps: ProcessDeps = ctx.deps;
  const now = opts.now ?? (() => new Date());

  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => {
    (req as RawBodyRequest).rawBody = body as string;
    try {
      done(null, (body as string).length ? JSON.parse(body as string) : {});
    } catch (err) {
      done(err as Error);
    }
  });

  // ── auth: X-Rigo-Secret on everything except health + webhook (HMAC-verified) ──
  app.addHook('onRequest', async (req, reply) => {
    const url = req.url.split('?')[0]!;
    if (url === '/healthz' || url.startsWith('/webhook/')) return;
    if (!ctx.sharedSecret) return; // dev mode: no secret configured
    const provided = (req.headers['x-rigo-secret'] as string) ?? '';
    if (!constantTimeEqual(provided, ctx.sharedSecret)) {
      await reply.code(401).send({ ok: false, error: { code: 'RIGO_UNAUTHORIZED', message: 'missing or invalid X-Rigo-Secret', retryable: false } });
    }
  });

  app.setErrorHandler((err, _req, reply) => {
    if (isRigoError(err)) {
      void reply.code(err.httpStatus).send(err.toEnvelope());
      return;
    }
    ctx.logger.error({ err: { message: (err as Error)?.message } }, 'unhandled error');
    void reply.code(500).send({ ok: false, error: { code: 'RIGO_INTERNAL', message: 'internal error', retryable: false } });
  });

  // ── health ──
  app.get('/healthz', async () => ({ ok: true, env: ctx.core.env }));
  app.get('/health/env', async () => {
    const eff = getEffectiveSettings(ctx);
    return {
      ok: true,
      env: ctx.core.env,
      description: describeEnv(ctx.core),
      mode: ctx.mode,
      credentials: { boxnow: ctx.mode.boxnow === 'live', oxygen: ctx.mode.oxygen === 'live', email: ctx.mode.email === 'live' },
      pdfRetentionDays: eff.pdfRetentionDays,
      shopify: { configured: Boolean(ctx.shopify), lockerKeyConfigured: eff.shopifyLockerKeys.length > 0, notifyCustomer: eff.shopifyNotifyCustomer },
    };
  });

  // ── settings (read effective; PUT edits non-secret operational overrides, audited) ──
  function settingsView() {
    const eff = getEffectiveSettings(ctx);
    const stored = repo.getSettings();
    return {
      effective: { pdfRetentionDays: eff.pdfRetentionDays, shopifyLockerKey: eff.shopifyLockerKeys[0] ?? '', shopifyNotifyCustomer: eff.shopifyNotifyCustomer },
      overridden: { pdfRetentionDays: 'pdfRetentionDays' in stored, shopifyLockerKey: 'shopifyLockerKey' in stored, shopifyNotifyCustomer: 'shopifyNotifyCustomer' in stored },
    };
  }
  app.get('/settings', async () => settingsView());
  app.put('/settings', async (req, reply) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const patch: Record<string, string> = {};
    if (body.pdfRetentionDays != null) {
      const d = Number(body.pdfRetentionDays);
      if (!Number.isFinite(d) || d < 0 || d > 3650) {
        return reply.code(422).send({ ok: false, error: { code: 'RIGO_VALIDATION', message: 'pdfRetentionDays must be 0–3650', retryable: false } });
      }
      patch.pdfRetentionDays = String(Math.trunc(d));
    }
    if (typeof body.shopifyLockerKey === 'string') patch.shopifyLockerKey = body.shopifyLockerKey.trim();
    if (typeof body.shopifyNotifyCustomer === 'boolean') patch.shopifyNotifyCustomer = String(body.shopifyNotifyCustomer);
    if (Object.keys(patch).length === 0) {
      return reply.code(422).send({ ok: false, error: { code: 'RIGO_VALIDATION', message: 'no editable settings in patch', retryable: false } });
    }
    const ts = now().toISOString();
    repo.setSettings(patch, ts);
    repo.audit('settings.update', JSON.stringify(Object.keys(patch)), ts);
    return { ok: true, ...settingsView() };
  });

  // ── process a single order (n8n per-row, and the building block for batches) ──
  async function processAndStore(order: Order, batchId: string | null) {
    repo.savePayload(order, batchId, now().toISOString());
    const res = await processOrder(order, deps);
    return toProjection(res.record!);
  }

  app.post('/process-order', async (req, reply) => {
    const parsed = safeParseOrder(req.body);
    if (!parsed.ok) return reply.code(422).send(parsed.error.toEnvelope());
    return processAndStore(parsed.order, null);
  });

  // ── reprocess / retry / resend by stored order ──
  async function resumeByOrderNumber(orderNumber: string, reply: import('fastify').FastifyReply) {
    const order = repo.getPayload(orderNumber);
    if (!order) return reply.code(404).send({ ok: false, orderNumber, error: { code: 'RIGO_NOT_FOUND', message: 'order not found', retryable: false } });
    const res = await processOrder(order, deps);
    return toProjection(res.record!);
  }
  app.post('/orders/:n/process', async (req, reply) => resumeByOrderNumber((req.params as { n: string }).n, reply));
  app.post('/orders/:n/retry', async (req, reply) => resumeByOrderNumber((req.params as { n: string }).n, reply));
  app.post('/orders/:n/resend-email', async (req, reply) => resumeByOrderNumber((req.params as { n: string }).n, reply));

  // ── query projections (PII-masked) ──
  app.get('/orders', async (req) => {
    const query = req.query as { status?: string; q?: string; from?: string; to?: string; limit?: string; offset?: string };
    const filter = {
      ...(query.status ? { status: query.status as OrderStatus } : {}),
      ...(query.q ? { q: query.q } : {}),
      ...(query.from ? { from: query.from } : {}),
      ...(query.to ? { to: query.to } : {}),
      ...(query.limit ? { limit: Number(query.limit) } : {}),
      ...(query.offset ? { offset: Number(query.offset) } : {}),
    };
    return { orders: ctx.store.listOrders(filter).map(toProjection), total: ctx.store.countOrders(filter) };
  });

  app.get('/orders/:n', async (req, reply) => {
    const rec = ctx.store.getOrder((req.params as { n: string }).n);
    if (!rec) return reply.code(404).send({ ok: false, error: { code: 'RIGO_NOT_FOUND', message: 'order not found', retryable: false } });
    return toProjection(rec);
  });

  // ── operator-only single-order detail (PII + lines + money; secret-gated, never logged) ──
  app.get('/orders/:n/detail', async (req, reply) => {
    const n = (req.params as { n: string }).n;
    const rec = ctx.store.getOrder(n);
    if (!rec) return reply.code(404).send({ ok: false, error: { code: 'RIGO_NOT_FOUND', message: 'order not found', retryable: false } });
    // A purged/corrupt payload must not 500 — degrade to payloadAvailable:false.
    let order: Order | null = null;
    try {
      order = repo.getPayload(n);
    } catch {
      order = null;
    }
    return toDetailProjection(rec, order);
  });

  for (const kind of ['label', 'receipt'] as const) {
    app.get(`/orders/:n/${kind}.pdf`, async (req, reply) => {
      const n = (req.params as { n: string }).n;
      const bytes = await ctx.pdfStore.load(n, kind);
      if (!bytes) return reply.code(404).send({ ok: false, error: { code: 'RIGO_NOT_FOUND', message: 'pdf not found', retryable: false } });
      return reply.header('content-type', 'application/pdf').header('cache-control', 'private, no-store').send(Buffer.from(bytes));
    });
  }

  // ── batches ──
  function parseBatchBody(body: unknown): { orders: Order[]; errors: unknown[] } {
    const b = (body ?? {}) as { csv?: string; orders?: unknown[] };
    if (typeof b.csv === 'string') {
      // Auto-detects a Shopify export vs the native schema; reuses the configured locker/ΑΦΜ keys.
      const { orders, errors } = parseAnyOrdersCsv(b.csv, {
        lockerKeys: ctx.shopifyMapConfig.lockerKeys,
        afmKeys: ctx.shopifyMapConfig.afmKeys,
      });
      return { orders, errors };
    }
    const orders: Order[] = [];
    const errors: unknown[] = [];
    for (const o of b.orders ?? []) {
      const parsed = safeParseOrder(o);
      if (parsed.ok) orders.push(parsed.order);
      else errors.push({ issues: parsed.error.issues });
    }
    return { orders, errors };
  }

  app.post('/batches/dry-run', async (req) => {
    const { orders, errors } = parseBatchBody(req.body);
    const previews = [];
    for (const order of orders) {
      const res = await processOrder(order, deps, { dryRun: true });
      previews.push({ orderNumber: order.orderNumber, status: res.status, preview: res.preview });
    }
    return { dryRun: true, valid: orders.length, invalid: errors.length, errors, previews };
  });

  app.post('/batches', async (req) => {
    const body = (req.body ?? {}) as { batchId?: string };
    const { orders, errors } = parseBatchBody(req.body);
    const batchId = body.batchId ?? `batch-${now().toISOString().slice(0, 19).replace(/[:T]/g, '')}`;
    repo.createBatch(batchId, orders.length, now().toISOString());
    const results = [];
    for (const order of orders) results.push(await processAndStore(order, batchId));
    return { batchId, processed: results.length, invalid: errors.length, errors, orders: results };
  });

  app.get('/batches/:id', async (req, reply) => {
    const id = (req.params as { id: string }).id;
    const batch = repo.getBatch(id);
    if (!batch) return reply.code(404).send({ ok: false, error: { code: 'RIGO_NOT_FOUND', message: 'batch not found', retryable: false } });
    const orderNumbers = repo.getBatchOrderNumbers(id);
    const orders = orderNumbers.map((n) => ctx.store.getOrder(n)).filter((r) => r != null).map((r) => toProjection(r!));
    return { batch, orders };
  });

  // ── ADR-010 retention purge (on-demand, observable) ──
  app.post('/admin/purge', async () => {
    const purged = purgeExpired(ctx);
    return { ok: true, purged };
  });

  // ── Shopify webhook (orders/paid): HMAC verify, fast-200, async worker ──
  app.post('/webhook/shopify', async (req, reply) => {
    if (!ctx.shopifyWebhookSecret) return reply.code(503).send({ ok: false, error: { code: 'RIGO_WEBHOOK_DISABLED', message: 'webhook secret not configured', retryable: false } });
    const raw = (req as RawBodyRequest).rawBody ?? '';
    const hmac = req.headers['x-shopify-hmac-sha256'] as string | undefined;
    if (!verifyShopifyHmac(raw, hmac, ctx.shopifyWebhookSecret)) {
      return reply.code(401).send({ ok: false, error: { code: 'RIGO_WEBHOOK_HMAC', message: 'invalid HMAC', retryable: false } });
    }
    // Helps the operator find the store-specific locker key from a real order (ADR / Phase-0).
    ctx.logger.debug({ candidates: lockerCandidateFields(req.body) }, 'shopify locker candidate fields');
    const gid = shopifyOrderGid(req.body);
    const eff = getEffectiveSettings(ctx);
    let order: Order;
    try {
      order = mapShopifyOrder(req.body, { lockerKeys: eff.shopifyLockerKeys, afmKeys: eff.shopifyAfmKeys });
    } catch (err) {
      // Acknowledge so Shopify doesn't retry a permanently-unmappable order; log for review.
      ctx.logger.warn({ err: isRigoError(err) ? err.code : 'map-error' }, 'shopify order could not be mapped');
      return reply.code(200).send({ ok: true, mapped: false });
    }
    // fast-200 + async worker so we never exceed Shopify's webhook timeout
    void reply.code(200).send({ ok: true, accepted: order.orderNumber });
    setImmediate(async () => {
      try {
        const projection = await processAndStore(order, null);
        // Write the BOX NOW voucher back to Shopify as a fulfillment + tracking (token-gated).
        if (projection.status === 'DONE' && ctx.shopify && gid && projection.voucher) {
          const r = await ctx.shopify.createFulfillment(gid, { number: projection.voucher, url: projection.trackingUrl ?? '', notifyCustomer: eff.shopifyNotifyCustomer });
          ctx.logger.info({ orderNumber: order.orderNumber, fulfillmentId: r.fulfillmentId, skipped: r.skipped }, 'shopify fulfillment written');
        }
      } catch (err) {
        ctx.logger.error({ err: isRigoError(err) ? err.code : 'process-error', orderNumber: order.orderNumber }, 'async webhook processing failed');
      }
    });
    return reply;
  });

  app.addHook('onClose', async () => repo.close());
  return app;
}
