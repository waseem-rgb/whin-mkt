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

type JobRow = {
  id: string; tenant_id: string | null; type: string; payload: Record<string, unknown>; idempotency_key: string | null; status: JobStatus;
  run_at: Date; attempts: number; max_attempts: number; last_error: string | null; created_at: Date; started_at: Date | null; finished_at: Date | null;
};

const CLAIM = 20;
const LOCK_MS = 10 * 60_000;
const KEEP_DONE_DAYS = 30;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** M19-02: the durable job queue (platform.jobs). */
@Injectable()
export class JobsService implements OnModuleInit {
  private readonly logger = new Logger('Jobs');
  private readonly owner = `${hostname()}:${process.pid}:${randomBytes(3).toString('hex')}`;

  constructor(@Inject(Database) private readonly database: Database) {}

  onModuleInit(): void {
    // Every worker claims jobs (no lease: SKIP LOCKED keeps them apart).
    registerLoop({ name: 'jobs.run', everyMs: 1_000, firstAfterMs: 3_000, concurrent: true, run: () => this.runDue() });
    // The hand test's demo job (pnpm --filter @whin-mkt/api jobs:demo): does nothing, or fails on purpose.
    registerJobHandler({
      type: 'platform.demo',
      run: async (payload) => {
        if (payload.fail === true) throw new Error('Demo job failed on purpose');
      },
    });
    registerLoop({ name: 'jobs.cleanup', everyMs: 60 * 60_000, firstAfterMs: 60_000, run: () => this.cleanUp() });
  }

  /** Adds a job (or returns the one already added with this idempotency key). */
  async enqueue(input: EnqueueInput, client: pg.PoolClient | pg.Pool = this.database.pool): Promise<{ id: string; created: boolean }> {
    if (!JOB_TYPE.test(input.type)) throw new Error(`Bad job type: ${input.type}`);
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO platform.jobs (tenant_id, type, payload, idempotency_key, run_at, max_attempts)
       VALUES ($1, $2, $3, $4, coalesce($5, now()), $6)
       ON CONFLICT (idempotency_key) DO NOTHING RETURNING id`,
      [input.tenantId ?? null, input.type, JSON.stringify(input.payload ?? {}), input.idempotencyKey ?? null, input.runAt ?? null, input.maxAttempts ?? jobHandler(input.type)?.maxAttempts ?? 5],
    );
    if (rows[0]) return { id: rows[0].id, created: true };
    const existing = await client.query<{ id: string }>('SELECT id FROM platform.jobs WHERE idempotency_key = $1', [input.idempotencyKey]);
    return { id: existing.rows[0]!.id, created: false };
  }

  /** Claims due jobs (and running ones whose process stopped) and runs them. Returns how many ran. */
  async runDue(at?: Date, limit = CLAIM): Promise<number> {
    // Without a clock from the caller (tests give one), the database's clock decides what is due.
    const { rows } = await this.database.pool.query<JobRow>(
      `UPDATE platform.jobs SET status = 'running', attempts = attempts + 1, locked_by = $1, locked_until = coalesce($2::timestamptz, now()) + make_interval(secs => $3::double precision / 1000),
              started_at = coalesce($2::timestamptz, now()), updated_at = now()
        WHERE id IN (SELECT id FROM platform.jobs
                      WHERE (status = 'waiting' AND run_at <= coalesce($2::timestamptz, now())) OR (status = 'running' AND locked_until < coalesce($2::timestamptz, now()))
                      ORDER BY run_at LIMIT $4 FOR UPDATE SKIP LOCKED)
        RETURNING *`,
      [this.owner, at ?? null, LOCK_MS, limit],
    );
    for (const job of rows) await this.runOne(job, at ?? null);
    return rows.length;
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

  /** A failed (or cancelled) job runs again from its first try. */
  async retry(id: string): Promise<ReturnType<JobsService['view']>> {
    const row = await this.row(id);
    if (row.status !== 'failed' && row.status !== 'cancelled') throw new ApiError(409, 'job_not_failed');
    const { rows } = await this.database.pool.query<JobRow>(
      `UPDATE platform.jobs SET status = 'waiting', attempts = 0, run_at = now(), finished_at = NULL, updated_at = now() WHERE id = $1 AND status = $2 RETURNING *`,
      [id, row.status],
    );
    if (!rows[0]) throw new ApiError(409, 'job_not_failed');
    return this.view(rows[0]);
  }

  /** A failed or waiting job is cancelled (it will not run). */
  async cancel(id: string): Promise<ReturnType<JobsService['view']>> {
    const row = await this.row(id);
    if (row.status !== 'failed' && row.status !== 'waiting') throw new ApiError(409, 'job_not_cancellable');
    const { rows } = await this.database.pool.query<JobRow>(
      `UPDATE platform.jobs SET status = 'cancelled', finished_at = now(), updated_at = now() WHERE id = $1 AND status = $2 RETURNING *`,
      [id, row.status],
    );
    if (!rows[0]) throw new ApiError(409, 'job_not_cancellable');
    return this.view(rows[0]);
  }

  private async row(id: string): Promise<JobRow> {
    if (!UUID.test(id)) throw ApiError.notFound();
    const { rows } = await this.database.pool.query<JobRow>('SELECT * FROM platform.jobs WHERE id = $1', [id]);
    if (!rows[0]) throw ApiError.notFound();
    return rows[0];
  }

  private view(row: JobRow & { company_name?: string | null }) {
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
