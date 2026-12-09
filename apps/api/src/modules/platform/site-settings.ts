// Platform settings read outside the platform module (sign-up, the session guard), without
// dependency injection so the identity module needs no import of the platform module.
import type pg from 'pg';
import type { AppConfig } from '../../config.js';

/** A platform admin (PLATFORM_ADMIN_EMAILS); never a company role. */
export function isPlatformAdmin(config: Pick<AppConfig, 'platformAdminEmails'>, email: string | null | undefined): boolean {
  return Boolean(email) && config.platformAdminEmails.includes(email!.trim().toLowerCase());
}

/**
 * Whether companies may sign up now: the platform admin's switch (stored in the database) when it
 * is set, else SIGNUP_ENABLED.
 */
export async function signUpState(pool: Pick<pg.Pool, 'query'>, config: Pick<AppConfig, 'signUpEnabled'>): Promise<{ open: boolean; source: 'site' | 'env' }> {
  const { rows } = await pool.query<{ signup_open: boolean | null }>('SELECT signup_open FROM platform.settings LIMIT 1');
  const stored = rows[0]?.signup_open ?? null;
  return stored === null ? { open: config.signUpEnabled, source: 'env' } : { open: stored, source: 'site' };
}

/** A person whose every company is disabled or deleted by the platform team. */
export async function userBlocked(pool: Pick<pg.Pool, 'query'>, userId: string): Promise<boolean> {
  const { rows } = await pool.query<{ blocked: boolean }>('SELECT platform.user_blocked($1) AS blocked', [userId]);
  return rows[0]?.blocked === true;
}
