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
import type { DeliveryState } from './delivery.js';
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
  /** BOX NOW delivery tracking (Phase B). null until a delivery webhook/dev-simulate sets it. */
  delivery: { state: DeliveryState; updatedAt: string } | null;
  /** Phase C credit note (operator-confirmed return). null until one is issued. PII-free. */
  creditNote: { mark: string; creditNoteId?: string; issuedAt: string } | null;
  createdAt: string;
  updatedAt: string;
}

/** Date window for the analytics aggregates — filters on created_at (env always implicit). */
export interface StatsRange {
  from?: string;
  to?: string;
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
  delivery_state: string | null;
  delivery_updated_at: string | null;
  credit_note_result: string | null;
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
        delivery_state       TEXT,
        delivery_updated_at  TEXT,
        created_at    TEXT NOT NULL,
        updated_at    TEXT NOT NULL,
        PRIMARY KEY (env, order_number)
      );
    `);
    // Phase B migration: pre-existing DBs were created before the delivery columns existed and
    // CREATE TABLE IF NOT EXISTS won't add them — guarded ALTER (no-op when the column is present).
    this.ensureColumn('delivery_state', 'TEXT');
    this.ensureColumn('delivery_updated_at', 'TEXT');
    // Phase C migration: nullable credit-note column (same guarded ALTER pattern).
    this.ensureColumn('credit_note_result', 'TEXT');
  }

  /** Add a column iff it isn't already present (idempotent migration; pragma-guarded). */
  private ensureColumn(column: string, type: string): void {
    const cols = this.db.prepare('PRAGMA table_info(order_idempotency)').all() as unknown as Array<{ name: string }>;
    if (!cols.some((c) => c.name === column)) {
      this.db.exec(`ALTER TABLE order_idempotency ADD COLUMN ${column} ${type}`);
    }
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
      delivery: r.delivery_state
        ? { state: r.delivery_state as DeliveryState, updatedAt: r.delivery_updated_at ?? r.updated_at }
        : null,
      creditNote: r.credit_note_result
        ? (JSON.parse(r.credit_note_result) as { mark: string; creditNoteId?: string; issuedAt: string })
        : null,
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

  /**
   * Re-point an existing order's canonical hash after an intentional operator edit. `ensureOrder`
   * would throw the "differs" conflict on the edited content, so the edit path updates the stored
   * hash directly; sub-step states are untouched (a DONE step is never re-issued).
   */
  updateOrderHash(orderNumber: string, newHash: string): void {
    this.db
      .prepare('UPDATE order_idempotency SET order_hash = ? WHERE env = ? AND order_number = ?')
      .run(newHash, this.env, orderNumber);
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

  /**
   * Phase B — set the BOX NOW delivery-tracking state (orthogonal to the pipeline status, so it does
   * NOT touch sub-steps, overall status, or updated_at — delivery progress must not affect
   * reconcile/purge windows). `now` defaults to the injected clock. Returns the updated record (or
   * undefined when the order is unknown — the caller decides; never throws on a missing order).
   */
  setDeliveryState(orderNumber: string, state: DeliveryState, now?: string): OrderRecord | undefined {
    const ts = now ?? this.now();
    this.db
      .prepare('UPDATE order_idempotency SET delivery_state = ?, delivery_updated_at = ? WHERE env = ? AND order_number = ?')
      .run(state, ts, this.env, orderNumber);
    return this.getOrder(orderNumber);
  }

  /**
   * Phase C — record an operator-confirmed credit note (return). Orthogonal to the pipeline, so it
   * does NOT touch sub-steps/overall status/updated_at. Stores the credit-note MARK + id + the issue
   * time in one nullable column. PII-free by construction. Returns undefined for an unknown order.
   */
  setCreditNote(orderNumber: string, result: { mark: string; creditNoteId?: string }, now?: string): OrderRecord | undefined {
    const issuedAt = now ?? this.now();
    const stored = JSON.stringify({ ...result, issuedAt });
    this.db
      .prepare('UPDATE order_idempotency SET credit_note_result = ? WHERE env = ? AND order_number = ?')
      .run(stored, this.env, orderNumber);
    return this.getOrder(orderNumber);
  }

  // ── Phase C analytics aggregates (env-scoped; honor a created_at from/to window) ────────────────

  /** status → count over the window. */
  statusCounts(range: StatsRange = {}): Record<string, number> {
    const { clause, params } = this.buildWhere(range);
    const rows = this.db
      .prepare(`SELECT status, COUNT(*) AS c FROM order_idempotency WHERE ${clause} GROUP BY status`)
      .all(...params) as unknown as Array<{ status: string; c: number }>;
    const out: Record<string, number> = {};
    for (const r of rows) out[r.status] = Number(r.c);
    return out;
  }

  /** created_at bucketed by calendar day (YYYY-MM-DD), ascending. */
  volumeByDay(range: StatsRange = {}): Array<{ day: string; count: number }> {
    const { clause, params } = this.buildWhere(range);
    const rows = this.db
      .prepare(`SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS c FROM order_idempotency WHERE ${clause} GROUP BY day ORDER BY day ASC`)
      .all(...params) as unknown as Array<{ day: string; c: number }>;
    return rows.map((r) => ({ day: r.day, count: Number(r.c) }));
  }

  /** Failure codes from error_json.code, descending by frequency. Parsed in JS (no JSON1 dependency). */
  failureCodes(range: StatsRange = {}): Array<{ code: string; count: number }> {
    const { clause, params } = this.buildWhere(range);
    const rows = this.db
      .prepare(`SELECT error_json FROM order_idempotency WHERE ${clause} AND error_json IS NOT NULL`)
      .all(...params) as unknown as Array<{ error_json: string }>;
    const counts = new Map<string, number>();
    for (const r of rows) {
      let code = 'UNKNOWN';
      try {
        const c = (JSON.parse(r.error_json) as { code?: unknown }).code;
        if (typeof c === 'string' && c) code = c;
      } catch {
        /* malformed error_json — bucket as UNKNOWN */
      }
      counts.set(code, (counts.get(code) ?? 0) + 1);
    }
    return [...counts.entries()]
      .map(([code, count]) => ({ code, count }))
      .sort((a, b) => b.count - a.count || a.code.localeCompare(b.code));
  }

  /**
   * DONE orders in the window with their timestamps — the caller computes avgHoursToDone from
   * (updated_at − created_at) and iterates orderNumbers to sum issued totals from the payload repo.
   */
  doneTimings(range: StatsRange = {}): Array<{ orderNumber: string; createdAt: string; updatedAt: string }> {
    const { clause, params } = this.buildWhere(range);
    const rows = this.db
      .prepare(`SELECT order_number, created_at, updated_at FROM order_idempotency WHERE ${clause} AND status = 'DONE' ORDER BY created_at ASC`)
      .all(...params) as unknown as Array<{ order_number: string; created_at: string; updated_at: string }>;
    return rows.map((r) => ({ orderNumber: r.order_number, createdAt: r.created_at, updatedAt: r.updated_at }));
  }

  /** Resolve an order by its stored BOX NOW voucher (exact match) — delivery-webhook fallback. */
  findByVoucher(voucher: string): OrderRecord | undefined {
    if (!voucher) return undefined;
    const rows = this.db
      .prepare('SELECT * FROM order_idempotency WHERE env = ? AND boxnow_result LIKE ?')
      .all(this.env, `%${voucher}%`) as unknown as RawRow[];
    for (const r of rows) {
      const rec = this.rowToRecord(r);
      if ((rec.results.boxnow as { voucher?: string } | null)?.voucher === voucher) return rec;
    }
    return undefined;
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
