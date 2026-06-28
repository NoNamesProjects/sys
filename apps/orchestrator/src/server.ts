import { timingSafeEqual } from 'node:crypto';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { isRigoError, safeParseOrder, orderHash, parseAnyOrdersCsv, describeEnv, mapBoxNowStatus, computeOrderTotals, Money, DELIVERY_STATES, isDeliveryState, type Order, type OrderStatus } from '@rigo/core';
import { processOrder, type ProcessDeps } from './process-order.js';
import { toProjection, toDetailProjection, toTrackProjection, type OrderProjection } from './projection.js';
import { verifyShopifyHmac, mapShopifyOrder, shopifyOrderGid, lockerCandidateFields } from './shopify.js';
import { purgeExpired, getEffectiveSettings, type OrchestratorContext } from './context.js';

function constantTimeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

/**
 * Tiny dependency-free fixed-window rate limiter for the PUBLIC GET /track/:n endpoint, keyed by
 * client IP: at most TRACK_RATE_LIMIT requests per TRACK_RATE_WINDOW_MS; once a window's count is
 * exceeded the route returns 429 until the window rolls over. It is module-level (shared across all
 * server instances in the process) and generous, and is active in EVERY env — but it is only an
 * in-process safety net for this single demo node. A real multi-instance deploy MUST front /track
 * with an edge rate limiter (Vercel/Cloudflare/WAF), since this Map is per-process and resets on
 * restart. Expired buckets are swept opportunistically so the Map can't grow unbounded.
 */
const TRACK_RATE_LIMIT = 30;
const TRACK_RATE_WINDOW_MS = 60_000;
const trackRateBuckets = new Map<string, { count: number; resetAt: number }>();

function trackRateLimited(ip: string, nowMs: number): boolean {
  const bucket = trackRateBuckets.get(ip);
  if (!bucket || nowMs >= bucket.resetAt) {
    // Opportunistic sweep of expired buckets to bound memory (cheap; only when a window rolls over).
    if (trackRateBuckets.size > 1000) {
      for (const [k, v] of trackRateBuckets) if (nowMs >= v.resetAt) trackRateBuckets.delete(k);
    }
    trackRateBuckets.set(ip, { count: 1, resetAt: nowMs + TRACK_RATE_WINDOW_MS });
    return false;
  }
  bucket.count += 1;
  return bucket.count > TRACK_RATE_LIMIT;
}

interface RawBodyRequest extends FastifyRequest {
  rawBody?: string;
}

/** Edit/fix-and-reprocess patch (mirrors apps/dashboard/lib/types.ts OrderEditPatch). */
interface OrderEditPatch {
  customer?: {
    email?: string;
    phone?: string;
    vatNumber?: string | null;
    address?: { line1?: string; number?: string; city?: string; postalCode?: string };
  };
  shipping?: { lockerId?: string };
  /** Full replacement of the order lines when provided. */
  lines?: Array<{ description: string; quantity: string | number; unitNetValue: string; vatCategory: string; sku?: string; discount?: string }>;
}

/**
 * Deep-merge an OrderEditPatch over an already-valid stored Order, returning the un-validated merged
 * object (re-parsed by the caller) plus the list of changed field NAMES (for the PII-free audit —
 * never values). Lines REPLACE wholesale when provided; customer.address merges per field.
 */
function applyEditPatch(order: Order, patch: OrderEditPatch): { merged: unknown; changed: string[] } {
  const changed: string[] = [];
  const next = JSON.parse(JSON.stringify(order)) as {
    customer: { email: string; phone: string; vatNumber?: string | null; address?: Record<string, string | undefined> };
    shipping: { lockerId?: string };
    lines: unknown[];
    [k: string]: unknown;
  };

  if (patch.customer) {
    const c = patch.customer;
    if (c.email !== undefined) { next.customer.email = c.email; changed.push('customer.email'); }
    if (c.phone !== undefined) { next.customer.phone = c.phone; changed.push('customer.phone'); }
    if (c.vatNumber !== undefined) { next.customer.vatNumber = c.vatNumber; changed.push('customer.vatNumber'); }
    if (c.address) {
      next.customer.address = { ...(next.customer.address ?? {}) };
      for (const k of ['line1', 'number', 'city', 'postalCode'] as const) {
        if (c.address[k] !== undefined) { next.customer.address[k] = c.address[k]; changed.push(`customer.address.${k}`); }
      }
    }
  }
  if (patch.shipping?.lockerId !== undefined) {
    next.shipping = { ...next.shipping, lockerId: patch.shipping.lockerId };
    changed.push('shipping.lockerId');
  }
  if (patch.lines !== undefined) {
    next.lines = patch.lines; // full replacement
    changed.push('lines');
  }
  return { merged: next, changed };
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

  // ── auth: X-Rigo-Secret on everything except health + webhook (HMAC-verified) + the PUBLIC
  // customer tracking route (GET /track/:n — no PII, its own IP rate limiter). The /track/ prefix
  // opens ONLY /track/<orderNumber>, nothing else. ──
  app.addHook('onRequest', async (req, reply) => {
    const url = req.url.split('?')[0]!;
    if (url === '/healthz' || url.startsWith('/webhook/') || url.startsWith('/track/')) return;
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

  // ── metrics (Phase E) — Prometheus text exposition. Secret-gated by the onRequest hook above
  // (not in the allowlist), so a scraper sends x-rigo-secret. Aggregate counts only — zero PII. ──
  app.get('/metrics', async (_req, reply) => {
    const counts = ctx.store.statusCounts();
    const env = ctx.core.env;
    const lines = [
      '# HELP rigo_up 1 when the orchestrator is serving.',
      '# TYPE rigo_up gauge',
      'rigo_up 1',
      '# HELP rigo_process_uptime_seconds Orchestrator process uptime in seconds.',
      '# TYPE rigo_process_uptime_seconds gauge',
      `rigo_process_uptime_seconds ${process.uptime().toFixed(0)}`,
      '# HELP rigo_orders_total Orders by overall status (env-scoped).',
      '# TYPE rigo_orders_total gauge',
    ];
    for (const [status, n] of Object.entries(counts)) {
      lines.push(`rigo_orders_total{env="${env}",status="${status}"} ${n}`);
    }
    return reply.header('content-type', 'text/plain; version=0.0.4; charset=utf-8').send(lines.join('\n') + '\n');
  });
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
      // Failure-alert diagnostic: channel + configured boolean only — NEVER the token/recipient value.
      alerts: { channel: ctx.mode.alerts, configured: ctx.mode.alerts !== 'mock' },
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
  // Re-runs the pipeline from the stored payload (idempotency skips DONE steps). Returns null when
  // the payload is gone. The single-order routes below and POST /orders/bulk-action share this.
  async function resumeStored(orderNumber: string): Promise<OrderProjection | null> {
    const order = repo.getPayload(orderNumber);
    if (!order) return null;
    const res = await processOrder(order, deps);
    return toProjection(res.record!);
  }
  async function resumeByOrderNumber(orderNumber: string, reply: import('fastify').FastifyReply) {
    const projection = await resumeStored(orderNumber);
    if (!projection) return reply.code(404).send({ ok: false, orderNumber, error: { code: 'RIGO_NOT_FOUND', message: 'order not found', retryable: false } });
    return projection;
  }
  app.post('/orders/:n/process', async (req, reply) => resumeByOrderNumber((req.params as { n: string }).n, reply));
  app.post('/orders/:n/retry', async (req, reply) => resumeByOrderNumber((req.params as { n: string }).n, reply));
  app.post('/orders/:n/resend-email', async (req, reply) => resumeByOrderNumber((req.params as { n: string }).n, reply));

  // ── bulk actions: one stored-order action across many orders; never let one failure abort the
  // batch (try/catch per order). retry/resend-email/reprocess all resume from the stored payload. ──
  app.post('/orders/bulk-action', async (req, reply) => {
    const body = (req.body ?? {}) as { orderNumbers?: unknown; action?: unknown };
    const action = body.action;
    if (action !== 'retry' && action !== 'resend-email' && action !== 'reprocess') {
      return reply.code(400).send({ ok: false, error: { code: 'RIGO_VALIDATION', message: "action must be 'retry' | 'resend-email' | 'reprocess'", retryable: false } });
    }
    const orderNumbers = Array.isArray(body.orderNumbers) ? body.orderNumbers.map((x) => String(x)) : [];
    if (orderNumbers.length === 0) {
      return reply.code(400).send({ ok: false, error: { code: 'RIGO_VALIDATION', message: 'orderNumbers must be a non-empty array', retryable: false } });
    }
    if (orderNumbers.length > 200) {
      return reply.code(400).send({ ok: false, error: { code: 'RIGO_VALIDATION', message: 'too many orderNumbers (max 200 per batch)', retryable: false } });
    }
    const results: Array<{ orderNumber: string; ok: boolean; status: string | null; error: string | null }> = [];
    for (const orderNumber of orderNumbers) {
      try {
        const projection = await resumeStored(orderNumber);
        if (!projection) results.push({ orderNumber, ok: false, status: null, error: 'order not found' });
        else results.push({ orderNumber, ok: true, status: projection.status, error: null });
      } catch (e) {
        results.push({ orderNumber, ok: false, status: null, error: String(e) });
      }
    }
    return { results };
  });

  // ── edit + (default) fix-and-reprocess a stored order. Editing NEVER re-issues a DONE receipt or
  // BOX NOW label — idempotency skips DONE steps; a wrong issued receipt needs a credit note. ──
  app.post('/orders/:n/edit', async (req, reply) => {
    const n = (req.params as { n: string }).n;
    const body = (req.body ?? {}) as { patch?: OrderEditPatch; reprocess?: boolean };
    const patch = body.patch ?? {};

    // (a) stored payload required — a GDPR-purged order cannot be edited.
    let current: Order | null = null;
    try {
      current = repo.getPayload(n);
    } catch {
      current = null;
    }
    if (!current) {
      return reply.code(409).send({ ok: false, error: { code: 'RIGO_PAYLOAD_GONE', message: 'στοιχεία διαγράφηκαν, δεν γίνεται επεξεργασία', retryable: false } });
    }

    // (b) deep-merge the patch, then (c) re-validate (PII-free 422 issues, as /process-order).
    const { merged: mergedRaw, changed } = applyEditPatch(current, patch);
    const parsed = safeParseOrder(mergedRaw);
    if (!parsed.ok) return reply.code(422).send(parsed.error.toEnvelope());
    const merged = parsed.order;

    // (d) re-point the canonical hash (ensureOrder would throw "differs") + persist the new payload.
    const ts = now().toISOString();
    ctx.store.updateOrderHash(n, orderHash(merged));
    repo.updatePayload(merged, ts);

    // (e) audit — field NAMES only, never values/PII.
    repo.audit('order.edit', JSON.stringify({ order: n, fields: changed }), ts);

    // (f) fix-and-reprocess (default true): re-runs only not-yet-DONE steps via idempotency.
    if (body.reprocess !== false) await processOrder(merged, deps);

    // (g) updated dossier projection.
    return toDetailProjection(ctx.store.getOrder(n)!, merged);
  });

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

  // ── PUBLIC customer tracking (Phase D) — GET /track/:n. NO X-Rigo-Secret (the onRequest hook
  // skips /track/), so it is the ONE route a customer can hit by reference. It returns the no-PII
  // toTrackProjection ONLY. A tiny per-IP fixed-window rate limiter guards it (→ 429 over the cap);
  // an unknown order is a flat 404 that reveals nothing about which orders exist. ──
  app.get('/track/:n', async (req, reply) => {
    if (trackRateLimited(req.ip || 'unknown', Date.now())) {
      return reply.code(429).send({ ok: false, error: { code: 'RIGO_RATE_LIMITED', message: 'πάρα πολλά αιτήματα — δοκιμάστε ξανά σε λίγο', retryable: true } });
    }
    const rec = ctx.store.getOrder((req.params as { n: string }).n);
    if (!rec) return reply.code(404).send({ ok: false, error: { code: 'RIGO_NOT_FOUND', message: 'order not found', retryable: false } });
    return toTrackProjection(rec);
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

  // ── Phase C (5) analytics — env-scoped aggregates over an optional created_at window. The store
  // does the GROUP BY; issued totals iterate DONE orders' payloads (skip purged) summing decimal-
  // exact money; avgHoursToDone = mean(updated_at − created_at) over DONE, hours, 1 decimal. ──
  app.get('/stats', async (req) => {
    const q = req.query as { from?: string; to?: string };
    const range = { ...(q.from ? { from: q.from } : {}), ...(q.to ? { to: q.to } : {}) };

    const byStatus = ctx.store.statusCounts(range);
    const total = Object.values(byStatus).reduce((a, b) => a + b, 0);
    const done = byStatus.DONE ?? 0;
    const successRate = total > 0 ? done / total : 0;
    const volumeByDay = ctx.store.volumeByDay(range);
    const topFailures = ctx.store.failureCodes(range).slice(0, 6);
    const doneTimings = ctx.store.doneTimings(range);

    // issued totals: Σ computeOrderTotals over DONE orders that still have a payload (skip purged).
    let gross = Money.zero();
    let vat = Money.zero();
    let issuedCount = 0;
    for (const t of doneTimings) {
      let order: Order | null = null;
      try {
        order = repo.getPayload(t.orderNumber);
      } catch {
        order = null;
      }
      if (!order) continue;
      const tot = computeOrderTotals(order);
      gross = gross.add(tot.gross);
      vat = vat.add(tot.vat);
      issuedCount++;
    }

    // avgHoursToDone — mean elapsed (updated_at − created_at) over DONE, in hours, 1 decimal.
    let avgHoursToDone: number | null = null;
    if (doneTimings.length > 0) {
      const sumHours = doneTimings.reduce((acc, t) => acc + (Date.parse(t.updatedAt) - Date.parse(t.createdAt)) / 3_600_000, 0);
      avgHoursToDone = Math.round((sumHours / doneTimings.length) * 10) / 10;
    }

    return {
      total,
      byStatus,
      successRate,
      volumeByDay,
      issued: { count: issuedCount, gross: gross.toFixed2(), vat: vat.toFixed2() },
      topFailures,
      avgHoursToDone,
    };
  });

  // ── Phase C (6) audit viewer — newest-first page of the append-only log (PII-free by construction). ──
  app.get('/audit', async (req) => {
    const q = req.query as { limit?: string; offset?: string };
    const limit = q.limit ? Number(q.limit) : 50;
    const offset = q.offset ? Number(q.offset) : 0;
    return { entries: repo.listAudit(limit, offset), total: repo.countAudit() };
  });

  // ── Phase C (7) credit note / return — OPERATOR-CONFIRMED, NEVER automatic. Preconditions:
  //   • the oxygen step must be DONE (a receipt with a ΜΑΡΚ was issued) else 409 RIGO_NO_RECEIPT
  //   • idempotent: a second call when one already exists → 409 RIGO_CREDIT_EXISTS
  // Issues via the ReceiptPort (mock-first) referencing the original invoice, records it, audits
  // (order number only). The real credit-note POST follows the SAME never-retry-on-uncertain rule
  // as invoice issuance — a timeout/5xx throws CREATE_UNCERTAIN and is NOT recorded/auto-retried. ──
  app.post('/orders/:n/credit-note', async (req, reply) => {
    const n = (req.params as { n: string }).n;
    const rec = ctx.store.getOrder(n);
    if (!rec) return reply.code(404).send({ ok: false, error: { code: 'RIGO_NOT_FOUND', message: 'order not found', retryable: false } });
    if (rec.subSteps.oxygen !== 'DONE') {
      return reply.code(409).send({ ok: false, error: { code: 'RIGO_NO_RECEIPT', message: 'δεν έχει εκδοθεί απόδειξη — δεν γίνεται πιστωτικό', retryable: false } });
    }
    if (rec.creditNote) {
      return reply.code(409).send({ ok: false, error: { code: 'RIGO_CREDIT_EXISTS', message: 'υπάρχει ήδη πιστωτικό για την παραγγελία', retryable: false } });
    }
    if (typeof deps.receipt.issueCreditNote !== 'function') {
      return reply.code(409).send({ ok: false, error: { code: 'RIGO_NO_RECEIPT', message: 'ο πάροχος αποδείξεων δεν υποστηρίζει πιστωτικά', retryable: false } });
    }
    // The original line items are needed to build the credit note — a purged payload blocks it.
    let order: Order | null = null;
    try {
      order = repo.getPayload(n);
    } catch {
      order = null;
    }
    if (!order) {
      return reply.code(409).send({ ok: false, error: { code: 'RIGO_PAYLOAD_GONE', message: 'στοιχεία διαγράφηκαν, δεν γίνεται πιστωτικό', retryable: false } });
    }
    const ox = (rec.results.oxygen ?? {}) as { invoiceId?: string; mark?: string | null };
    // never-retry-on-uncertain: an UNCERTAIN throw propagates (504) and is NOT recorded ⇒ no auto-retry.
    const result = await deps.receipt.issueCreditNote(order, { ...(ox.invoiceId ? { invoiceId: ox.invoiceId } : {}), mark: ox.mark ?? null });
    const ts = now().toISOString();
    ctx.store.setCreditNote(n, result, ts);
    repo.audit('order.credit-note', JSON.stringify({ order: n }), ts);
    return toDetailProjection(ctx.store.getOrder(n)!, order);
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

  // ── BOX NOW delivery-tracking webhook (Phase B). Under /webhook/* so the X-Rigo-Secret hook skips
  // it. HMAC-verified like /webhook/shopify; if BOXNOW_WEBHOOK_SECRET is unset we accept in sandbox
  // (so a demo works without a real secret) but refuse in production. Never throws on an unknown
  // order — returns { ok:true, mapped:false }. ──
  app.post('/webhook/boxnow', async (req, reply) => {
    const secret = ctx.boxnowWebhookSecret;
    const raw = (req as RawBodyRequest).rawBody ?? '';
    const hmac = req.headers['x-boxnow-hmac-sha256'] as string | undefined;
    if (secret) {
      if (!verifyShopifyHmac(raw, hmac, secret)) {
        return reply.code(401).send({ ok: false, error: { code: 'RIGO_WEBHOOK_HMAC', message: 'invalid HMAC', retryable: false } });
      }
    } else if (ctx.core.env === 'production') {
      return reply.code(503).send({ ok: false, error: { code: 'RIGO_WEBHOOK_DISABLED', message: 'webhook secret not configured', retryable: false } });
    }
    // BOX NOW's tolerant shape: { orderNumber?, voucher?, status }.
    const body = (req.body ?? {}) as { orderNumber?: unknown; voucher?: unknown; status?: unknown };
    const orderNumber = body.orderNumber != null ? String(body.orderNumber) : '';
    const voucher = body.voucher != null ? String(body.voucher) : '';
    const status = body.status != null ? String(body.status) : '';

    // Resolve by orderNumber first, else by the stored BOX NOW voucher.
    let rec = orderNumber ? ctx.store.getOrder(orderNumber) : undefined;
    if (!rec && voucher) rec = ctx.store.findByVoucher(voucher);
    if (!rec) return reply.code(200).send({ ok: true, mapped: false });

    const state = mapBoxNowStatus(status);
    if (!state) return reply.code(200).send({ ok: true, mapped: false }); // empty/blank status

    ctx.store.setDeliveryState(rec.orderNumber, state, now().toISOString());
    ctx.logger.info({ orderNumber: rec.orderNumber, deliveryState: state }, 'boxnow delivery state updated');
    return reply.code(200).send({ ok: true, mapped: true, state });
  });

  // ── DEV ONLY (sandbox, secret-gated): simulate a BOX NOW delivery transition without a real
  // webhook, so the dashboard delivery UI can be demoed end-to-end. Refused in production. ──
  app.post('/orders/:n/dev-delivery', async (req, reply) => {
    if (ctx.core.env === 'production') {
      return reply.code(403).send({ ok: false, error: { code: 'RIGO_FORBIDDEN', message: 'dev-delivery is disabled in production', retryable: false } });
    }
    const n = (req.params as { n: string }).n;
    const state = (req.body as { state?: unknown } | null)?.state;
    if (!isDeliveryState(state)) {
      return reply.code(422).send({ ok: false, error: { code: 'RIGO_VALIDATION', message: `state must be one of: ${DELIVERY_STATES.join(', ')}`, retryable: false } });
    }
    const rec = ctx.store.getOrder(n);
    if (!rec) return reply.code(404).send({ ok: false, error: { code: 'RIGO_NOT_FOUND', message: 'order not found', retryable: false } });
    ctx.store.setDeliveryState(n, state, now().toISOString());
    let order: Order | null = null;
    try {
      order = repo.getPayload(n);
    } catch {
      order = null;
    }
    return toDetailProjection(ctx.store.getOrder(n)!, order);
  });

  app.addHook('onClose', async () => repo.close());
  return app;
}
