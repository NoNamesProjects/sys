#!/usr/bin/env node
/**
 * Phase E — offline-safe backup of the Rigo data dir (the env-namespaced SQLite DBs + the PDF store).
 *
 * Uses SQLite's `VACUUM INTO` for a CONSISTENT online snapshot of each DB (safe to run while the
 * orchestrator is live — no torn WAL), copies the PDF store, writes a manifest, and prunes old
 * snapshots. Dependency-free (Node 24+ `node:sqlite`, flagless).
 *
 *   RIGO_DATA_DIR    source data dir (default ./data)
 *   RIGO_BACKUP_DIR  destination (default ./backups)
 *   RIGO_BACKUP_KEEP how many snapshots to retain (default 14)
 *
 * Run by hand:   node scripts/backup.mjs
 * Cron (daily 03:15, keep 30):
 *   15 3 * * *  cd /srv/rigo && RIGO_DATA_DIR=/srv/rigo/data RIGO_BACKUP_DIR=/srv/backups/rigo \
 *               RIGO_BACKUP_KEEP=30 /usr/bin/node scripts/backup.mjs >> /var/log/rigo-backup.log 2>&1
 * For offsite durability, sync RIGO_BACKUP_DIR to object storage afterwards (rclone/aws s3 sync).
 */
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readdirSync, statSync, cpSync, writeFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');

const DATA_DIR = resolve(process.env.RIGO_DATA_DIR ?? './data');
const BACKUP_DIR = resolve(process.env.RIGO_BACKUP_DIR ?? './backups');
const KEEP = Math.max(1, Number(process.env.RIGO_BACKUP_KEEP ?? '14') || 14);

if (!existsSync(DATA_DIR)) {
  console.error(`[backup] data dir not found: ${DATA_DIR}`);
  process.exit(1);
}

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const dest = join(BACKUP_DIR, stamp);
mkdirSync(dest, { recursive: true });

// 1) Consistent snapshot of every *.sqlite via VACUUM INTO (skips -wal/-shm; they're folded in).
const sqliteFiles = readdirSync(DATA_DIR).filter((f) => f.endsWith('.sqlite'));
const dbs = [];
for (const f of sqliteFiles) {
  const src = join(DATA_DIR, f);
  const out = join(dest, f);
  const db = new DatabaseSync(src, { readOnly: true });
  try {
    db.exec(`VACUUM INTO '${out.replace(/'/g, "''")}'`);
    dbs.push({ file: f, bytes: statSync(out).size });
  } finally {
    db.close();
  }
}

// 2) Copy any PDF store subdirs (the receipt/label PDFs) verbatim.
const pdfDirs = readdirSync(DATA_DIR).filter((f) => {
  const p = join(DATA_DIR, f);
  return statSync(p).isDirectory() && /pdf/i.test(f);
});
for (const d of pdfDirs) cpSync(join(DATA_DIR, d), join(dest, d), { recursive: true });

// 3) Manifest.
const manifest = { createdAt: new Date().toISOString(), source: DATA_DIR, databases: dbs, pdfDirs };
writeFileSync(join(dest, 'manifest.json'), JSON.stringify(manifest, null, 2));

// 4) Prune — keep the newest KEEP snapshots.
const snaps = readdirSync(BACKUP_DIR)
  .map((name) => ({ name, path: join(BACKUP_DIR, name) }))
  .filter((s) => statSync(s.path).isDirectory())
  .sort((a, b) => (a.name < b.name ? 1 : -1)); // newest first (ISO names sort lexically)
for (const old of snaps.slice(KEEP)) rmSync(old.path, { recursive: true, force: true });

console.log(`[backup] ${dbs.length} db(s) + ${pdfDirs.length} pdf dir(s) → ${dest} (kept ${Math.min(snaps.length, KEEP)} snapshots)`);
