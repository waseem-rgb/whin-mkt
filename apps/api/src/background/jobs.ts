// M19-02: job types. A module registers a handler per job type (like loops) and enqueues jobs
// through JobsService.enqueue; the worker's jobs.run loop claims due jobs and calls the handler.
import type pg from 'pg';

export type JobContext = {
  id: string;
  /** The company the job belongs to (null: a site-wide job). */
  tenantId: string | null;
  /** 1 on the first try. */
  attempt: number;
  /** In the company's scope (app.tenant_id set, one transaction) when the job has a company; the pool otherwise. */
  client: pg.PoolClient | pg.Pool;
};

export type JobHandler = {
  /** Lower-case dotted name, e.g. "email.retry-send". */
  type: string;
  /** Tries before the job is Failed (default 5). */
  maxAttempts?: number;
  run: (payload: Record<string, unknown>, context: JobContext) => Promise<unknown>;
};

const handlers = new Map<string, JobHandler>();

export const JOB_TYPE = /^[a-z][a-z0-9._-]{1,79}$/;

export function registerJobHandler(handler: JobHandler): void {
  if (!JOB_TYPE.test(handler.type)) throw new Error(`Bad job type: ${handler.type}`);
  handlers.set(handler.type, handler);
}

export function jobHandler(type: string): JobHandler | undefined {
  return handlers.get(type);
}

/** Wait before the next try: 30 s, 1, 2, 4… minutes, at most an hour. */
export function backoffMs(attempt: number): number {
  return Math.min(30_000 * 2 ** Math.max(0, attempt - 1), 60 * 60_000);
}
