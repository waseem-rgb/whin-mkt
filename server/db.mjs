// Local development database (SQLite via node:sqlite). Production uses PostgreSQL (ADR-0001).
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../scripts/lib.mjs';

export function openDb(file = process.env.DB_FILE || join(ROOT, 'data', 'whin-mkt.db')) {
  if (file !== ':memory:') mkdirSync(join(file, '..'), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE IF NOT EXISTS migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL);`);
  db.prepare('INSERT OR IGNORE INTO migrations (id, applied_at) VALUES (?, ?)').run('0000_init', new Date().toISOString());
  return {
    raw: db,
    check() { try { return db.prepare('SELECT COUNT(*) AS n FROM migrations').get().n > 0 ? 'ok' : 'empty'; } catch { return 'error'; } }
  };
}
