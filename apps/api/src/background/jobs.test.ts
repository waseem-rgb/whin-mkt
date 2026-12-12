// M19-02: the durable job queue: idempotency, safe claiming, retries with back-off, Failed with
// the error kept, and the company scope.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../config.js';
import { Database } from '../database/database.js';
import { asAdmin } from '../../test/test-app.js';
import { DESERT_BLOOM_ID, LOTUS_ID } from '../../test/sample-data.js';
import { backoffMs, registerJobHandler } from './jobs.js';
import { JobsService } from './jobs.service.js';

const seen: { payload: Record<string, unknown>; tenant: string | null; attempt: number }[] = [];
let failUntil = 0;

registerJobHandler({
  type: 'test.echo',
  run: async (payload, context) => {
    const tenant = (await context.client.query<{ t: string }>(`SELECT current_setting('app.tenant_id', true) AS t`)).rows[0]?.t ?? null;
    seen.push({ payload, tenant: tenant || null, attempt: context.attempt });
    if (context.attempt <= failUntil) throw new Error(`try ${context.attempt} failed\nstack`);
  },
});

let duringRun: (() => Promise<void>) | null = null;
registerJobHandler({
  type: 'test.hook',
  run: async (payload) => {
    seen.push({ payload, tenant: null, attempt: 0 });
    const hook = duringRun;
    duringRun = null;
    if (hook) await hook();
  },
});

describe('job queue (M19-02)', () => {
  const database = new Database(loadConfig());
  const one = new JobsService(database);
  const other = new JobsService(database);

  beforeEach(async () => {
    seen.length = 0;
    failUntil = 0;
    duringRun = null;
    await asAdmin((db) => db.query(`DELETE FROM platform.jobs WHERE type LIKE 'test.%'`));
    // Jobs left waiting by earlier test files (which have finished) would be claimed by runDue() here
    // and make its counts depend on file order.
    await asAdmin((db) => db.query(`DELETE FROM platform.jobs WHERE type NOT LIKE 'test.%' AND status IN ('waiting', 'running')`));
  });
  afterAll(async () => {
    await asAdmin((db) => db.query(`DELETE FROM platform.jobs WHERE type LIKE 'test.%'`));
    await database.pool.end();
  });

  it('an idempotency key is accepted once: the second enqueue returns the first job and nothing runs twice', async () => {
    const first = await one.enqueue({ type: 'test.echo', payload: { n: 1 }, idempotencyKey: 'test-key-1' });
    const again = await one.enqueue({ type: 'test.echo', payload: { n: 2 }, idempotencyKey: 'test-key-1' });
    expect(first.created).toBe(true);
    expect(again).toEqual({ id: first.id, created: false });
    await one.runDue();
    await one.runDue();
    expect(seen.map((item) => item.payload)).toEqual([{ n: 1 }]);
  });

  it('waits for its run-at time', async () => {
    const later = new Date(Date.now() + 60 * 60_000);
    await one.enqueue({ type: 'test.echo', runAt: later });
    expect(await one.runDue()).toBe(0);
    expect(await one.runDue(new Date(later.getTime() + 1000))).toBe(1);
  });

  it('two workers claiming at once never run the same job', async () => {
    for (let n = 0; n < 30; n++) await one.enqueue({ type: 'test.echo', payload: { n } });
    const [a, b] = await Promise.all([one.runDue(undefined, 20), other.runDue(undefined, 20)]);
    expect(a + b).toBe(30);
    expect(new Set(seen.map((item) => item.payload.n)).size).toBe(30);
    expect(seen).toHaveLength(30);
  });

  it('retries with back-off, then Failed after the last try with the error kept', async () => {
    expect([backoffMs(1), backoffMs(2), backoffMs(3), backoffMs(20)]).toEqual([30_000, 60_000, 120_000, 3_600_000]);
    failUntil = 99;
    let now = new Date();
    const { id } = await one.enqueue({ type: 'test.echo', maxAttempts: 3, runAt: new Date(now.getTime() - 60_000) });
    await one.runDue(now);
    let [row] = (await asAdmin((db) => db.query('SELECT * FROM platform.jobs WHERE id = $1', [id]))).rows;
    expect(row).toMatchObject({ status: 'waiting', attempts: 1, last_error: 'try 1 failed' });
    expect(row.run_at.getTime() - now.getTime()).toBe(30_000);
    expect(await one.runDue(now)).toBe(0);
    now = new Date(now.getTime() + 31_000);
    await one.runDue(now);
    now = new Date(now.getTime() + 61_000);
    await one.runDue(now);
    [row] = (await asAdmin((db) => db.query('SELECT * FROM platform.jobs WHERE id = $1', [id]))).rows;
    expect(row).toMatchObject({ status: 'failed', attempts: 3, last_error: 'try 3 failed' });
    expect(await one.runDue(new Date(now.getTime() + 3_600_000))).toBe(0);

    // A platform admin tries it again: it starts from the first try.
    failUntil = 0;
    expect(await one.retry(id)).toMatchObject({ status: 'waiting', attempts: 0 });
    await one.runDue(new Date(Date.now() + 1000));
    [row] = (await asAdmin((db) => db.query('SELECT * FROM platform.jobs WHERE id = $1', [id]))).rows;
    expect(row.status).toBe('done');
    await expect(one.retry(id)).rejects.toMatchObject({ code: 'job_not_failed' });
  });

  it('a job of an unknown type fails at once; a cancelled job never runs', async () => {
    const { id } = await one.enqueue({ type: 'test.nobody' });
    await one.runDue();
    const [row] = (await asAdmin((db) => db.query('SELECT status, last_error FROM platform.jobs WHERE id = $1', [id]))).rows;
    expect(row).toEqual({ status: 'failed', last_error: 'No handler for job type test.nobody' });
    const waiting = await one.enqueue({ type: 'test.echo', runAt: new Date(Date.now() + 60_000) });
    expect(await one.cancel(waiting.id)).toMatchObject({ status: 'cancelled' });
    expect(await one.runDue(new Date(Date.now() + 120_000))).toBe(0);
  });

  it('a job of a process that stopped is picked up again once its lock runs out', async () => {
    const { id } = await one.enqueue({ type: 'test.echo' });
    await asAdmin((db) => db.query(`UPDATE platform.jobs SET status = 'running', attempts = 1, locked_by = 'gone:1', locked_until = now() - interval '1 second' WHERE id = $1`, [id]));
    expect(await other.runDue()).toBe(1);
    expect(seen[0]?.attempt).toBe(2);
  });

  it('runs in its own company scope', async () => {
    await one.enqueue({ type: 'test.echo', tenantId: LOTUS_ID, payload: { c: 'lotus' } });
    await one.enqueue({ type: 'test.echo', tenantId: DESERT_BLOOM_ID, payload: { c: 'desert' } });
    await one.enqueue({ type: 'test.echo', payload: { c: 'site' } });
    await one.runDue();
    const byPayload = Object.fromEntries(seen.map((item) => [item.payload.c, item.tenant]));
    expect(byPayload).toEqual({ lotus: LOTUS_ID, desert: DESERT_BLOOM_ID, site: null });
  });

  // ------------------------------------------------------------ M19 fix round 1

  const statusOf = async (id: string) => (await asAdmin((db) => db.query('SELECT * FROM platform.jobs WHERE id = $1', [id]))).rows[0];

  it('fix 4: a job whose process stopped during its last try is Failed, not run again', async () => {
    const { id } = await one.enqueue({ type: 'test.echo', maxAttempts: 2 });
    await asAdmin((db) => db.query(`UPDATE platform.jobs SET status = 'running', attempts = 2, locked_by = 'gone:1', locked_until = now() - interval '1 second' WHERE id = $1`, [id]));
    expect(await other.runDue()).toBe(0);
    expect(seen).toHaveLength(0);
    expect(await statusOf(id)).toMatchObject({ status: 'failed', attempts: 2, last_error: 'The worker stopped during the last try', locked_by: null });
  });

  it('fix 5: small batches; a job another worker took over while this batch ran is not run a second time', async () => {
    for (let n = 0; n < 7; n++) await one.enqueue({ type: 'test.echo', payload: { n } });
    expect(await one.runDue()).toBe(5);
    expect(await one.runDue()).toBe(2);
    seen.length = 0;

    const first = await one.enqueue({ type: 'test.hook', payload: { n: 'a' }, runAt: new Date(Date.now() - 2_000) });
    const second = await one.enqueue({ type: 'test.hook', payload: { n: 'b' }, runAt: new Date(Date.now() - 1_000) });
    // While "a" runs, "b" (claimed in the same batch) looks abandoned and the other worker takes it.
    duringRun = async () => {
      await asAdmin((db) => db.query(`UPDATE platform.jobs SET locked_until = now() - interval '1 second' WHERE id = $1`, [second.id]));
      expect(await other.runDue()).toBe(1);
    };
    expect(await one.runDue()).toBe(1);
    expect(seen.map((item) => item.payload.n)).toEqual(['a', 'b']);
    expect(await statusOf(first.id)).toMatchObject({ status: 'done', attempts: 1 });
    expect(await statusOf(second.id)).toMatchObject({ status: 'done', attempts: 2 });
  });

  it('fix 5: the locks of a running batch are renewed', async () => {
    const { id } = await one.enqueue({ type: 'test.echo' });
    await asAdmin((db) => db.query(`UPDATE platform.jobs SET status = 'running', locked_by = $2, locked_until = now() + interval '5 seconds' WHERE id = $1`, [id, (one as unknown as { owner: string }).owner]));
    await (one as unknown as { renewLocks(ids: string[], at: Date | null): Promise<void> }).renewLocks([id], null);
    const row = await statusOf(id);
    expect(row.locked_until.getTime() - Date.now()).toBeGreaterThan(9 * 60_000);
  });

  it('fix 1: on stop the job in progress finishes and the claimed jobs not started go back to waiting', async () => {
    const stopping = new JobsService(database);
    const ids: string[] = [];
    for (let n = 0; n < 3; n++) ids.push((await stopping.enqueue({ type: 'test.hook', payload: { n }, runAt: new Date(Date.now() - 3_000 + n) })).id);
    duringRun = async () => stopping.stop();
    expect(await stopping.runDue()).toBe(1);
    expect(await statusOf(ids[0]!)).toMatchObject({ status: 'done' });
    for (const id of ids.slice(1)) expect(await statusOf(id)).toMatchObject({ status: 'waiting', attempts: 0, locked_by: null, locked_until: null });
    expect(await stopping.runDue()).toBe(0);
    // Another worker runs them.
    expect(await other.runDue()).toBe(2);
  });

  it('fix 6: an idempotency key is unique per company (site-wide jobs share one key space)', async () => {
    const lotus = await one.enqueue({ type: 'test.echo', tenantId: LOTUS_ID, idempotencyKey: 'test-shared-key' });
    const desert = await one.enqueue({ type: 'test.echo', tenantId: DESERT_BLOOM_ID, idempotencyKey: 'test-shared-key' });
    expect(lotus.created && desert.created).toBe(true);
    expect(lotus.id).not.toBe(desert.id);
    expect(await one.enqueue({ type: 'test.echo', tenantId: LOTUS_ID, idempotencyKey: 'test-shared-key' })).toEqual({ id: lotus.id, created: false });
    const site = await one.enqueue({ type: 'test.echo', idempotencyKey: 'test-shared-key' });
    expect(site.created).toBe(true);
    expect(await one.enqueue({ type: 'test.echo', idempotencyKey: 'test-shared-key' })).toEqual({ id: site.id, created: false });
    // Jobs without a key are never held back.
    const a = await one.enqueue({ type: 'test.echo', tenantId: LOTUS_ID });
    const b = await one.enqueue({ type: 'test.echo', tenantId: LOTUS_ID });
    expect(a.created && b.created && a.id !== b.id).toBe(true);
  });

  it('fix 6: when the job holding the key is removed between the insert and the read, the job is added again', async () => {
    const answers = [{ rows: [] }, { rows: [] }, { rows: [{ id: 'new-id' }] }];
    const calls: string[] = [];
    const client = { query: async (sql: string) => (calls.push(sql.trim().split(/\s+/)[0]!), answers.shift()) } as never;
    expect(await one.enqueue({ type: 'test.echo', idempotencyKey: 'k' }, client)).toEqual({ id: 'new-id', created: true });
    expect(calls).toEqual(['INSERT', 'SELECT', 'INSERT']);
  });

  it('fix 12: retry and cancel write their audit entry in the same transaction (a failed entry undoes the change)', async () => {
    const { id } = await one.enqueue({ type: 'test.echo', runAt: new Date(Date.now() + 60_000) });
    await expect(one.cancel(id, async () => { throw new Error('audit down'); })).rejects.toThrow('audit down');
    expect((await statusOf(id)).status).toBe('waiting');
    let audited: string | null = null;
    const cancelled = await one.cancel(id, async (client, job) => {
      // Inside the transaction the change is already visible.
      audited = (await client.query<{ status: string }>('SELECT status FROM platform.jobs WHERE id = $1', [job.id])).rows[0]!.status;
    });
    expect(cancelled.status).toBe('cancelled');
    expect(audited).toBe('cancelled');
    await expect(one.cancel(id)).rejects.toMatchObject({ code: 'job_not_cancellable' });
  });
});
