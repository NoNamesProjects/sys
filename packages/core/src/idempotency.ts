import { createRequire } from 'node:module';
import type { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

// node:sqlite is a recent Node builtin that bundlers/test-runner resolvers (Vite 5) don't yet
// auto-externalize. Loading it via createRequire keeps it out of static module resolution while
// preserving full types via the type-only import above.
const { DatabaseSync: DatabaseSyncImpl } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
import { IdempotencyConflictError } from './errors.js';
import { scrubForPersistence } from './redact.js';
import {
  deriveOverallStatus,
  SUB_STEPS,
  type OrderStatus,
  type SubStep,
  type SubStepState,
  type SubStepStates,
} from './status.js';
import type { RigoEnv } from './config.js';

/**
 * ADR-002 — the one idempotency store. Env-namespaced (file name + per-row `env` guard), one
 * wide table, atomic `begin` returning CLAIMED|ALREADY_DONE|IN_FLIGHT|UNCERTAIN, status derived.
 */

export type BeginResult = 'CLAIMED' | 'ALREADY_DONE' | 'IN_FLIGHT' | 'UNCERTAIN';

export interface ListFilter {
  status?: OrderStatus;
  q?: string; // orderNumber substring
  from?: string; // updatedAt ISO lower bound
  to?: string; // updatedAt ISO upper bound
  limit?: number;
  offset?: number;
}

export interface OrderRecord {
  orderNumber: string;
  env: RigoEnv;
  orderHash: string;
  subSteps: SubStepStates;
  results: Record<SubStep, Record<string, unknown> | null>;
  status: OrderStatus;
  error: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
}

interface RawRow {
  order_number: string;
  env: string;
  order_hash: string;
  boxnow_state: string;
  oxygen_state: string;
  email_state: string;
  boxnow_result: string | null;
  oxygen_result: string | null;
  email_result: string | null;
  status: string;
  error_json: string | null;
  created_at: string;
  updated_at: string;
}

/** Build the env-namespaced DB path inside dataDir. */
export function idempotencyDbPath(dataDir: string, env: RigoEnv): string {
  return join(dataDir, `rigo-${env}.sqlite`);
}

const RECLAIMABLE: SubStepState[] = ['PENDING', 'FAILED'];

export class IdempotencyStore {
  private readonly db: DatabaseSync;
  readonly env: RigoEnv;
  /** Monotonic clock injection for tests; defaults to wall clock. */
  private readonly now: () => string;

  constructor(opts: { dbPath: string; env: RigoEnv; now?: () => Date }) {
    this.env = opts.env;
    const clock = opts.now ?? (() => new Date());
    this.now = () => clock().toISOString();
    mkdirSync(dirname(opts.dbPath), { recursive: true });
    this.db = new DatabaseSyncImpl(opts.dbPath);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS order_idempotency (
        env           TEXT NOT NULL,
        order_number  TEXT NOT NULL,
        order_hash    TEXT NOT NULL,
        boxnow_state  TEXT NOT NULL DEFAULT 'PENDING',
        oxygen_state  TEXT NOT NULL DEFAULT 'PENDING',
        email_state   TEXT NOT NULL DEFAULT 'PENDING',
        boxnow_result TEXT,
        oxygen_result TEXT,
        email_result  TEXT,
        status        TEXT NOT NULL DEFAULT 'PENDING',
        error_json    TEXT,
        created_at    TEXT NOT NULL,
        updated_at    TEXT NOT NULL,
        PRIMARY KEY (env, order_number)
      );
    `);
  }

  private rowToRecord(r: RawRow): OrderRecord {
    const subSteps: SubStepStates = {
      boxnow: r.boxnow_state as SubStepState,
      oxygen: r.oxygen_state as SubStepState,
      email: r.email_state as SubStepState,
    };
    return {
      orderNumber: r.order_number,
      env: r.env as RigoEnv,
      orderHash: r.order_hash,
      subSteps,
      results: {
        boxnow: r.boxnow_result ? JSON.parse(r.boxnow_result) : null,
        oxygen: r.oxygen_result ? JSON.parse(r.oxygen_result) : null,
        email: r.email_result ? JSON.parse(r.email_result) : null,
      },
      status: r.status as OrderStatus,
      error: r.error_json ? JSON.parse(r.error_json) : null,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }

  private readRow(orderNumber: string): RawRow | undefined {
    return this.db
      .prepare('SELECT * FROM order_idempotency WHERE env = ? AND order_number = ?')
      .get(this.env, orderNumber) as unknown as RawRow | undefined;
  }

  /**
   * Insert the order if new; if it already exists with a DIFFERENT canonical hash, throw
   * IdempotencyConflictError. Same hash (CSV vs webhook for one order) collapses to one record.
   */
  ensureOrder(orderNumber: string, orderHash: string): OrderRecord {
    const existing = this.readRow(orderNumber);
    if (existing) {
      if (existing.order_hash !== orderHash) {
        throw new IdempotencyConflictError('order content differs from a prior submission of the same orderNumber', {
          orderNumber,
        });
      }
      return this.rowToRecord(existing);
    }
    const ts = this.now();
    this.db
      .prepare(
        `INSERT INTO order_idempotency (env, order_number, order_hash, status, created_at, updated_at)
         VALUES (?, ?, ?, 'PENDING', ?, ?)`,
      )
      .run(this.env, orderNumber, orderHash, ts, ts);
    return this.rowToRecord(this.readRow(orderNumber)!);
  }

  /** Atomically claim a sub-step for work. ADR-002 / ADR-007 (UNCERTAIN is not auto-reclaimed). */
  begin(orderNumber: string, step: SubStep): BeginResult {
    const col = `${step}_state`;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const row = this.readRow(orderNumber);
      if (!row) {
        this.db.exec('ROLLBACK');
        throw new Error(`begin: order ${orderNumber} not found (call ensureOrder first)`);
      }
      const current = row[`${step}_state` as keyof RawRow] as SubStepState;
      if (current === 'DONE') {
        this.db.exec('COMMIT');
        return 'ALREADY_DONE';
      }
      if (current === 'IN_FLIGHT') {
        this.db.exec('COMMIT');
        return 'IN_FLIGHT';
      }
      if (current === 'UNCERTAIN') {
        this.db.exec('COMMIT');
        return 'UNCERTAIN';
      }
      if (RECLAIMABLE.includes(current)) {
        this.db
          .prepare(`UPDATE order_idempotency SET ${col} = 'IN_FLIGHT', updated_at = ? WHERE env = ? AND order_number = ?`)
          .run(this.now(), this.env, orderNumber);
        this.refreshStatus(orderNumber);
        this.db.exec('COMMIT');
        return 'CLAIMED';
      }
      this.db.exec('COMMIT');
      return 'IN_FLIGHT';
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        /* already closed txn */
      }
      throw err;
    }
  }

  complete(orderNumber: string, step: SubStep, result: Record<string, unknown>): OrderRecord {
    const col = `${step}_state`;
    const rcol = `${step}_result`;
    this.db
      .prepare(`UPDATE order_idempotency SET ${col} = 'DONE', ${rcol} = ?, updated_at = ? WHERE env = ? AND order_number = ?`)
      .run(JSON.stringify(scrubForPersistence(result)), this.now(), this.env, orderNumber);
    return this.refreshStatus(orderNumber);
  }

  /** Mark a sub-step failed. `uncertain:true` (oxygen post-create timeout) blocks auto-reclaim. */
  fail(
    orderNumber: string,
    step: SubStep,
    error: Record<string, unknown>,
    opts: { uncertain?: boolean } = {},
  ): OrderRecord {
    const col = `${step}_state`;
    const state: SubStepState = opts.uncertain ? 'UNCERTAIN' : 'FAILED';
    this.db
      .prepare(`UPDATE order_idempotency SET ${col} = ?, error_json = ?, updated_at = ? WHERE env = ? AND order_number = ?`)
      .run(state, JSON.stringify(scrubForPersistence(error)), this.now(), this.env, orderNumber);
    return this.refreshStatus(orderNumber);
  }

  /** Force the overall status to DRY_RUN_OK without touching sub-steps (dry-run path). */
  markDryRun(orderNumber: string): OrderRecord {
    this.db
      .prepare(`UPDATE order_idempotency SET status = 'DRY_RUN_OK', updated_at = ? WHERE env = ? AND order_number = ?`)
      .run(this.now(), this.env, orderNumber);
    return this.getOrder(orderNumber)!;
  }

  private refreshStatus(orderNumber: string): OrderRecord {
    const record = this.rowToRecord(this.readRow(orderNumber)!);
    const status = deriveOverallStatus(record.subSteps);
    this.db
      .prepare('UPDATE order_idempotency SET status = ? WHERE env = ? AND order_number = ?')
      .run(status, this.env, orderNumber);
    return { ...record, status };
  }

  getOrder(orderNumber: string): OrderRecord | undefined {
    const row = this.readRow(orderNumber);
    return row ? this.rowToRecord(row) : undefined;
  }

  /** Rows left IN_FLIGHT for longer than `olderThanMs` — crash recovery (reconciler). */
  findStranded(olderThanMs: number, ref: Date = new Date()): OrderRecord[] {
    const cutoff = new Date(ref.getTime() - olderThanMs).toISOString();
    const rows = this.db
      .prepare(
        `SELECT * FROM order_idempotency
         WHERE env = ? AND updated_at < ?
           AND (boxnow_state = 'IN_FLIGHT' OR oxygen_state = 'IN_FLIGHT' OR email_state = 'IN_FLIGHT')`,
      )
      .all(this.env, cutoff) as unknown as RawRow[];
    return rows.map((r) => this.rowToRecord(r));
  }

  private buildWhere(f: ListFilter): { clause: string; params: (string | number)[] } {
    const parts = ['env = ?'];
    const params: (string | number)[] = [this.env];
    if (f.status) {
      // Accept a comma-separated set (e.g. the "needs attention" quick filter) → status IN (...).
      const statuses = f.status.split(',').map((s) => s.trim()).filter(Boolean);
      if (statuses.length === 1) {
        parts.push('status = ?');
        params.push(statuses[0]!);
      } else if (statuses.length > 1) {
        parts.push(`status IN (${statuses.map(() => '?').join(',')})`);
        params.push(...statuses);
      }
    }
    if (f.q) {
      // Unified search: order number, OR the BOX NOW voucher / myDATA MARK stored in the result JSON.
      parts.push('(order_number LIKE ? OR boxnow_result LIKE ? OR oxygen_result LIKE ?)');
      const like = `%${f.q}%`;
      params.push(like, like, like);
    }
    // Date range = the order date (created_at). A date-only `to` is extended to end-of-day so the
    // whole day is inclusive.
    if (f.from) {
      parts.push('created_at >= ?');
      params.push(f.from);
    }
    if (f.to) {
      parts.push('created_at <= ?');
      params.push(/^\d{4}-\d{2}-\d{2}$/.test(f.to) ? `${f.to}T23:59:59.999Z` : f.to);
    }
    return { clause: parts.join(' AND '), params };
  }

  /** Query projection for the dashboard (env-scoped). Supports orderNumber search + a date range. */
  listOrders(filter: ListFilter = {}): OrderRecord[] {
    const limit = Math.min(filter.limit ?? 100, 500);
    const offset = filter.offset ?? 0;
    const { clause, params } = this.buildWhere(filter);
    const rows = this.db
      .prepare(`SELECT * FROM order_idempotency WHERE ${clause} ORDER BY updated_at DESC LIMIT ? OFFSET ?`)
      .all(...params, limit, offset) as unknown as RawRow[];
    return rows.map((r) => this.rowToRecord(r));
  }

  /** Total rows matching a filter (for pagination). */
  countOrders(filter: ListFilter = {}): number {
    const { clause, params } = this.buildWhere(filter);
    const row = this.db.prepare(`SELECT COUNT(*) AS c FROM order_idempotency WHERE ${clause}`).get(...params) as unknown as { c: number };
    return Number(row.c);
  }

  /**
   * ADR-010 retention: delete order rows older than `days` (terminal states only — never a row
   * still IN_FLIGHT). Returns the count purged. The MARK lives on the issued document in myDATA /
   * the provider portal; the local operational log is purged per the GDPR-minimization window.
   */
  purgeOlderThan(days: number, ref: Date = new Date()): number {
    const cutoff = new Date(ref.getTime() - days * 86_400_000).toISOString();
    const res = this.db
      .prepare(
        `DELETE FROM order_idempotency
         WHERE env = ? AND updated_at < ?
           AND boxnow_state != 'IN_FLIGHT' AND oxygen_state != 'IN_FLIGHT' AND email_state != 'IN_FLIGHT'`,
      )
      .run(this.env, cutoff);
    return Number(res.changes);
  }

  close(): void {
    this.db.close();
  }
}

export { SUB_STEPS };
