// M00-11: a company signs up on its own (ADR-0002 rule 5), a person resets a forgotten password,
// and a signed-in person changes theirs. Modelled on WHIN-Finance's company sign-up and password
// reset, simplified: our own pending sign-up row and reset links instead of the library's.
import { createHash, createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import type { Language } from '../../errors/messages.js';
import { asUser, AuditService, SYSTEM } from '../audit/audit.service.js';
import { CountryPacksService } from '../country-packs/country-packs.service.js';
import { COUNTRIES, type Country } from '../tenant/company-input.js';
import { ApprovalLimitsService } from './approval-limits.service.js';
import { CODE_ATTEMPTS, CODE_MINUTES } from './auth.js';
import { normaliseEmail } from './invitations.service.js';
import { insertLocalUser } from './local-users.js';
import { PlatformAuthenticator } from '../platform/platform-authenticator.js';
import { isPlatformAdmin, resetRunning, SIGN_UP_LOCK } from '../platform/site-settings.js';
import { buildEmail, IDENTITY_MAILER, type Mailer } from './mailer.js';
import { passwordFailures } from './password-failures.js';
import { hashPassword, MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH, verifyPassword } from './password.js';

/** A pending sign-up is kept for a day, then cleaned away the next time someone signs up. */
export const SIGN_UP_HOURS = 24;
/** A password reset link works once, for 30 minutes. */
export const RESET_MINUTES = 30;

export type SignUpResult = { userId: string; tenantId: string; userName: string };

type PendingRow = {
  id: string;
  email: string;
  company_name: string;
  country: Country;
  owner_name: string;
  password_hash: string;
  language: Language;
  code_hash: string;
  attempts: number;
  code_expires_at: Date;
  used_at: Date | null;
};

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function passwordProblem(field: string, password: string): FieldProblem | null {
  if (!password) return { field, code: 'field_required' };
  if (password.length < MIN_PASSWORD_LENGTH) return { field, code: 'password_too_short' };
  if (password.length > MAX_PASSWORD_LENGTH) return { field, code: 'password_too_long' };
  return null;
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

@Injectable()
export class AccountService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(CountryPacksService) private readonly packs: CountryPacksService,
    @Inject(ApprovalLimitsService) private readonly limits: ApprovalLimitsService,
    @Inject(IDENTITY_MAILER) private readonly mailer: Mailer,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** The code is stored only as a keyed hash, bound to its sign-up. */
  private codeHash(signUpId: string, code: string): string {
    return createHmac('sha256', this.config.authSecret).update(`${signUpId}:${code}`).digest('hex');
  }

  /**
   * Step 1: check the form and email a 6-digit code. Nothing is created but a pending row. An
   * email that already has an account gets a "someone tried to sign up" email instead, and the
   * answer is the same (a sign-up id that will never match a code), so nobody learns who has one.
   */
  async startSignUp(body: Record<string, unknown>, language: Language): Promise<{ signUpId: string }> {
    const companyName = text(body.companyName);
    const ownerName = text(body.ownerName);
    const email = normaliseEmail(body.email);
    const password = typeof body.password === 'string' ? body.password : '';
    const country = body.country as Country;
    const problems: FieldProblem[] = [];
    if (!companyName) problems.push({ field: 'companyName', code: 'field_required' });
    else if (companyName.length > 120) problems.push({ field: 'companyName', code: 'field_too_long' });
    if (!(COUNTRIES as readonly unknown[]).includes(country)) problems.push({ field: 'country', code: 'invalid_choice' });
    if (!ownerName) problems.push({ field: 'ownerName', code: 'field_required' });
    else if (ownerName.length > 120) problems.push({ field: 'ownerName', code: 'field_too_long' });
    if (!email) problems.push({ field: 'email', code: body.email ? 'invalid_email' : 'field_required' });
    const weak = passwordProblem('password', password);
    if (weak) problems.push(weak);
    if (problems.length) throw ApiError.invalidFields(problems);

    // Hashed either way, so a known and an unknown email take the same time.
    const passwordHash = await hashPassword(password);
    const signUpId = randomUUID();
    const pool = this.database.pool;
    await pool.query(`DELETE FROM identity.pending_sign_ups WHERE expires_at < now() OR (email = $1 AND used_at IS NULL)`, [email]);
    const { rows: existing } = await pool.query<{ name: string; preferred_language: Language }>(
      'SELECT name, preferred_language FROM identity.users WHERE email = $1',
      [email],
    );
    const person = existing[0];
    // A platform admin's email never signs up: the account is made with the admin CLI
    // (platform:create-admin). Same answer as any sign-up; nothing is created and no email sent.
    if (!person && isPlatformAdmin(this.config, email)) return { signUpId };
    if (person) {
      const url = `${this.config.webOrigin}/forgot-password`;
      this.audit.later(() => this.mailer.send(buildEmail('signup_exists', email!, person.preferred_language, { name: person.name }, url)));
      return { signUpId };
    }
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await pool.query(
      `INSERT INTO identity.pending_sign_ups
         (id, email, company_name, country, owner_name, password_hash, language, code_hash, code_expires_at, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now() + make_interval(mins => $9), now() + make_interval(hours => $10))`,
      [signUpId, email, companyName, country, ownerName, passwordHash, language, this.codeHash(signUpId, code), CODE_MINUTES, SIGN_UP_HOURS],
    );
    this.audit.later(() => this.mailer.send(buildEmail('signup_code', email!, language, { name: ownerName, company: companyName, code })));
    return { signUpId };
  }

  /**
   * Step 2: the right code creates, in one transaction, the company (defaults from its country
   * pack), its first brand, the owner, their membership and the default approval limits.
   */
  async confirmSignUp(body: Record<string, unknown>): Promise<SignUpResult> {
    const signUpId = text(body.signUpId);
    const code = text(body.code);
    if (!/^[0-9a-f-]{36}$/i.test(signUpId) || !/^\d{6}$/.test(code)) throw new ApiError(400, 'sign_up_code_wrong');
    // Each try counts, before the code is compared (at most CODE_ATTEMPTS).
    const { rows } = await this.database.pool.query<PendingRow>(
      `UPDATE identity.pending_sign_ups SET attempts = attempts + 1
        WHERE id = $1 AND used_at IS NULL AND expires_at > now() RETURNING *`,
      [signUpId],
    );
    const pending = rows[0];
    if (!pending) throw new ApiError(400, 'sign_up_code_wrong');
    if (pending.attempts > CODE_ATTEMPTS) throw new ApiError(400, 'sign_up_code_used_up');
    if (pending.code_expires_at.getTime() <= Date.now()) throw new ApiError(400, 'sign_up_code_expired');
    const expected = Buffer.from(pending.code_hash, 'hex');
    const given = Buffer.from(this.codeHash(signUpId, code), 'hex');
    if (!timingSafeEqual(expected, given)) {
      throw new ApiError(400, pending.attempts >= CODE_ATTEMPTS ? 'sign_up_code_used_up' : 'sign_up_code_wrong');
    }
    if (isPlatformAdmin(this.config, pending.email)) throw new ApiError(400, 'sign_up_code_wrong');

    const tenantId = randomUUID();
    const defaults = this.packs.companyDefaults(pending.country);
    try {
      return await this.database.inTenant(tenantId, async (client) => {
        // A site reset (platform admin) waits for sign-ups being created, and none starts while it
        // runs (it closes sign-up first, under the exclusive form of this lock).
        await client.query('SELECT pg_advisory_xact_lock_shared($1)', [SIGN_UP_LOCK]);
        if (await resetRunning(client)) throw new ApiError(404, 'sign_up_closed');
        // Single use: the first confirmation takes the row; a second finds it used.
        const { rowCount } = await client.query(
          'UPDATE identity.pending_sign_ups SET used_at = now() WHERE id = $1 AND used_at IS NULL',
          [signUpId],
        );
        if (!rowCount) throw new ApiError(400, 'sign_up_code_wrong');
        const userId = await insertLocalUser(client, {
          email: pending.email,
          name: pending.owner_name,
          passwordHash: pending.password_hash,
          language: pending.language,
        });
        const owner = asUser({ id: userId, name: pending.owner_name });
        const company = {
          legalName: pending.company_name,
          displayName: pending.company_name,
          country: pending.country,
          ...defaults,
        };
        await client.query(
          `INSERT INTO tenant.companies (id, legal_name, display_name, country, currency, time_zone,
             fiscal_year_start_month, jurisdiction, number_format, created_by, updated_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10)`,
          [tenantId, company.legalName, company.displayName, company.country, company.currency, company.timeZone,
            company.fiscalYearStartMonth, company.jurisdiction, company.numberFormat, userId],
        );
        const { rows: brand } = await client.query<{ id: string }>(
          `INSERT INTO tenant.brands (name, default_language, created_by, updated_by) VALUES ($1, $2, $3, $3) RETURNING id`,
          [company.displayName, pending.language, userId],
        );
        await client.query(`INSERT INTO identity.memberships (user_id, role, created_by) VALUES ($1, 'owner', $1)`, [userId]);
        await this.limits.createDefaults(client, company.currency, userId);
        await this.audit.record(client, {
          action: 'create',
          record: { type: 'company', id: tenantId, label: company.displayName },
          after: { ...company, signedUp: true },
          actor: owner,
        });
        await this.audit.record(client, {
          action: 'create',
          record: { type: 'user', id: userId, label: pending.owner_name },
          after: { name: pending.owner_name, language: pending.language },
          actor: owner,
        });
        await this.audit.record(client, {
          action: 'create',
          record: { type: 'membership', id: userId, label: pending.owner_name },
          after: { role: 'owner' },
          actor: owner,
        });
        await this.audit.record(client, {
          action: 'create',
          record: { type: 'brand', id: brand[0]!.id, label: company.displayName },
          after: { name: company.displayName, defaultLanguage: pending.language },
          actor: owner,
        });
        return { userId, tenantId, userName: pending.owner_name };
      });
    } catch (error) {
      // Someone made an account with this email between the two steps (e.g. by invitation).
      if ((error as { constraint?: string }).constraint === 'users_email_key') throw new ApiError(409, 'conflict');
      throw error;
    }
  }

  /**
   * Forgot password: the answer never says whether the email has an account. For a local account
   * a single-use link (30 minutes, only its hash stored) is emailed after the answer.
   */
  async requestReset(body: Record<string, unknown>): Promise<void> {
    const email = normaliseEmail(body.email);
    if (!email) throw ApiError.invalidFields([{ field: 'email', code: body.email ? 'invalid_email' : 'field_required' }]);
    this.audit.later(async () => {
      const { rows } = await this.database.pool.query<{ id: string; name: string; preferred_language: Language }>(
        `SELECT u.id, u.name, u.preferred_language FROM identity.users u
           JOIN identity.accounts a ON a.user_id = u.id AND a.provider_id = 'credential'
          WHERE u.email = $1 AND u.auth_provider = 'local'`,
        [email],
      );
      const person = rows[0];
      if (!person) return;
      const token = randomBytes(32).toString('base64url');
      // Only the newest link works.
      await this.database.pool.query('DELETE FROM identity.password_resets WHERE user_id = $1', [person.id]);
      await this.database.pool.query(
        `INSERT INTO identity.password_resets (user_id, token_hash, expires_at)
         VALUES ($1, $2, now() + make_interval(mins => $3))`,
        [person.id, sha256(token), RESET_MINUTES],
      );
      const url = `${this.config.webOrigin}/reset-password?token=${encodeURIComponent(token)}`;
      await this.mailer.send(buildEmail('reset', email, person.preferred_language, { name: person.name }, url));
      // Asked for by someone not signed in: the system records it, the person is the record.
      await this.audit.recordForPerson(person.id, {
        action: 'password_reset_requested',
        record: { type: 'user', id: person.id, label: person.name },
        actor: SYSTEM,
      });
    });
  }

  /**
   * Reset with the emailed link: a new password, every session of the person signed out. A
   * platform admin must also give a code from their authenticator app (totpCode); without a
   * set-up authenticator their password is reset with the admin CLI instead.
   */
  async resetPassword(body: Record<string, unknown>): Promise<void> {
    const token = typeof body.token === 'string' ? body.token : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (!token || token.length > 200) throw new ApiError(400, 'reset_link_invalid');
    const weak = passwordProblem('password', password);
    if (weak) throw ApiError.invalidFields([weak]);
    const passwordHash = await hashPassword(password);
    const person = await this.withClient(async (client) => {
      const { rows } = await client.query<{ id: string; user_id: string; expires_at: Date; used_at: Date | null }>(
        'SELECT id, user_id, expires_at, used_at FROM identity.password_resets WHERE token_hash = $1 FOR UPDATE',
        [sha256(token)],
      );
      const reset = rows[0];
      if (!reset || reset.used_at) throw new ApiError(400, 'reset_link_invalid');
      if (reset.expires_at.getTime() <= Date.now()) throw new ApiError(400, 'reset_link_expired');
      await this.adminSecondFactor(reset.user_id, body.totpCode);
      await client.query('UPDATE identity.password_resets SET used_at = now() WHERE id = $1', [reset.id]);
      return this.setPassword(client, reset.user_id, passwordHash, null);
    });
    await passwordFailures(this.database.pool).clear(person.email);
    this.afterPasswordChange(person, 'password_reset');
  }

  /** A signed-in person changes their password; their other sessions are signed out. */
  async changePassword(user: { id: string; email: string }, sessionId: string, body: Record<string, unknown>): Promise<void> {
    const current = typeof body.currentPassword === 'string' ? body.currentPassword : '';
    const next = typeof body.newPassword === 'string' ? body.newPassword : '';
    const problems: FieldProblem[] = [];
    if (!current) problems.push({ field: 'currentPassword', code: 'field_required' });
    const weak = passwordProblem('newPassword', next);
    if (weak) problems.push(weak);
    if (problems.length) throw ApiError.invalidFields(problems);
    // The same 10-wrong-passwords lock as sign-in.
    const failures = passwordFailures(this.database.pool);
    if (await failures.isLocked(user.email)) throw new ApiError(429, 'too_many_requests');
    const { rows } = await this.database.pool.query<{ password: string | null }>(
      `SELECT password FROM identity.accounts WHERE user_id = $1 AND provider_id = 'credential'`,
      [user.id],
    );
    const saved = rows[0]?.password;
    if (!saved || !(await verifyPassword(saved, current))) {
      await failures.record(user.email);
      throw ApiError.invalidFields([{ field: 'currentPassword', code: 'wrong_password' }]);
    }
    await failures.clear(user.email);
    const passwordHash = await hashPassword(next);
    const person = await this.withClient((client) => this.setPassword(client, user.id, passwordHash, sessionId));
    this.afterPasswordChange(person, 'password_changed');
  }

  /** A platform admin's reset also needs their authenticator code (a mailbox alone is not enough). */
  private async adminSecondFactor(userId: string, totpCode: unknown): Promise<void> {
    if (this.config.platformAdminEmails.length === 0) return;
    const { rows } = await this.database.pool.query<{ email: string }>('SELECT email FROM identity.users WHERE id = $1', [userId]);
    if (!isPlatformAdmin(this.config, rows[0]?.email)) return;
    const authenticator = new PlatformAuthenticator(this.database.pool, this.config.integrationsKey);
    if (!(await authenticator.enrolled(userId))) throw new ApiError(400, 'reset_admin_use_cli');
    if (typeof totpCode !== 'string' || !totpCode.trim()) throw new ApiError(400, 'reset_totp_required', [{ field: 'totpCode', code: 'reset_totp_required' }]);
    try {
      await authenticator.check(userId, totpCode);
    } catch (error) {
      if (error instanceof ApiError && error.status === 400) throw new ApiError(400, 'reset_totp_required', [{ field: 'totpCode', code: 'platform_totp_wrong' }]);
      throw error;
    }
  }

  /** New password hash; every session but `keepSessionId` ends. */
  private async setPassword(client: pg.PoolClient, userId: string, passwordHash: string, keepSessionId: string | null) {
    await client.query(
      `UPDATE identity.accounts SET password = $2, updated_at = now() WHERE user_id = $1 AND provider_id = 'credential'`,
      [userId, passwordHash],
    );
    await client.query('DELETE FROM identity.sessions WHERE user_id = $1 AND id IS DISTINCT FROM $2', [userId, keepSessionId]);
    // Any other reset link of this person stops working.
    await client.query('DELETE FROM identity.password_resets WHERE user_id = $1 AND used_at IS NULL', [userId]);
    const { rows } = await client.query<{ id: string; name: string; email: string; preferred_language: Language }>(
      'SELECT id, name, email, preferred_language FROM identity.users WHERE id = $1',
      [userId],
    );
    return rows[0]!;
  }

  /** The person is told by email, and each of their companies' logs records it. */
  private afterPasswordChange(person: { id: string; name: string; email: string; preferred_language: Language }, action: 'password_reset' | 'password_changed') {
    this.audit.later(async () => {
      await this.audit.recordForPerson(person.id, {
        action,
        record: { type: 'user', id: person.id, label: person.name },
        actor: asUser(person),
      });
      await this.mailer.send(buildEmail('password_changed', person.email, person.preferred_language, { name: person.name }));
    });
  }

  private async withClient<T>(work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
    const client = await this.database.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }
}
