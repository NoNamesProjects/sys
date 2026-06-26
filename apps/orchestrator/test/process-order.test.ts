import { describe, it, expect, vi, afterEach } from 'vitest';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { IdempotencyStore, idempotencyDbPath, parseOrder, OxygenError, type Order } from '@rigo/core';
import { CREATE_UNCERTAIN } from '@rigo/oxygen';
import { processOrder, reconcileStranded, type ProcessDeps } from '../src/process-order.js';
import { MemoryPdfStore } from '../src/ports.js';

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) {
    try {
      rmSync(dirs.pop()!, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
});

const pdf = (s: string) => new TextEncoder().encode(s);

function order(o: Record<string, unknown> = {}): Order {
  return parseOrder({
    orderNumber: '1042',
    customer: { name: 'Γ. Παπαδόπουλος', email: 'g@example.gr', phone: '6900000000' },
    lines: [{ description: 'Προϊόν Α', quantity: 2, unitNetValue: '10.00', vatCategory: 'STANDARD_24' }],
    ...o,
  });
}

function makeDeps(overrides: Partial<Record<'label' | 'receipt' | 'email', unknown>> = {}) {
  const dir = join(tmpdir(), `rigo-orch-${randomUUID()}`);
  dirs.push(dir);
  const store = new IdempotencyStore({ dbPath: idempotencyDbPath(dir, 'sandbox'), env: 'sandbox' });
  const createLabel = vi.fn(async () => ({ voucher: '9219709201', deliveryRequestId: '42224', trackingUrl: 'https://boxnow.gr/track/9219709201', pdf: pdf('%PDF-label') }));
  const issue = vi.fn(async () => ({ invoiceId: 'inv-1042', mark: '400001234567890', qrUrl: 'https://qr', iviewUrl: 'https://iview.gr/x', transmitted: true, pdf: pdf('%PDF-receipt') }));
  const send = vi.fn(async () => ({ messageId: 'msg-1' }));
  const label = { buildRequest: vi.fn(() => ({ kind: 'label' })), createLabel, ...(overrides.label as object) };
  const receipt = { buildPayload: vi.fn(() => ({ kind: 'receipt' })), issue, ...(overrides.receipt as object) };
  const email = { send, ...(overrides.email as object) };
  const deps: ProcessDeps = { store, label, receipt, email, pdfStore: new MemoryPdfStore() };
  return { deps, store, createLabel, issue, send, label, receipt, email };
}

describe('processOrder', () => {
  it('happy path → DONE, each port called once, email carries both PDFs', async () => {
    const { deps, createLabel, issue, send } = makeDeps();
    const res = await processOrder(order(), deps);
    expect(res.status).toBe('DONE');
    expect(createLabel).toHaveBeenCalledTimes(1);
    expect(issue).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(1);
    const attachments = send.mock.calls[0]![1];
    expect(new TextDecoder().decode(attachments.labelPdf)).toBe('%PDF-label');
    expect(new TextDecoder().decode(attachments.receiptPdf)).toBe('%PDF-receipt');
    expect(attachments.mark).toBe('400001234567890');
  });

  it('IDEMPOTENT: processing twice issues exactly once (0 creates on re-run)', async () => {
    const { deps, createLabel, issue, send } = makeDeps();
    await processOrder(order(), deps);
    const second = await processOrder(order(), deps);
    expect(second.status).toBe('DONE');
    expect(createLabel).toHaveBeenCalledTimes(1);
    expect(issue).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('receipt failure → NEEDS_REVIEW and NEVER emails', async () => {
    const issue = vi.fn(async () => {
      throw new OxygenError('validation', { code: 'OXYGEN_VALIDATION', httpStatus: 422, retryable: false, category: 'validation' });
    });
    const { deps, send, createLabel } = makeDeps({ receipt: { issue } });
    const res = await processOrder(order(), deps);
    expect(res.status).toBe('NEEDS_REVIEW');
    expect(createLabel).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
  });

  it('receipt UNCERTAIN → NEEDS_REVIEW, and a re-run NEVER re-issues (ADR-007)', async () => {
    const issue = vi.fn(async () => {
      throw new OxygenError('uncertain', { code: CREATE_UNCERTAIN, httpStatus: 504, retryable: false, category: 'upstream' });
    });
    const { deps, store } = makeDeps({ receipt: { issue } });
    const first = await processOrder(order(), deps);
    expect(first.status).toBe('NEEDS_REVIEW');
    const second = await processOrder(order(), deps);
    expect(second.status).toBe('NEEDS_REVIEW');
    expect(issue).toHaveBeenCalledTimes(1); // never re-issued
    expect(store.getOrder('1042')!.subSteps.oxygen).toBe('UNCERTAIN');
  });

  it('email failure → ERROR_EMAIL; resend retries ONLY email (label/receipt spies untouched)', async () => {
    let fail = true;
    const send = vi.fn(async () => {
      if (fail) {
        fail = false;
        throw new Error('smtp down');
      }
      return { messageId: 'msg-2' };
    });
    const { deps, createLabel, issue } = makeDeps({ email: { send } });
    const first = await processOrder(order(), deps);
    expect(first.status).toBe('ERROR_EMAIL');
    const resume = await processOrder(order(), deps);
    expect(resume.status).toBe('DONE');
    expect(createLabel).toHaveBeenCalledTimes(1); // not re-created
    expect(issue).toHaveBeenCalledTimes(1); // not re-issued
    expect(send).toHaveBeenCalledTimes(2); // only email retried
  });

  it('label failure → FAILED, receipt + email never called', async () => {
    const createLabel = vi.fn(async () => {
      throw new Error('boxnow down');
    });
    const { deps, issue, send } = makeDeps({ label: { createLabel } });
    const res = await processOrder(order(), deps);
    expect(res.status).toBe('FAILED');
    expect(issue).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('partial-myDATA (transmitted=false) → NEEDS_REVIEW, no email', async () => {
    const issue = vi.fn(async () => ({ invoiceId: 'inv-x', mark: null, qrUrl: null, transmitted: false, pdf: pdf('%PDF') }));
    const { deps, send } = makeDeps({ receipt: { issue } });
    const res = await processOrder(order(), deps);
    expect(res.status).toBe('NEEDS_REVIEW');
    expect(send).not.toHaveBeenCalled();
  });

  it('dry-run → 0 vendor calls, status DRY_RUN_OK, preview returned', async () => {
    const { deps, createLabel, issue, send } = makeDeps();
    const res = await processOrder(order(), deps, { dryRun: true });
    expect(res.status).toBe('DRY_RUN_OK');
    expect(res.preview).toBeDefined();
    expect(createLabel).not.toHaveBeenCalled();
    expect(issue).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('same orderNumber + different content → IdempotencyConflictError (409)', async () => {
    const { deps } = makeDeps();
    await processOrder(order(), deps);
    await expect(
      processOrder(order({ lines: [{ description: 'changed', quantity: 9, unitNetValue: '99.00', vatCategory: 'STANDARD_24' }] }), deps),
    ).rejects.toMatchObject({ code: 'RIGO_IDEMPOTENCY_CONFLICT' });
  });

  it('reconcileStranded marks a stranded oxygen IN_FLIGHT as UNCERTAIN', async () => {
    let t = new Date('2026-06-26T10:00:00Z');
    const dir = join(tmpdir(), `rigo-orch-${randomUUID()}`);
    dirs.push(dir);
    const store = new IdempotencyStore({ dbPath: idempotencyDbPath(dir, 'sandbox'), env: 'sandbox', now: () => t });
    store.ensureOrder('1', 'h');
    store.begin('1', 'boxnow');
    store.complete('1', 'boxnow', { voucher: 'v' });
    store.begin('1', 'oxygen'); // crash leaves it IN_FLIGHT
    t = new Date('2026-06-26T10:10:00Z');
    const n = reconcileStranded(store, 5 * 60 * 1000, t);
    expect(n).toBe(1);
    expect(store.getOrder('1')!.subSteps.oxygen).toBe('UNCERTAIN');
  });
});
