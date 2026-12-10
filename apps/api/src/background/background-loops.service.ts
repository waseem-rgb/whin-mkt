import { hostname } from 'node:os';
import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { Database } from '../database/database.js';
import { type Loop, leaseMsOf, registeredLoops, runsBackground } from './loops.js';

const STOP_WAIT_MS = 30_000;
/** A loop that runs more often than once a minute is overdue only after a minute (or its lease) without a start. */
const OVERDUE_FLOOR_MS = 60_000;
/** A concurrent loop (the job queue) busy with a long run says so this often. */
const SHARED_MARK_EVERY_MS = 15_000;
const HEARTBEAT_EVERY_MS = 10_000;
/** The job queue's loop: it runs every second, so a worker that is alive started it within a minute. */
const JOBS_LOOP = 'jobs.run';
const JOBS_FRESH_SECONDS = 60;

export type LoopHealth = {
  name: string;
  everyMs: number;
  once: boolean;
  lastStartedAt: string | null;
  lastFinishedAt: string | null;
  lastOk: boolean | null;
  lastError: string | null;
  lastDurationMs: number | null;
  lastHost: string | null;
  runs: number;
  failures: number;
  running: boolean;
  /**
   * Not started for 3 intervals (or never started), and not running now. For a loop that runs more
   * often than once a minute: not started for max(3 intervals, 1 minute, its lease).
   */
  overdue: boolean;
};

/** M19-05: what /health/worker answers (counts only, nothing about companies). */
export type WorkerStatus = {
  status: 'ok' | 'stale';
  loops: number;
  overdue: number;
  jobsLastRunSecondsAgo: number | null;
};

/** Starts the registered loops in a process that runs background work, and records each run. */
@Injectable()
export class BackgroundLoopsService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('Background');
  private readonly owner = `${hostname()}:${process.pid}:${randomBytes(3).toString('hex')}`;
  private readonly timers: NodeJS.Timeout[] = [];
  private readonly running = new Map<string, Promise<void>>();
  private stopping = false;
  private started = false;
  private leased = false;
  private lastBeat = 0;

  constructor(@Inject(Database) private readonly database: Database) {}

  async onApplicationBootstrap(): Promise<void> {
    if (!runsBackground()) return;
    this.started = true;
    const loops = registeredLoops();
    // Every loop gets its row now, so one that never starts is seen as overdue.
    await this.database.pool
      .query(
        `INSERT INTO platform.loops (name, every_ms) SELECT * FROM unnest($1::text[], $2::int[])
           ON CONFLICT (name) DO UPDATE SET every_ms = EXCLUDED.every_ms, updated_at = CASE WHEN platform.loops.last_started_at IS NULL THEN now() ELSE platform.loops.updated_at END`,
        [loops.map((loop) => loop.name), loops.map((loop) => loop.everyMs)],
      )
      .catch((error: Error) => this.logger.warn(`Could not record the loops: ${error.message.split('\n')[0]}`));
    for (const loop of loops) {
      const first = setTimeout(() => this.tick(loop), loop.firstAfterMs ?? Math.min(loop.everyMs, 60_000));
      first.unref();
      this.timers.push(first);
      if (!loop.once) {
        const every = setInterval(() => this.tick(loop), loop.everyMs);
        every.unref();
        this.timers.push(every);
      }
    }
    this.logger.log(`${loops.length} background loops started (${this.owner})`);
  }

  /**
   * SIGTERM / SIGINT (M19 fix round 1). Runs in onModuleDestroy; the database pool closes later, in
   * onApplicationShutdown, so the runs can still record their results.
   */
  async onModuleDestroy(): Promise<void> {
    await this.stop();
  }

  /**
   * Stops starting runs, asks the loops to finish their current item (the job queue puts the jobs
   * it claimed but did not start back to waiting), waits up to 30 s for the runs in progress, then
   * gives back every lease this process holds so another worker takes over at once.
   */
  async stop(waitMs = STOP_WAIT_MS): Promise<void> {
    if (this.stopping) return;
    this.stopping = true;
    for (const timer of this.timers) clearTimeout(timer);
    if (this.started) for (const loop of registeredLoops()) loop.stop?.();
    const pending = [...this.running.values()];
    if (pending.length) await Promise.race([Promise.allSettled(pending), new Promise((resolve) => setTimeout(resolve, waitMs).unref())]);
    if (!this.started && !this.leased) return;
    await this.database.pool
      .query('UPDATE platform.loops SET lease_owner = NULL, lease_until = NULL, updated_at = now() WHERE lease_owner = $1', [this.owner])
      .catch((error: Error) => this.logger.warn(`Could not give back the leases: ${error.message.split('\n')[0]}`));
  }

  private tick(loop: Loop): void {
    if (this.stopping || this.running.has(loop.name)) return;
    const run: Promise<void> = this.runOnce(loop)
      .then(() => this.beat())
      .catch((error: Error) => this.logger.warn(`Loop ${loop.name} could not run: ${error.message.split('\n')[0]}`))
      .finally(() => this.running.delete(loop.name));
    this.running.set(loop.name, run);
  }

  /**
   * M19-05: touches WORKER_HEARTBEAT_FILE (at most every 10 s) after a run, busy or not, so the
   * container's health check sees that this worker's loops keep turning.
   */
  async beat(file = process.env.WORKER_HEARTBEAT_FILE, now = Date.now()): Promise<void> {
    if (!file || now - this.lastBeat < HEARTBEAT_EVERY_MS) return;
    this.lastBeat = now;
    await writeFile(file, new Date(now).toISOString()).catch((error: Error) => this.logger.warn(`Could not write the heartbeat: ${error.message}`));
  }

  /** Takes the lease, runs the work, records the result. Exported for tests. */
  async runOnce(loop: Loop): Promise<'ran' | 'busy'> {
    const pool = this.database.pool;
    await pool.query(`INSERT INTO platform.loops (name, every_ms) VALUES ($1, $2) ON CONFLICT (name) DO UPDATE SET every_ms = EXCLUDED.every_ms`, [loop.name, loop.everyMs]);
    if (loop.concurrent) return this.runShared(loop);
    const leaseMs = leaseMsOf(loop);
    const leased = await pool.query(
      `UPDATE platform.loops SET lease_owner = $2, lease_until = now() + make_interval(secs => $3::double precision / 1000), last_started_at = now(), last_host = $4, updated_at = now()
        WHERE name = $1 AND (lease_until IS NULL OR lease_until < now() OR lease_owner = $2) RETURNING name`,
      [loop.name, this.owner, leaseMs, hostname()],
    );
    if (!leased.rowCount) return 'busy';
    this.leased = true;
    const started = Date.now();
    // M19 fix round 1: a long run keeps its lease (renewed every third of it), so a second worker
    // never takes the loop over while this one is still running it.
    const renew = setInterval(() => void this.renewLease(loop.name, leaseMs), Math.max(1_000, Math.floor(leaseMs / 3)));
    renew.unref();
    let error: string | null = null;
    try {
      await loop.run();
    } catch (failure) {
      error = ((failure as Error)?.message ?? String(failure)).split('\n')[0]!.slice(0, 500);
      this.logger.warn(`Loop ${loop.name} failed: ${error}`);
    } finally {
      clearInterval(renew);
    }
    await pool.query(
      `UPDATE platform.loops SET lease_owner = NULL, lease_until = NULL, last_finished_at = now(), last_ok = $3, last_error = CASE WHEN $3 THEN last_error ELSE $4 END,
              last_duration_ms = $5, runs = runs + 1, failures = failures + CASE WHEN $3 THEN 0 ELSE 1 END, updated_at = now()
        WHERE name = $1 AND lease_owner = $2`,
      [loop.name, this.owner, error === null, error, Date.now() - started],
    );
    return 'ran';
  }

  /** Pushes this process's lease on a loop forward (only while it still holds it). Exported for tests. */
  async renewLease(name: string, leaseMs: number): Promise<boolean> {
    const { rowCount } = await this.database.pool
      .query(`UPDATE platform.loops SET lease_until = now() + make_interval(secs => $3::double precision / 1000) WHERE name = $1 AND lease_owner = $2`, [name, this.owner, leaseMs])
      .catch((error: Error) => {
        this.logger.warn(`Could not renew the lease of ${name}: ${error.message.split('\n')[0]}`);
        return { rowCount: 0 };
      });
    return !!rowCount;
  }

  /**
   * A concurrent loop: no lease; the run is recorded as the last one. A long run (a slow job) marks
   * the loop as running (lease_until a minute ahead, renewed every 15 s), so health does not count it
   * as overdue; it never stops another process from running the loop.
   */
  private async runShared(loop: Loop): Promise<'ran'> {
    const started = Date.now();
    await this.database.pool.query('UPDATE platform.loops SET last_started_at = now(), last_host = $2, updated_at = now() WHERE name = $1', [loop.name, hostname()]);
    const mark = setInterval(() => {
      this.leased = true;
      void this.database.pool
        .query(`UPDATE platform.loops SET lease_owner = $2, lease_until = now() + interval '60 seconds' WHERE name = $1`, [loop.name, this.owner])
        .catch(() => undefined);
    }, SHARED_MARK_EVERY_MS);
    mark.unref();
    let error: string | null = null;
    try {
      await loop.run();
    } catch (failure) {
      error = ((failure as Error)?.message ?? String(failure)).split('\n')[0]!.slice(0, 500);
      this.logger.warn(`Loop ${loop.name} failed: ${error}`);
    } finally {
      clearInterval(mark);
    }
    await this.database.pool.query(
      `UPDATE platform.loops SET last_finished_at = now(), last_ok = $2, last_error = CASE WHEN $2 THEN last_error ELSE $3 END, last_duration_ms = $4,
              runs = runs + 1, failures = failures + CASE WHEN $2 THEN 0 ELSE 1 END,
              lease_until = CASE WHEN lease_owner = $5 THEN NULL ELSE lease_until END, lease_owner = CASE WHEN lease_owner = $5 THEN NULL ELSE lease_owner END,
              updated_at = now() WHERE name = $1`,
      [loop.name, error === null, error, Date.now() - started, this.owner],
    );
    return 'ran';
  }

  /** Every loop's last run, for platform admins. */
  async health(now = new Date()): Promise<LoopHealth[]> {
    const { rows } = await this.database.pool.query<{
      name: string; every_ms: number; lease_until: Date | null; last_started_at: Date | null; last_finished_at: Date | null; last_ok: boolean | null;
      last_error: string | null; last_duration_ms: number | null; last_host: string | null; runs: string; failures: string; updated_at: Date;
    }>('SELECT * FROM platform.loops ORDER BY name');
    const registered = new Map(registeredLoops().map((loop) => [loop.name, loop]));
    const items: LoopHealth[] = rows.map((row) => {
      const loop = registered.get(row.name);
      const running = !!row.lease_until && row.lease_until > now;
      // M19 fix round 1: a loop busy under a lease it still holds is not overdue; a fast loop gets
      // at least a minute (or its lease) before it counts as overdue.
      const limit = row.every_ms < OVERDUE_FLOOR_MS ? Math.max(3 * row.every_ms, OVERDUE_FLOOR_MS, leaseMsOf({ everyMs: row.every_ms, leaseMs: loop?.leaseMs })) : 3 * row.every_ms;
      return {
        name: row.name,
        everyMs: row.every_ms,
        once: registered.get(row.name)?.once === true,
        lastStartedAt: row.last_started_at?.toISOString() ?? null,
        lastFinishedAt: row.last_finished_at?.toISOString() ?? null,
        lastOk: row.last_ok,
        lastError: row.last_error,
        lastDurationMs: row.last_duration_ms,
        lastHost: row.last_host,
        runs: Number(row.runs),
        failures: Number(row.failures),
        running,
        // A one-off loop is never overdue once it has run.
        overdue: running
          ? false
          : !row.last_started_at
            ? now.getTime() - row.updated_at.getTime() > limit
            : loop?.once === true
              ? false
              : now.getTime() - row.last_started_at.getTime() > limit,
      };
    });
    // Loops this code base has but that never ran anywhere yet (e.g. no worker is running).
    for (const loop of registered.values()) {
      if (rows.some((row) => row.name === loop.name)) continue;
      items.push({ name: loop.name, everyMs: loop.everyMs, once: loop.once === true, lastStartedAt: null, lastFinishedAt: null, lastOk: null, lastError: null, lastDurationMs: null, lastHost: null, runs: 0, failures: 0, running: false, overdue: true });
    }
    return items.sort((a, b) => a.name.localeCompare(b.name));
  }

  /**
   * M19-05: the workers as a whole: ok when no loop of this code base is overdue and the job loop
   * started within the last minute (or is busy with a long job). Rows of loops this code no longer has are left out.
   */
  async workerStatus(now = new Date()): Promise<WorkerStatus> {
    const registered = new Set(registeredLoops().map((loop) => loop.name));
    const items = (await this.health(now)).filter((item) => registered.has(item.name));
    const jobs = items.find((item) => item.name === JOBS_LOOP);
    const ago = jobs?.lastStartedAt ? Math.max(0, Math.round((now.getTime() - Date.parse(jobs.lastStartedAt)) / 1000)) : null;
    const overdue = items.filter((item) => item.overdue).length;
    const jobsFresh = (ago !== null && ago <= JOBS_FRESH_SECONDS) || jobs?.running === true;
    return { status: overdue === 0 && jobsFresh ? 'ok' : 'stale', loops: items.length, overdue, jobsLastRunSecondsAgo: ago };
  }
}
