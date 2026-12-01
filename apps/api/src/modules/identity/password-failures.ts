// Wrong passwords per email, from any address (identity.sign_in_failures): after 10 within 15
// minutes that email cannot sign in (or confirm an invitation) until the window has passed, even
// with the right password. Used by sign-in (auth.ts) and by accepting an invitation.
import type pg from 'pg';

export const PASSWORD_FAILURE_LIMIT = 10;
const PASSWORD_FAILURE_WINDOW = '15 minutes';

type Queryable = Pick<pg.Pool, 'query'> | Pick<pg.PoolClient, 'query'>;

export function passwordFailures(db: Queryable) {
  return {
    async isLocked(email: string): Promise<boolean> {
      const { rows } = await db.query(
        `SELECT 1 FROM identity.sign_in_failures
          WHERE email = $1 AND failures >= $2 AND first_failure_at > now() - $3::interval`,
        [email, PASSWORD_FAILURE_LIMIT, PASSWORD_FAILURE_WINDOW],
      );
      return rows.length > 0;
    },
    async record(email: string): Promise<void> {
      await db.query(
        `INSERT INTO identity.sign_in_failures (email, failures) VALUES ($1, 1)
         ON CONFLICT (email) DO UPDATE SET
           failures = CASE WHEN sign_in_failures.first_failure_at <= now() - $2::interval
                           THEN 1 ELSE sign_in_failures.failures + 1 END,
           first_failure_at = CASE WHEN sign_in_failures.first_failure_at <= now() - $2::interval
                                   THEN now() ELSE sign_in_failures.first_failure_at END`,
        [email, PASSWORD_FAILURE_WINDOW],
      );
    },
    async clear(email: string): Promise<void> {
      await db.query('DELETE FROM identity.sign_in_failures WHERE email = $1', [email]);
    },
  };
}
