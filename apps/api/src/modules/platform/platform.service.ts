import { Inject, Injectable, Logger } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { JobsService } from '../../background/jobs.service.js';
import { ApiError } from '../../errors/api-error.js';
import { mailboxUrl } from '../../mocks.js';
import type { PlatformAdmin } from './platform-admin.guard.js';
import { PlatformAuthenticator } from './platform-authenticator.js';
import { qrSvg } from './qr.js';
import { SIGN_UP_LOCK, signUpState } from './site-settings.js';

export type CompanyStatus = 'active' | 'disabled' | 'deleted';
type Actor = PlatformAdmin & { ip: string | null };

const RECENT_DAYS = 7;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The platform admin portal (hosted test site): the site's figures, companies and their people,
 * the sign-up switch, disabling and deleting companies, resetting the whole test site, and the
 * platform audit log. Cross-company reads go through the platform.* SECURITY DEFINER functions.
 */
@Injectable()
export class PlatformService {
  private readonly logger = new Logger('Platform');
  private readonly authenticator: PlatformAuthenticator;

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(JobsService) private readonly jobQueue: JobsService,
  ) {
    this.authenticator = new PlatformAuthenticator(database.pool, config.integrationsKey);
  }

  // ------------------------------------------------------------ authenticator (TOTP)

  authenticatorStatus(admin: PlatformAdmin, sessionId: string) {
    return this.authenticator.status(admin.id, sessionId);
  }

  /** The secret is shown once, as a QR code and as text to type; it is stored sealed. */
  async setUpAuthenticator(actor: Actor) {
    const { secret, otpauthUrl } = await this.authenticator.startSetup(actor.id, actor.email);
    const qr = `data:image/svg+xml;base64,${Buffer.from(qrSvg(otpauthUrl)).toString('base64')}`;
    return { secret, otpauthUrl, qr };
  }

  async verifyAuthenticator(body: unknown, actor: Actor, sessionId: string) {
    const code = (body as { code?: unknown } | null)?.code;
    const { confirmedNow } = await this.authenticator.check(actor.id, code);
    await this.authenticator.markSession(actor.id, sessionId);
    if (confirmedNow) await this.record(actor, 'authenticator.enrolled', { type: 'user', id: actor.id, label: actor.email }, {});
    return this.authenticator.status(actor.id, sessionId);
  }

  async overview() {
    const since = new Date(Date.now() - RECENT_DAYS * 86_400_000);
    const { rows } = await this.database.pool.query<{ companies: string; disabled: string; users: string; recent_sign_ups: string }>('SELECT * FROM platform.overview($1)', [since]);
    const figures = rows[0]!;
    const signUp = await signUpState(this.database.pool, this.config);
    const { rows: resetRows } = await this.database.pool.query<{ reset_started_at: Date | null; reset_by: string | null; reset_progress: { total?: number; done?: number } | null }>(
      'SELECT reset_started_at, reset_by, reset_progress FROM platform.settings LIMIT 1',
    );
    const resetRow = resetRows[0];
    return {
      reset: resetRow?.reset_started_at
        ? { running: true, startedAt: resetRow.reset_started_at.toISOString(), by: resetRow.reset_by, total: resetRow.reset_progress?.total ?? null, done: resetRow.reset_progress?.done ?? null }
        : { running: false },
      companies: Number(figures.companies),
      disabledCompanies: Number(figures.disabled),
      users: Number(figures.users),
      recentSignUps: Number(figures.recent_sign_ups),
      recentDays: RECENT_DAYS,
      signUp: { ...signUp, envDefault: this.config.signUpEnabled },
      pilotMode: this.config.pilotMode,
      mailboxUrl: mailboxUrl(this.config),
    };
  }

  /** PUT /v1/platform/sign-up { open: true | false | null } (null: follow SIGNUP_ENABLED again). */
  async setSignUp(body: unknown, actor: Actor) {
    const open = (body as { open?: unknown } | null)?.open;
    if (open !== true && open !== false && open !== null) throw ApiError.invalidFields([{ field: 'open', code: 'invalid_choice' }]);
    const before = await signUpState(this.database.pool, this.config);
    await this.database.pool.query('UPDATE platform.settings SET signup_open = $1, updated_by = $2, updated_at = now()', [open, actor.email]);
    await this.record(actor, 'sign_up.switch', { type: 'site', id: null, label: null }, { before: before.open, after: open ?? this.config.signUpEnabled, source: open === null ? 'env' : 'site' });
    return this.overview();
  }

  async companies() {
    const { rows } = await this.database.pool.query<{ id: string; display_name: string; legal_name: string; country: string; created_at: Date; owner_email: string | null; user_count: string; status: CompanyStatus; data_region: string }>('SELECT * FROM platform.companies()');
    return { items: rows.map((row) => this.companyView(row)) };
  }

  async company(id: string) {
    const row = await this.companyRow(id);
    const { rows } = await this.database.pool.query<{ user_id: string; name: string; email: string; role: string; joined_at: Date }>('SELECT * FROM platform.company_members($1)', [id]);
    return {
      ...this.companyView(row),
      legalName: row.legal_name,
      members: rows.map((member) => ({ id: member.user_id, name: member.name, email: member.email, role: member.role, joinedAt: member.joined_at.toISOString() })),
    };
  }

  /** PUT /v1/platform/companies/:id/status { status: active | disabled }. */
  async setStatus(id: string, body: unknown, actor: Actor) {
    const status = (body as { status?: unknown } | null)?.status;
    if (status !== 'active' && status !== 'disabled') throw ApiError.invalidFields([{ field: 'status', code: 'invalid_choice' }]);
    const row = await this.companyRow(id);
    if (row.status === 'deleted') throw ApiError.notFound();
    if (status === 'active') await this.database.pool.query('DELETE FROM platform.company_status WHERE company_id = $1', [id]);
    else {
      await this.database.pool.query(
        `INSERT INTO platform.company_status (company_id, status, changed_by) VALUES ($1, 'disabled', $2)
         ON CONFLICT (company_id) DO UPDATE SET status = 'disabled', changed_by = $2, changed_at = now()`,
        [id, actor.email],
      );
    }
    await this.record(actor, status === 'active' ? 'company.enable' : 'company.disable', { type: 'company', id, label: row.display_name }, { before: row.status, after: status });
    return this.company(id);
  }

  /**
   * DELETE /v1/platform/companies/:id { confirmName }: the company is marked deleted at once (hidden,
   * its people blocked), then all its data and its people who belong nowhere else are purged.
   * Calling it again for a deleted company retries the purge.
   */
  async remove(id: string, body: unknown, actor: Actor) {
    const row = await this.companyRow(id);
    const typed = (body as { confirmName?: unknown } | null)?.confirmName;
    if (typeof typed !== 'string' || typed.trim() !== row.display_name.trim()) {
      throw new ApiError(400, 'platform_confirm_mismatch', [{ field: 'confirmName', code: 'platform_confirm_mismatch' }]);
    }
    await this.database.pool.query(
      `INSERT INTO platform.company_status (company_id, status, changed_by) VALUES ($1, 'deleted', $2)
       ON CONFLICT (company_id) DO UPDATE SET status = 'deleted', changed_by = $2, changed_at = now()`,
      [id, actor.email],
    );
    await this.record(actor, 'company.delete', { type: 'company', id, label: row.display_name }, { country: row.country, users: Number(row.user_count) });
    const rows = await this.purge(id, row.display_name, actor);
    return { deleted: true, purged: true, rows };
  }

  /**
   * POST /v1/platform/reset { confirm: "RESET" }: pilot (test) site only. Every company and person
   * goes; platform admins and settings stay. Sign-up is closed for the whole reset (and waits for
   * sign-ups being created, SIGN_UP_LOCK). Each company is purged on its own, and the progress is
   * kept in platform.settings: if it stops half-way, sign-up stays closed and calling it again
   * resumes it.
   */
  async reset(body: unknown, actor: Actor) {
    if (!this.config.pilotMode) throw new ApiError(409, 'platform_reset_pilot_only');
    if ((body as { confirm?: unknown } | null)?.confirm !== 'RESET') {
      throw new ApiError(400, 'platform_confirm_mismatch', [{ field: 'confirm', code: 'platform_confirm_mismatch' }]);
    }
    return this.runReset(actor);
  }

  /**
   * The reset itself. `only` limits it to some companies and people (tests use it, so the shared
   * test database keeps its sample companies); the site reset passes nothing.
   */
  async runReset(actor: Actor, only?: { companyIds: string[]; userIds: string[] }) {
    const pool = this.database.pool;
    const scope = only ? only.companyIds : null;
    // 1. Close sign-up and mark every company deleted (hidden, its people blocked), under the
    //    exclusive lock so no sign-up is half-way through creating a company.
    const client = await pool.connect();
    let companies: { id: string; display_name: string }[];
    let resumed: boolean;
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock($1)', [SIGN_UP_LOCK]);
      const { rows: settings } = await client.query<{ reset_started_at: Date | null }>('SELECT reset_started_at FROM platform.settings FOR UPDATE');
      resumed = settings[0]?.reset_started_at != null;
      ({ rows: companies } = await client.query<{ id: string; display_name: string }>(
        'SELECT id, display_name FROM platform.companies() WHERE $1::uuid[] IS NULL OR id = ANY ($1::uuid[])',
        [scope],
      ));
      await client.query(
        `UPDATE platform.settings SET reset_started_at = coalesce(reset_started_at, now()), reset_by = $1,
           reset_progress = jsonb_build_object('total', $2::int, 'done', 0, 'rows', coalesce((reset_progress ->> 'rows')::int, 0))`,
        [actor.email, companies.length],
      );
      for (const company of companies) {
        await client.query(
          `INSERT INTO platform.company_status (company_id, status, changed_by) VALUES ($1, 'deleted', $2)
           ON CONFLICT (company_id) DO UPDATE SET status = 'deleted', changed_by = $2, changed_at = now()`,
          [company.id, actor.email],
        );
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
    await this.record(actor, resumed ? 'site.reset_resumed' : 'site.reset', { type: 'site', id: null, label: null }, { companies: companies.length });

    // 2. Purge them one by one, recording progress (a failure leaves the reset to be resumed).
    let rows = 0;
    for (const [index, company] of companies.entries()) {
      const removed = await this.purge(company.id, company.display_name, actor);
      rows += removed;
      await pool.query(
        `UPDATE platform.settings SET reset_progress = jsonb_build_object('total', $1::int, 'done', $2::int, 'rows', coalesce((reset_progress ->> 'rows')::int, 0) + $3::int)`,
        [companies.length, index + 1, removed],
      );
    }
    // 3. Every other person goes too (no company is left, and sign-up is closed); platform admins stay.
    const { rowCount } = await pool.query(
      `DELETE FROM identity.users u WHERE NOT (lower(u.email) = ANY ($1::text[]))
         AND ($2::uuid[] IS NULL OR u.id = ANY ($2::uuid[]))`,
      [this.config.platformAdminEmails, only ? only.userIds : null],
    );
    if (!only) await pool.query('DELETE FROM identity.pending_sign_ups');
    // Rows removed by this run and by an earlier run that stopped half-way.
    const { rows: done } = await pool.query<{ rows: number | null }>("SELECT (reset_progress ->> 'rows')::int AS rows FROM platform.settings");
    const totalRows = Number(done[0]?.rows ?? rows);
    await pool.query('UPDATE platform.settings SET reset_started_at = NULL, reset_by = NULL, reset_progress = NULL');
    await this.record(actor, 'site.reset_done', { type: 'site', id: null, label: null }, { companies: companies.length, rows: totalRows, people: rowCount ?? 0 });
    return { companies: companies.length, rows: totalRows, people: rowCount ?? 0 };
  }

  async auditLog() {
    const { rows } = await this.database.pool.query<{ id: string; at: Date; actor_email: string; action: string; target_type: string | null; target_id: string | null; target_label: string | null; details: Record<string, unknown> | null }>(
      'SELECT id, at, actor_email, action, target_type, target_id, target_label, details FROM platform.audit_log ORDER BY at DESC, id DESC LIMIT 200',
    );
    return {
      items: rows.map((row) => ({ id: String(row.id), at: row.at.toISOString(), actor: row.actor_email, action: row.action, targetType: row.target_type, targetId: row.target_id, targetLabel: row.target_label, details: row.details })),
    };
  }

  // ------------------------------------------------------------ job queue (M19-02)

  jobs() {
    return this.jobQueue.overview();
  }

  /** A failed job runs again from its first try (platform audit log). */
  async retryJob(id: string, actor: Actor) {
    // M19 fix round 1: the change and its audit entry in one transaction.
    return this.jobQueue.retry(id, (client, job) => this.record(actor, 'job.retry', { type: 'job', id: job.id, label: job.type }, { company: job.companyId }, client));
  }

  /** A failed or waiting job is cancelled (platform audit log). */
  async cancelJob(id: string, actor: Actor) {
    return this.jobQueue.cancel(id, (client, job) => this.record(actor, 'job.cancel', { type: 'job', id: job.id, label: job.type }, { company: job.companyId }, client));
  }

  // ------------------------------------------------------------ helpers

  private async purge(id: string, label: string, actor: Actor): Promise<number> {
    try {
      const { rows } = await this.database.pool.query<{ removed: number }>('SELECT platform.purge_company($1, $2::text[]) AS removed', [id, this.config.platformAdminEmails]);
      const removed = Number(rows[0]?.removed ?? 0);
      await this.record(actor, 'company.purge', { type: 'company', id, label }, { rows: removed });
      return removed;
    } catch (error) {
      this.logger.error(`purge of company ${id} failed: ${(error as Error).message}`);
      await this.record(actor, 'company.purge_failed', { type: 'company', id, label }, { error: (error as Error).message.slice(0, 300) });
      throw new ApiError(500, 'platform_purge_failed');
    }
  }

  private async companyRow(id: string) {
    if (!UUID.test(id)) throw ApiError.notFound();
    const { rows } = await this.database.pool.query<{ id: string; display_name: string; legal_name: string; country: string; created_at: Date; owner_email: string | null; user_count: string; status: CompanyStatus; data_region: string }>(
      'SELECT * FROM platform.companies() WHERE id = $1',
      [id],
    );
    if (!rows[0]) throw ApiError.notFound();
    return rows[0];
  }

  private companyView(row: { id: string; display_name: string; country: string; created_at: Date; owner_email: string | null; user_count: string; status: CompanyStatus; data_region: string }) {
    // M19-07: the data region (India; UAE, EU, US coming).
    return { id: row.id, name: row.display_name, country: row.country, dataRegion: row.data_region, createdAt: row.created_at.toISOString(), ownerEmail: row.owner_email, users: Number(row.user_count), status: row.status };
  }

  private async record(
    actor: Actor,
    action: string,
    target: { type: string; id: string | null; label: string | null },
    details: Record<string, unknown>,
    client: pg.Pool | pg.PoolClient = this.database.pool,
  ) {
    await client.query(
      'INSERT INTO platform.audit_log (actor_id, actor_email, action, target_type, target_id, target_label, details, client_ip) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
      [actor.id, actor.email, action, target.type, target.id, target.label, JSON.stringify(details), actor.ip],
    );
  }

  /** M21-08: the last load-test run of each kind (cdp, core): where it ran and each measure against its target. */
  async lastSpeedRuns(): Promise<{ kind: string; ranAt: string; machine: string; results: { code: string; value: number | null; unit: string; target: number; size?: number; pass: boolean }[] }[]> {
    const { rows } = await this.database.pool.query<{ kind: string; ran_at: Date; machine: string; results: { code: string; value: number | null; unit: string; target: number; size?: number; pass: boolean }[] }>(
      'SELECT DISTINCT ON (kind) kind, ran_at, machine, results FROM platform.speed_runs ORDER BY kind, ran_at DESC',
    );
    return rows.map((row) => ({ kind: row.kind, ranAt: row.ran_at.toISOString(), machine: row.machine, results: row.results }));
  }
}
