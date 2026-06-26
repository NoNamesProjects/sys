import { mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync, statSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { RigoEnv } from '@rigo/core';
import type { PdfStore, PdfKind } from './ports.js';

/**
 * ADR-010 — PDFs (customer PII + legal MARK) live in a permissioned, git-ignored, env-namespaced
 * directory with a retention purge.
 */
export class FilePdfStore implements PdfStore {
  private readonly dir: string;
  constructor(dataDir: string, env: RigoEnv) {
    this.dir = join(dataDir, 'pdf-store', env);
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
  }
  private path(orderNumber: string, kind: PdfKind): string {
    return join(this.dir, `${orderNumber}-${kind}.pdf`);
  }
  async save(orderNumber: string, kind: PdfKind, bytes: Uint8Array): Promise<void> {
    writeFileSync(this.path(orderNumber, kind), bytes, { mode: 0o600 });
  }
  async load(orderNumber: string, kind: PdfKind): Promise<Uint8Array | null> {
    const p = this.path(orderNumber, kind);
    return existsSync(p) ? new Uint8Array(readFileSync(p)) : null;
  }
  /** Delete PDFs older than retentionDays. Returns the count purged. */
  purge(retentionDays: number, ref: Date = new Date()): number {
    const cutoff = ref.getTime() - retentionDays * 86_400_000;
    let purged = 0;
    if (!existsSync(this.dir)) return 0;
    for (const f of readdirSync(this.dir)) {
      const p = join(this.dir, f);
      if (statSync(p).mtimeMs < cutoff) {
        rmSync(p, { force: true });
        purged++;
      }
    }
    return purged;
  }
}
