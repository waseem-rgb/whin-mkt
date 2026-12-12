// M00-11: attempt limits for the sign-up and password endpoints, kept in the same table as the
// sign-in library's own limits (identity.rate_limits) under keys starting with "v1:". A fixed
// window per key: the first request opens it, `max` requests fit in it.
import type pg from 'pg';
import { ApiError } from '../../errors/api-error.js';

/** cost: how much this request uses (default 1), e.g. the number of events in a batch. */
export type Limit = { key: string; max: number; seconds: number; cost?: number };

/** Counts one request (or its cost) against each limit; over any of them: 429 too_many_requests. */
export async function checkLimits(pool: Pick<pg.Pool, 'query'>, limits: Limit[]): Promise<void> {
  const now = Date.now();
  let over = false;
  for (const limit of limits) {
    const { rows } = await pool.query<{ count: number }>(
      `INSERT INTO identity.rate_limits (key, count, last_request) VALUES ($1, $4, $2)
       ON CONFLICT (key) DO UPDATE SET
         count = CASE WHEN rate_limits.last_request <= $2 - $3 THEN $4 ELSE rate_limits.count + $4 END,
         last_request = CASE WHEN rate_limits.last_request <= $2 - $3 THEN $2 ELSE rate_limits.last_request END
       RETURNING count`,
      [`v1:${limit.key}`, now, limit.seconds * 1000, Math.max(1, Math.round(limit.cost ?? 1))],
    );
    if (rows[0]!.count > limit.max) over = true;
  }
  if (over) throw new ApiError(429, 'too_many_requests');
}

/** True only for the first call with this key in each window of `seconds` (counts, never refuses). */
export async function firstInWindow(pool: Pick<pg.Pool, 'query'>, key: string, seconds: number): Promise<boolean> {
  const { rows } = await pool.query<{ count: number }>(
    `INSERT INTO identity.rate_limits (key, count, last_request) VALUES ($1, 1, $2)
     ON CONFLICT (key) DO UPDATE SET
       count = CASE WHEN rate_limits.last_request <= $2 - $3 THEN 1 ELSE rate_limits.count + 1 END,
       last_request = CASE WHEN rate_limits.last_request <= $2 - $3 THEN $2 ELSE rate_limits.last_request END
     RETURNING count`,
    [`v1:${key}`, Date.now(), seconds * 1000],
  );
  return rows[0]!.count === 1;
}
