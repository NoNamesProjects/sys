import { createRequire } from 'node:module';
import type { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseOrder, type Order, type RigoEnv } from '@rigo/core';

const { DatabaseSync: DatabaseSyncImpl } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');

/**
 * Stores the full Order payload (needed to retry/resend) and batch membership, in a SEPARATE
 * env-namespaced DB. The payload carries customer PII (lawful basis: order fulfilment) — it is
 * git-ignored and retention-purged (ADR-010).
 */
export class OrderRepo {
  private readonly db: DatabaseSync;
  constructor(dataDir: string, env: RigoEnv) {
    const path = join(dataDir, `rigo-${env}-repo.sqlite`);
    mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSyncImpl(path);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS order_payloads (
        order_number TEXT PRIMARY KEY,
        batch_id     TEXT,
        payload_json TEXT NOT NULL,
        created_at   TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS batches (
        id          TEXT PRIMARY KEY,
        total       INTEGER NOT NULL,
        created_at  TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS settings (
        key        TEXT PRIMARY KEY,
        value      TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS audit_log (
        id     INTEGER PRIMARY KEY AUTOINCREMENT,
        at     TEXT NOT NULL,
        action TEXT NOT NULL,
        detail TEXT
      );
    `);
  }

  /** Non-secret operational overrides (env-namespaced). Empty ⇒ effective = env defaults. */
  getSettings(): Record<string, string> {
    const rows = this.db.prepare('SELECT key, value FROM settings').all() as Array<{ key: string; value: string }>;
    const out: Record<string, string> = {};
    for (const r of rows) out[r.key] = r.value;
    return out;
  }

  setSettings(patch: Record<string, string>, now: string): void {
    const stmt = this.db.prepare('INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at');
    for (const [k, v] of Object.entries(patch)) stmt.run(k, v, now);
  }

  /** Append-only audit of state-changing operator actions (ADR-010). */
  audit(action: string, detail: string, now: string): void {
    this.db.prepare('INSERT INTO audit_log (at, action, detail) VALUES (?, ?, ?)').run(now, action, detail);
  }

  savePayload(order: Order, batchId: string | null, now: string): void {
    this.db
      .prepare(
        `INSERT INTO order_payloads (order_number, batch_id, payload_json, created_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(order_number) DO UPDATE SET batch_id = excluded.batch_id`,
      )
      .run(order.orderNumber, batchId, JSON.stringify(order), now);
  }

  getPayload(orderNumber: string): Order | null {
    const row = this.db.prepare('SELECT payload_json FROM order_payloads WHERE order_number = ?').get(orderNumber) as
      | { payload_json: string }
      | undefined;
    if (!row) return null;
    return parseOrder(JSON.parse(row.payload_json));
  }

  createBatch(id: string, total: number, now: string): void {
    // Idempotent: re-running a batch with the same id updates the total, never collides.
    this.db
      .prepare('INSERT INTO batches (id, total, created_at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET total = excluded.total')
      .run(id, total, now);
  }

  getBatchOrderNumbers(batchId: string): string[] {
    const rows = this.db.prepare('SELECT order_number FROM order_payloads WHERE batch_id = ? ORDER BY order_number').all(batchId) as Array<{
      order_number: string;
    }>;
    return rows.map((r) => r.order_number);
  }

  getBatch(id: string): { id: string; total: number; createdAt: string } | null {
    const row = this.db.prepare('SELECT id, total, created_at FROM batches WHERE id = ?').get(id) as
      | { id: string; total: number; created_at: string }
      | undefined;
    return row ? { id: row.id, total: row.total, createdAt: row.created_at } : null;
  }

  /** ADR-010 retention: delete order payloads (PII) older than `days`. Returns the count purged. */
  purgeOlderThan(days: number, now: Date = new Date()): number {
    const cutoff = new Date(now.getTime() - days * 86_400_000).toISOString();
    const res = this.db.prepare('DELETE FROM order_payloads WHERE created_at < ?').run(cutoff);
    return Number(res.changes);
  }

  close(): void {
    this.db.close();
  }
}
