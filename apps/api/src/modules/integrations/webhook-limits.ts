// M00-10 security review: the public webhook endpoint is limited per sending address and per
// connection (fixed one-minute windows), in identity.rate_limits next to the sign-in limits
// (keys start with "integrations:"). Over the limit: 429 with Retry-After.
import type pg from 'pg';

/** Calls per minute. Tests may lower them. */
export const WEBHOOK_LIMITS = { perConnection: 120, perAddress: 600, failedPerAddress: 30, windowMs: 60_000 };

export type LimitCheck = { allowed: true } | { allowed: false; retryAfterSeconds: number };

/** Counts one call under `key`; refuses when the window's count is over `max`. */
export async function countCall(db: Pick<pg.Pool, 'query'>, key: string, max: number, now = Date.now()): Promise<LimitCheck> {
  const windowMs = WEBHOOK_LIMITS.windowMs;
  const { rows } = await db.query<{ count: number; last_request: string }>(
    `INSERT INTO identity.rate_limits (key, count, last_request) VALUES ($1, 1, $2)
     ON CONFLICT (key) DO UPDATE SET
       count = CASE WHEN rate_limits.last_request <= $2 - $3 THEN 1 ELSE rate_limits.count + 1 END,
       last_request = CASE WHEN rate_limits.last_request <= $2 - $3 THEN $2 ELSE rate_limits.last_request END
     RETURNING count, last_request`,
    [`integrations:${key}`, now, windowMs],
  );
  const row = rows[0]!;
  if (row.count <= max) return { allowed: true };
  return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((Number(row.last_request) + windowMs - now) / 1000)) };
}

/** The window's count under `key` without counting this call; refuses when it is already at `max`. */
export async function peekCalls(db: Pick<pg.Pool, 'query'>, key: string, max: number, now = Date.now()): Promise<LimitCheck> {
  const windowMs = WEBHOOK_LIMITS.windowMs;
  const { rows } = await db.query<{ count: number; last_request: string }>(
    'SELECT count, last_request FROM identity.rate_limits WHERE key = $1',
    [`integrations:${key}`],
  );
  const row = rows[0];
  if (!row || Number(row.last_request) <= now - windowMs || row.count < max) return { allowed: true };
  return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((Number(row.last_request) + windowMs - now) / 1000)) };
}
