import { describe, it, expect, afterEach } from 'vitest';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { IdempotencyStore, idempotencyDbPath } from '../src/idempotency.js';

const tmpDbs: string[] = [];
function freshStore(env: 'sandbox' | 'production' = 'sandbox', now?: () => Date) {
  const dir = join(tmpdir(), `rigo-test-${randomUUID()}`);
  const dbPath = idempotencyDbPath(dir, env);
  tmpDbs.push(dir);
  return { store: new IdempotencyStore(now ? { dbPath, env, now } : { dbPath, env }), dir, dbPath };
}

afterEach(() => {
  while (tmpDbs.length) {
    try {
      rmSync(tmpDbs.pop()!, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
});

describe('IdempotencyStore (ADR-002)', () => {
  it('begin returns CLAIMED once, then IN_FLIGHT, then ALREADY_DONE — proving 0 duplicate work', () => {
    const { store } = freshStore();
    store.ensureOrder('1042', 'hashA');
    expect(store.begin('1042', 'boxnow')).toBe('CLAIMED');
    expect(store.begin('1042', 'boxnow')).toBe('IN_FLIGHT'); // a concurrent claim loses safely
    store.complete('1042', 'boxnow', { voucher: '9219709201' });
    expect(store.begin('1042', 'boxnow')).toBe('ALREADY_DONE'); // re-run never re-creates
  });

  it('a FAILED step is reclaimable; an UNCERTAIN step is not (ADR-007)', () => {
    const { store } = freshStore();
    store.ensureOrder('1', 'h');
    store.begin('1', 'oxygen');
    store.fail('1', 'oxygen', { code: 'OXYGEN_TRANSIENT' });
    expect(store.begin('1', 'oxygen')).toBe('CLAIMED'); // retry allowed
    store.fail('1', 'oxygen', { code: 'RECEIPT_UNCERTAIN' }, { uncertain: true });
    expect(store.begin('1', 'oxygen')).toBe('UNCERTAIN'); // never auto-reclaimed
  });

  it('derives overall status from sub-steps', () => {
    const { store } = freshStore();
    store.ensureOrder('1', 'h');
    store.begin('1', 'boxnow');
    let rec = store.complete('1', 'boxnow', { voucher: 'v' });
    expect(rec.status).toBe('IN_PROGRESS');
    store.begin('1', 'oxygen');
    rec = store.fail('1', 'oxygen', { code: 'X' });
    expect(rec.status).toBe('NEEDS_REVIEW'); // never email a half-issued order
  });

  it('raises a conflict when the same orderNumber arrives with different content', () => {
    const { store } = freshStore();
    store.ensureOrder('1042', 'hashA');
    expect(() => store.ensureOrder('1042', 'hashA')).not.toThrow(); // same content collapses
    expect(() => store.ensureOrder('1042', 'hashB')).toThrow(/differs/);
  });

  it('ENV NAMESPACING: a sandbox DONE row is invisible to a production reader (the landmine)', () => {
    const dir = join(tmpdir(), `rigo-test-${randomUUID()}`);
    tmpDbs.push(dir);
    const sandbox = new IdempotencyStore({ dbPath: idempotencyDbPath(dir, 'sandbox'), env: 'sandbox' });
    sandbox.ensureOrder('1042', 'h');
    sandbox.begin('1042', 'boxnow');
    sandbox.complete('1042', 'boxnow', { voucher: 'v' });
    sandbox.close();

    // Production uses a DIFFERENT db file — it must NOT see the sandbox order, so it would issue for real.
    const prod = new IdempotencyStore({ dbPath: idempotencyDbPath(dir, 'production'), env: 'production' });
    expect(prod.getOrder('1042')).toBeUndefined();
    prod.close();
  });

  it('findStranded surfaces rows left IN_FLIGHT past the cutoff', () => {
    let t = new Date('2026-06-26T10:00:00Z');
    const { store } = freshStore('sandbox', () => t);
    store.ensureOrder('1', 'h');
    store.begin('1', 'oxygen'); // left IN_FLIGHT (crash)
    t = new Date('2026-06-26T10:10:00Z');
    const stranded = store.findStranded(5 * 60 * 1000, t);
    expect(stranded.map((s) => s.orderNumber)).toContain('1');
  });

  it('searches by orderNumber substring and counts matches (History)', () => {
    const { store } = freshStore();
    store.ensureOrder('1042', 'h');
    store.ensureOrder('1043', 'h');
    store.ensureOrder('2099', 'h');
    expect(store.listOrders({ q: '104' }).map((o) => o.orderNumber).sort()).toEqual(['1042', '1043']);
    expect(store.countOrders({ q: '104' })).toBe(2);
    expect(store.countOrders({})).toBe(3);
  });

  it('unified search matches order# / voucher / MARK; status accepts a comma set', () => {
    const { store } = freshStore();
    store.ensureOrder('5001', 'h');
    store.begin('5001', 'boxnow');
    store.complete('5001', 'boxnow', { voucher: '9219745048' });
    store.begin('5001', 'oxygen');
    store.complete('5001', 'oxygen', { mark: '400009219745048' });
    store.ensureOrder('5002', 'h2');
    store.ensureOrder('5003', 'h3');
    store.begin('5003', 'boxnow');
    store.fail('5003', 'boxnow', { code: 'X' }); // FAILED
    expect(store.listOrders({ q: '92197' }).map((o) => o.orderNumber)).toEqual(['5001']); // voucher
    expect(store.listOrders({ q: '400009' }).map((o) => o.orderNumber)).toEqual(['5001']); // MARK
    expect(store.listOrders({ q: '5002' }).map((o) => o.orderNumber)).toEqual(['5002']); // order#
    expect(store.countOrders({ status: 'FAILED,NEEDS_REVIEW' })).toBe(1); // comma set
  });

  it('filters by created_at date range (order date), end-of-day inclusive', () => {
    let t = new Date('2026-06-20T10:00:00Z');
    const { store } = freshStore('sandbox', () => t);
    store.ensureOrder('a', 'h'); // created 2026-06-20
    t = new Date('2026-06-25T14:00:00Z');
    store.ensureOrder('b', 'h'); // created 2026-06-25
    expect(store.listOrders({ from: '2026-06-24', to: '2026-06-26' }).map((o) => o.orderNumber)).toEqual(['b']);
    expect(store.countOrders({ to: '2026-06-21' })).toBe(1); // only 'a' (06-25 excluded)
    expect(store.countOrders({ from: '2026-06-20' })).toBe(2);
  });

  it('purgeOlderThan deletes terminal rows past the window but keeps IN_FLIGHT (ADR-010)', () => {
    let t = new Date('2026-06-01T10:00:00Z');
    const { store } = freshStore('sandbox', () => t);
    store.ensureOrder('old-done', 'h1');
    store.begin('old-done', 'boxnow');
    store.complete('old-done', 'boxnow', { voucher: 'v' });
    store.ensureOrder('old-inflight', 'h2');
    store.begin('old-inflight', 'oxygen'); // left IN_FLIGHT
    t = new Date('2026-07-15T10:00:00Z'); // 44 days later
    const purged = store.purgeOlderThan(30, t);
    expect(purged).toBe(1); // only the terminal row
    expect(store.getOrder('old-done')).toBeUndefined();
    expect(store.getOrder('old-inflight')).toBeDefined(); // never purge in-flight
  });

  it('lists orders for the dashboard projection, filtered by status', () => {
    const { store } = freshStore();
    store.ensureOrder('1', 'h1');
    store.ensureOrder('2', 'h2');
    store.begin('2', 'boxnow');
    store.complete('2', 'boxnow', { voucher: 'v' });
    store.begin('2', 'oxygen');
    store.complete('2', 'oxygen', { mark: 'm' });
    store.begin('2', 'email');
    store.complete('2', 'email', { messageId: 'x' });
    expect(store.listOrders({ status: 'DONE' }).map((o) => o.orderNumber)).toEqual(['2']);
    expect(store.listOrders().length).toBe(2);
  });
});
