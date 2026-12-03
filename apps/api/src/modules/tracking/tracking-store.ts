// M11-01 / M11-02: small database steps both tracking services use — finding a site by its public key,
// the daily numbers, and a consenting visitor (by the keyed hash of the browser's own id).
import type pg from 'pg';
import type { Database } from '../../database/database.js';
import type { CompanyContext } from '../identity/session-context.js';

export const NO_COMPANY = '00000000-0000-0000-0000-000000000000';
export const SITE_KEY = /^st_[A-Za-z0-9_-]{16,40}$/;

export type SiteRef = { id: string; tenant_id: string; brand_id: string; site_key: string };

/** The site of a public key (looked up in no company: the lookup policy allows only that row). */
export async function siteByKey(database: Database, siteKey: string): Promise<SiteRef | null> {
  if (!SITE_KEY.test(siteKey)) return null;
  return database.inTenant(NO_COMPANY, async (client) => {
    await client.query(`SELECT set_config('app.site_key', $1, true)`, [siteKey]);
    const { rows } = await client.query<SiteRef>('SELECT id, tenant_id, brand_id, site_key FROM pages.sites WHERE site_key = $1', [siteKey]);
    return rows[0] ?? null;
  });
}

export type StatColumn = 'views' | 'entries' | 'consented_views' | 'sessions' | 'new_visitors' | 'events' | 'bots' | 'blocked';

/** Adds to the site's numbers of the day (UTC day). */
export async function bumpStats(client: Pick<pg.PoolClient, 'query'>, siteId: string, at: Date, add: Partial<Record<StatColumn, number>>): Promise<void> {
  const columns = (Object.keys(add) as StatColumn[]).filter((column) => (add[column] ?? 0) > 0);
  if (!columns.length) return;
  const values = columns.map((column) => add[column]!);
  await client.query(
    `INSERT INTO tracking.daily_stats (site_id, day, ${columns.join(', ')}) VALUES ($1, $2, ${columns.map((_, i) => `$${i + 3}`).join(', ')})
     ON CONFLICT (site_id, day) DO UPDATE SET ${columns.map((column) => `${column} = tracking.daily_stats.${column} + EXCLUDED.${column}`).join(', ')}`,
    [siteId, at.toISOString().slice(0, 10), ...values],
  );
}

export type VisitorRow = { id: string; contact_id: string | null; inserted: boolean };

/** The consenting visitor of this site (made on first sight); `inserted` when new. */
export async function upsertVisitor(client: pg.PoolClient, siteId: string, hash: string, at: Date): Promise<VisitorRow> {
  const { rows } = await client.query<VisitorRow>(
    `INSERT INTO tracking.visitors (site_id, visitor_hash, first_seen_at, last_seen_at) VALUES ($1, $2, $3, $3)
     ON CONFLICT (site_id, visitor_hash) DO UPDATE SET last_seen_at = greatest(tracking.visitors.last_seen_at, EXCLUDED.last_seen_at)
     RETURNING id, contact_id, (xmax = 0) AS inserted`,
    [siteId, hash, at],
  );
  return rows[0]!;
}

/** "b.id = ANY(…)" for an Agency member (their brands), TRUE for everyone else. */
export function brandScope(company: CompanyContext, params: unknown[], column: string): string {
  if (company.brandIds === null) return 'TRUE';
  params.push(company.brandIds);
  return `${column} = ANY($${params.length}::uuid[])`;
}
