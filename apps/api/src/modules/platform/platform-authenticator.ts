// Platform admins add an authenticator app (TOTP) on top of the emailed sign-in code. The secret is
// sealed with INTEGRATIONS_KEY; a session that passed a code is recorded in platform.session_totp
// and only such a session may use /v1/platform/*. Used by the platform API, the password reset of a
// platform admin (account.service.ts) and the admin CLI, so it takes a pool, not injection.
import type pg from 'pg';
import { ApiError } from '../../errors/api-error.js';
import { SecretBox } from '../integrations/secret-box.js';
import { newTotpSecret, otpauthUrl, verifyTotp } from './totp.js';

/** Wrong authenticator codes in a row before a 15-minute lock. */
export const TOTP_FAILURE_LIMIT = 5;
const TOTP_LOCK_MINUTES = 15;

type Row = { secret_sealed: string; confirmed_at: Date | null; last_step: string; failed: number; locked_until: Date | null };

function context(userId: string): string {
  return `platform/totp/${userId}`;
}

export class PlatformAuthenticator {
  private readonly box: SecretBox;

  constructor(
    private readonly pool: Pick<pg.Pool, 'query'>,
    integrationsKey: string,
  ) {
    this.box = new SecretBox(integrationsKey);
  }

  private async row(userId: string): Promise<Row | null> {
    const { rows } = await this.pool.query<Row>('SELECT secret_sealed, confirmed_at, last_step, failed, locked_until FROM platform.admin_totp WHERE user_id = $1', [userId]);
    return rows[0] ?? null;
  }

  /** enrolled: an authenticator was set up and proven; verified: this session passed a code. */
  async status(userId: string, sessionId: string | null): Promise<{ enrolled: boolean; verified: boolean }> {
    const row = await this.row(userId);
    const enrolled = Boolean(row?.confirmed_at);
    return { enrolled, verified: enrolled && sessionId !== null && (await this.sessionVerified(userId, sessionId)) };
  }

  async sessionVerified(userId: string, sessionId: string): Promise<boolean> {
    const { rowCount } = await this.pool.query('SELECT 1 FROM platform.session_totp WHERE session_id = $1 AND user_id = $2', [sessionId, userId]);
    return (rowCount ?? 0) > 0;
  }

  /** A new secret to set up (only while none is confirmed); replaces an unfinished one. */
  async startSetup(userId: string, email: string): Promise<{ secret: string; otpauthUrl: string }> {
    const row = await this.row(userId);
    if (row?.confirmed_at) throw new ApiError(409, 'platform_totp_enrolled');
    const secret = newTotpSecret();
    await this.pool.query(
      `INSERT INTO platform.admin_totp (user_id, secret_sealed) VALUES ($1, $2)
       ON CONFLICT (user_id) DO UPDATE SET secret_sealed = $2, confirmed_at = NULL, last_step = 0, failed = 0, locked_until = NULL, created_at = now()`,
      [userId, this.box.seal(secret, context(userId))],
    );
    return { secret, otpauthUrl: otpauthUrl(secret, email) };
  }

  /**
   * Checks a code (each code once; 5 wrong in a row lock it for 15 minutes). The first right code
   * confirms the set-up. Returns whether it was the set-up.
   */
  async check(userId: string, code: unknown): Promise<{ confirmedNow: boolean }> {
    const row = await this.row(userId);
    if (!row) throw new ApiError(400, 'platform_totp_not_set_up');
    if (row.locked_until && row.locked_until.getTime() > Date.now()) throw new ApiError(429, 'too_many_requests');
    const secret = this.box.open(row.secret_sealed, context(userId));
    const step = typeof code === 'string' ? verifyTotp(secret, code, Number(row.last_step)) : null;
    if (step === null) {
      await this.pool.query(
        `UPDATE platform.admin_totp SET failed = failed + 1,
           locked_until = CASE WHEN failed + 1 >= $2 THEN now() + make_interval(mins => $3) ELSE locked_until END
         WHERE user_id = $1`,
        [userId, TOTP_FAILURE_LIMIT, TOTP_LOCK_MINUTES],
      );
      throw ApiError.invalidFields([{ field: 'code', code: 'platform_totp_wrong' }]);
    }
    // Only one request can use this step (a replay finds last_step already moved on).
    const { rowCount } = await this.pool.query(
      `UPDATE platform.admin_totp SET last_step = $2, failed = 0, locked_until = NULL, confirmed_at = coalesce(confirmed_at, now())
       WHERE user_id = $1 AND last_step < $2`,
      [userId, step],
    );
    if (!rowCount) throw ApiError.invalidFields([{ field: 'code', code: 'platform_totp_wrong' }]);
    return { confirmedNow: !row.confirmed_at };
  }

  /** The code was right: this session may use the platform API until it ends. */
  async markSession(userId: string, sessionId: string): Promise<void> {
    await this.pool.query('INSERT INTO platform.session_totp (session_id, user_id) VALUES ($1, $2) ON CONFLICT (session_id) DO NOTHING', [sessionId, userId]);
  }

  /** Whether this person has a confirmed authenticator (password reset of a platform admin). */
  async enrolled(userId: string): Promise<boolean> {
    return Boolean((await this.row(userId))?.confirmed_at);
  }

  /** The admin CLI: forget the authenticator (set it up again at the next /platform visit). */
  async forget(userId: string): Promise<void> {
    await this.pool.query('DELETE FROM platform.admin_totp WHERE user_id = $1', [userId]);
    await this.pool.query('DELETE FROM platform.session_totp WHERE user_id = $1', [userId]);
  }
}
