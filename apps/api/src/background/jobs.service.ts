import { hostname } from 'node:os';
import { randomBytes } from 'node:crypto';
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../database/database.js';
import { ApiError } from '../errors/api-error.js';
import { backoffMs, JOB_TYPE, jobHandler, registerJobHandler } from './jobs.js';
import { registerLoop } from './loops.js';

export type JobStatus = 'waiting' | 'running' | 'done' | 'failed' | 'cancelled';

export type EnqueueInput = {
  type: string;
  payload?: Record<string, unknown>;
  /** The company the job works for; it runs in that company's scope. */
  tenantId?: string | null;
  /** Not before this time (default now). */
  runAt?: Date;
  /** The same key is accepted once (the first job is returned again). */
  idempotencyKey?: string;
  maxAttempts?: number;
};

export type JobView = {
  id: string; type: string; companyId: string | null; companyName: string | null; status: JobStatus; runAt: string; attempts: number; maxAttempts: number;
  lastError: string | null; createdAt: string; finishedAt: string | null;
};
/** Writes the audit entry of a retry or cancel, in the same transaction. */
export type JobAudit = (client: pg.PoolClient, job: JobView) => Promise<void>;

type JobRow = {
  id: string; tenant_id: string | null; type: string; payload: Record<string, unknown>; idempotency_key: string | null; status: JobStatus;
  run_at: Date; attempts: number; max_attempts: number; last_error: string | null; created_at: Date; started_at: Date | null; finished_at: Date | null;
};

/** Jobs claimed at once (small, so a long job holds few others back; M19 fix round 1). */
const CLAIM = 5;
const LOCK_MS = 10 * 60_000;
/** While a batch runs, the locks of its jobs are pushed forward this often. */
const RENEW_EVERY_MS = LOCK_MS / 3;
const ABANDONED = 'The worker stopped during the last try';
const KEEP_DONE_DAYS = 30;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** M19-02: the durable job queue (platform.jobs). */
@Injectable()
export class JobsService implements OnModuleInit {
  private readonly logger = new Logger('Jobs');
  private readonly owner = `${hostname()}:${process.pid}:${randomBytes(3).toString('hex')}`;
  private stopping = false;

  constructor(@Inject(Database) private readonly database: Database) {}

  /**
   * The process is stopping (M19 fix round 1, called by the background runner on SIGTERM): the job
   * in progress finishes; jobs claimed but not started go back to waiting; nothing new is claimed.
   */
  stop(): void {
    this.stopping = true;
  }

  onModuleInit(): void {
    // Every worker claims jobs (no lease: SKIP LOCKED keeps them apart).
    registerLoop({ name: 'jobs.run', everyMs: 1_000, firstAfterMs: 3_000, concurrent: true, run: () => this.runDue(), stop: () => this.stop() });
    // The hand test's demo job (pnpm --filter @whin-mkt/api jobs:demo): does nothing, or fails on purpose.
    registerJobHandler({
      type: 'platform.demo',
      run: async (payload) => {
        if (payload.fail === true) throw new Error('Demo job failed on purpose');
      },
    });
    registerLoop({ name: 'jobs.cleanup', everyMs: 60 * 60_000, firstAfterMs: 60_000, run: () => this.cleanUp() });
  }

  /**
   * Adds a job (or returns the one this company already added with this idempotency key; site-wide
   * jobs share one key space).
   */
  async enqueue(input: EnqueueInput, client: pg.PoolClient | pg.Pool = this.database.pool): Promise<{ id: string; created: boolean }> {
    if (!JOB_TYPE.test(input.type)) throw new Error(`Bad job type: ${input.type}`);
    const tenantId = input.tenantId ?? null;
    const key = input.idempotencyKey ?? null;
    // A clean-up may remove the job holding the key between the two statements: then add it again.
    for (let tries = 0; tries < 3; tries++) {
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO platform.jobs (tenant_id, type, payload, idempotency_key, run_at, max_attempts)
         VALUES ($1, $2, $3, $4, coalesce($5, now()), $6)
         ON CONFLICT (tenant_id, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING RETURNING id`,
        [tenantId, input.type, JSON.stringify(input.payload ?? {}), key, input.runAt ?? null, input.maxAttempts ?? jobHandler(input.type)?.maxAttempts ?? 5],
      );
      if (rows[0]) return { id: rows[0].id, created: true };
      if (key === null) break;
      const existing = await client.query<{ id: string }>(
        'SELECT id FROM platform.jobs WHERE tenant_id IS NOT DISTINCT FROM $1 AND idempotency_key = $2',
        [tenantId, key],
      );
      if (existing.rows[0]) return { id: existing.rows[0].id, created: false };
    }
    throw new Error(`Could not add job ${input.type}`);
  }

  /**
   * Claims due jobs (and running ones whose process stopped) and runs them one by one. Returns how
   * many ran. M19 fix round 1: a job whose process stopped during its last try is Failed instead of
   * claimed again; each job's lock is set again just before it runs, and the batch's locks are
   * renewed while it runs, so another worker never takes over a job this one still holds.
   * `onlyTypes` (tests): claim only jobs of these types, so a test never runs another test's jobs.
   */
  async runDue(at?: Date, limit = CLAIM, onlyTypes?: string[]): Promise<number> {
    if (this.stopping) return 0;
    const pool = this.database.pool;
    // Without a clock from the caller (tests give one), the database's clock decides what is due.
    await pool.query(
      `UPDATE platform.jobs SET status = 'failed', last_error = $2, locked_by = NULL, locked_until = NULL, finished_at = now(), updated_at = now()
        WHERE status = 'running' AND locked_until < coalesce($1::timestamptz, now()) AND attempts >= max_attempts`,
      [at ?? null, ABANDONED],
    );
    const { rows } = await pool.query<JobRow>(
      // M22 fix: the batch is picked once in a CTE. As "WHERE id IN (SELECT … LIMIT … SKIP LOCKED)"
      // the planner may run the sub-select more than once and claim more than the limit.
      `WITH picked AS (SELECT id FROM platform.jobs
                        WHERE ((status = 'waiting' AND run_at <= coalesce($2::timestamptz, now()))
                           OR (status = 'running' AND locked_until < coalesce($2::timestamptz, now()) AND attempts < max_attempts))
                          AND ($5::text[] IS NULL OR type = ANY($5::text[]))
                        ORDER BY run_at LIMIT $4 FOR UPDATE SKIP LOCKED)
       UPDATE platform.jobs j SET status = 'running', attempts = j.attempts + 1, locked_by = $1, locked_until = coalesce($2::timestamptz, now()) + make_interval(secs => $3::double precision / 1000),
              started_at = coalesce($2::timestamptz, now()), updated_at = now()
         FROM picked WHERE j.id = picked.id
        RETURNING j.*`,
      [this.owner, at ?? null, LOCK_MS, limit, onlyTypes ?? null],
    );
    if (!rows.length) return 0;
    // RETURNING keeps no order: the earliest due runs first.
    rows.sort((a, b) => a.run_at.getTime() - b.run_at.getTime());
    const ids = rows.map((job) => job.id);
    const renew = setInterval(() => void this.renewLocks(ids, at ?? null), RENEW_EVERY_MS);
    renew.unref();
    let ran = 0;
    try {
      for (const [index, job] of rows.entries()) {
        if (this.stopping) {
          await this.giveBack(ids.slice(index));
          break;
        }
        const locked = await pool.query(
          `UPDATE platform.jobs SET locked_until = coalesce($3::timestamptz, now()) + make_interval(secs => $4::double precision / 1000), started_at = coalesce($3::timestamptz, now())
            WHERE id = $1 AND locked_by = $2 AND status = 'running' RETURNING id`,
          [job.id, this.owner, at ?? null, LOCK_MS],
        );
        if (!locked.rowCount) continue;
        await this.runOne(job, at ?? null);
        ran += 1;
      }
    } finally {
      clearInterval(renew);
    }
    return ran;
  }

  /** Pushes the locks of this batch's jobs still running here forward. */
  private async renewLocks(ids: string[], at: Date | null): Promise<void> {
    await this.database.pool
      .query(
        `UPDATE platform.jobs SET locked_until = coalesce($3::timestamptz, now()) + make_interval(secs => $4::double precision / 1000)
          WHERE id = ANY($1::uuid[]) AND locked_by = $2 AND status = 'running'`,
        [ids, this.owner, at, LOCK_MS],
      )
      .catch((error: Error) => this.logger.warn(`Could not renew job locks: ${error.message.split('\n')[0]}`));
  }

  /** Claimed jobs that did not start go back to waiting (this try does not count). */
  private async giveBack(ids: string[]): Promise<void> {
    if (!ids.length) return;
    await this.database.pool.query(
      `UPDATE platform.jobs SET status = 'waiting', attempts = greatest(attempts - 1, 0), locked_by = NULL, locked_until = NULL, started_at = NULL, updated_at = now()
        WHERE id = ANY($1::uuid[]) AND locked_by = $2 AND status = 'running'`,
      [ids, this.owner],
    );
  }

  private async runOne(job: JobRow, at: Date | null): Promise<void> {
    const handler = jobHandler(job.type);
    let error: string | null = null;
    try {
      if (!handler) throw new Error(`No handler for job type ${job.type}`);
      const context = { id: job.id, tenantId: job.tenant_id, attempt: job.attempts };
      if (job.tenant_id) await this.database.inTenant(job.tenant_id, (client) => handler.run(job.payload, { ...context, client }));
      else await handler.run(job.payload, { ...context, client: this.database.pool });
    } catch (failure) {
      error = ((failure as Error)?.message ?? String(failure)).split('\n')[0]!.slice(0, 500);
    }
    if (error === null) {
      await this.database.pool.query(
        `UPDATE platform.jobs SET status = 'done', last_error = NULL, locked_by = NULL, locked_until = NULL, finished_at = now(), updated_at = now() WHERE id = $1 AND locked_by = $2`,
        [job.id, this.owner],
      );
      return;
    }
    const last = !handler || job.attempts >= job.max_attempts;
    if (last) this.logger.warn(`Job ${job.type} ${job.id} failed after ${job.attempts} tries: ${error}`);
    await this.database.pool.query(
      `UPDATE platform.jobs SET status = $3, last_error = $4, run_at = CASE WHEN $3 = 'waiting' THEN coalesce($5::timestamptz, now()) + make_interval(secs => $6::double precision / 1000) ELSE run_at END,
              locked_by = NULL, locked_until = NULL, finished_at = CASE WHEN $3 = 'failed' THEN now() ELSE NULL END, updated_at = now()
        WHERE id = $1 AND locked_by = $2`,
      [job.id, this.owner, last ? 'failed' : 'waiting', error, at, backoffMs(job.attempts)],
    );
  }

  /** Done and cancelled jobs are kept 30 days (their idempotency keys hold for as long). */
  async cleanUp(): Promise<number> {
    const { rowCount } = await this.database.pool.query(
      `DELETE FROM platform.jobs WHERE status IN ('done', 'cancelled') AND updated_at < now() - make_interval(days => $1)`,
      [KEEP_DONE_DAYS],
    );
    return rowCount ?? 0;
  }

  // ------------------------------------------------------------ platform admins

  /** Counts per type and status, and the jobs that are not done (newest first). */
  async overview() {
    const counts = await this.database.pool.query<{ type: string; status: JobStatus; count: string }>(
      `SELECT type, status, count(*) FROM platform.jobs GROUP BY type, status ORDER BY type`,
    );
    const types = new Map<string, Record<JobStatus, number>>();
    for (const row of counts.rows) {
      const entry = types.get(row.type) ?? { waiting: 0, running: 0, done: 0, failed: 0, cancelled: 0 };
      entry[row.status] = Number(row.count);
      types.set(row.type, entry);
    }
    const { rows } = await this.database.pool.query<JobRow & { company_name: string | null }>(
      `SELECT j.*, c.display_name AS company_name FROM platform.jobs j LEFT JOIN platform.companies() c ON c.id = j.tenant_id
        WHERE j.status IN ('waiting', 'running', 'failed') ORDER BY (j.status = 'failed') DESC, j.updated_at DESC LIMIT 200`,
    );
    return {
      types: [...types.entries()].map(([type, byStatus]) => ({ type, ...byStatus })),
      items: rows.map((row) => this.view(row)),
    };
  }

  /**
   * A failed (or cancelled) job runs again from its first try. `audit` runs in the same transaction
   * (M19 fix round 1): the change and its audit entry are kept together or not at all.
   */
  async retry(id: string, audit?: JobAudit): Promise<JobView> {
    return this.change(id, ['failed', 'cancelled'], 'job_not_failed',
      `UPDATE platform.jobs SET status = 'waiting', attempts = 0, run_at = now(), finished_at = NULL, updated_at = now() WHERE id = $1 AND status = $2 RETURNING *`, audit);
  }

  /** A failed or waiting job is cancelled (it will not run); `audit` as for retry. */
  async cancel(id: string, audit?: JobAudit): Promise<JobView> {
    return this.change(id, ['failed', 'waiting'], 'job_not_cancellable',
      `UPDATE platform.jobs SET status = 'cancelled', finished_at = now(), updated_at = now() WHERE id = $1 AND status = $2 RETURNING *`, audit);
  }

  private async change(id: string, from: JobStatus[], refused: 'job_not_failed' | 'job_not_cancellable', sql: string, audit?: JobAudit): Promise<JobView> {
    if (!UUID.test(id)) throw ApiError.notFound();
    const client = await this.database.pool.connect();
    try {
      await client.query('BEGIN');
      const current = await client.query<JobRow>('SELECT * FROM platform.jobs WHERE id = $1 FOR UPDATE', [id]);
      if (!current.rows[0]) throw ApiError.notFound();
      if (!from.includes(current.rows[0].status)) throw new ApiError(409, refused);
      const { rows } = await client.query<JobRow>(sql, [id, current.rows[0].status]);
      const view = this.view(rows[0]!);
      if (audit) await audit(client, view);
      await client.query('COMMIT');
      return view;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  private view(row: JobRow & { company_name?: string | null }): JobView {
    return {
      id: row.id,
      type: row.type,
      companyId: row.tenant_id,
      companyName: row.company_name ?? null,
      status: row.status,
      runAt: row.run_at.toISOString(),
      attempts: row.attempts,
      maxAttempts: row.max_attempts,
      lastError: row.last_error,
      createdAt: row.created_at.toISOString(),
      finishedAt: row.finished_at?.toISOString() ?? null,
    };
  }
}
