// Platform settings read outside the platform module (sign-up, the session guard), without
// dependency injection so the identity module needs no import of the platform module.
import type pg from 'pg';
import type { AppConfig } from '../../config.js';

/** A platform admin (PLATFORM_ADMIN_EMAILS); never a company role. */
export function isPlatformAdmin(config: Pick<AppConfig, 'platformAdminEmails'>, email: string | null | undefined): boolean {
  return Boolean(email) && config.platformAdminEmails.includes(email!.trim().toLowerCase());
}

/**
 * The advisory lock between creating a company at sign-up (shared) and starting a site reset
 * (exclusive): a reset waits for sign-ups being created, and closes sign-up before any other starts.
 */
export const SIGN_UP_LOCK = 7_031_550_001;

/** A site reset is running (or stopped half-way and waits to be resumed): sign-up is closed. */
export async function resetRunning(pool: Pick<pg.Pool, 'query'>): Promise<boolean> {
  const { rows } = await pool.query<{ running: boolean }>('SELECT reset_started_at IS NOT NULL AS running FROM platform.settings LIMIT 1');
  return rows[0]?.running === true;
}

/**
 * Whether companies may sign up now: closed while a site reset runs; else the platform admin's
 * switch (stored in the database) when it is set, else SIGNUP_ENABLED.
 */
export async function signUpState(pool: Pick<pg.Pool, 'query'>, config: Pick<AppConfig, 'signUpEnabled'>): Promise<{ open: boolean; source: 'site' | 'env' | 'reset' }> {
  const { rows } = await pool.query<{ signup_open: boolean | null; resetting: boolean }>('SELECT signup_open, reset_started_at IS NOT NULL AS resetting FROM platform.settings LIMIT 1');
  if (rows[0]?.resetting) return { open: false, source: 'reset' };
  const stored = rows[0]?.signup_open ?? null;
  return stored === null ? { open: config.signUpEnabled, source: 'env' } : { open: stored, source: 'site' };
}

/** A company the platform team has not disabled or deleted (machine paths and workers check it). */
export async function companyActive(pool: Pick<pg.Pool, 'query'>, tenantId: string): Promise<boolean> {
  const { rowCount } = await pool.query('SELECT 1 FROM platform.company_status WHERE company_id = $1', [tenantId]);
  return (rowCount ?? 0) === 0;
}

/** The companies the platform team disabled or deleted (workers skip them). */
export async function inactiveCompanies(pool: Pick<pg.Pool, 'query'>): Promise<Set<string>> {
  const { rows } = await pool.query<{ company_id: string }>('SELECT company_id FROM platform.company_status');
  return new Set(rows.map((row) => row.company_id));
}

/** A person whose every company is disabled or deleted by the platform team. */
export async function userBlocked(pool: Pick<pg.Pool, 'query'>, userId: string): Promise<boolean> {
  const { rows } = await pool.query<{ blocked: boolean }>('SELECT platform.user_blocked($1) AS blocked', [userId]);
  return rows[0]?.blocked === true;
}

/**
 * Background workers: only the companies the platform team has not disabled or deleted (their
 * sends, journeys, loyalty, surveys, autopilot, scores and reports stop until switched on again).
 */
export async function onlyActive<T extends { id: string } | { tenant_id: string }>(pool: Pick<pg.Pool, 'query'>, rows: T[]): Promise<T[]> {
  if (rows.length === 0) return rows;
  const inactive = await inactiveCompanies(pool);
  if (inactive.size === 0) return rows;
  return rows.filter((row) => !inactive.has('tenant_id' in row ? row.tenant_id : row.id));
}
