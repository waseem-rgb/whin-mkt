// M28-02 through the API: the mix model as a background job on the M19 queue (queued → done), the
// practice data, the company's weekly series, the weekly loop, one run at a time, permissions and audit.
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AGENCY, LOTUS_ID, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { JobsService } from '../../background/jobs.service.js';
import { Database } from '../../database/database.js';
import { MMM_JOB, MmmService, mondayOf } from './mmm.service.js';

describe('M28-02 marketing mix model', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  const spend: string[] = [];
  const buyers: string[] = [];

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    // Runs (and their waiting jobs) left by other test files, e.g. the roles test calling every route.
    await asAdmin(async (client) => {
      await client.query(`DELETE FROM platform.jobs WHERE type = $1 AND status = 'waiting'`, [MMM_JOB]);
      await client.query(`DELETE FROM attribution.mmm_runs WHERE tenant_id = $1`, [LOTUS_ID]);
    });
  }, 60_000);

  afterAll(async () => {
    await asAdmin(async (client) => {
      await client.query('DELETE FROM spend.entries WHERE id = ANY($1::uuid[])', [spend]);
      // Timeline events are append-only: the buyer is archived, their events stay.
      await client.query(`UPDATE contacts.contacts SET status = 'archived' WHERE id = ANY($1::uuid[])`, [buyers]);
      await client.query(`DELETE FROM attribution.mmm_runs WHERE tenant_id = $1`, [LOTUS_ID]);
    });
    await app?.close();
  });

  const runJobs = () => app.get(JobsService).runDue(undefined, 10, [MMM_JOB]);

  it('queues a practice run, the job fits it, and the page gets every estimate with its interval', async () => {
    const queued = (await owner.post('/v1/attribution/mmm/runs').send({ source: 'practice' }).expect(202)).body;
    expect(queued).toMatchObject({ source: 'practice', trigger: 'manual', status: 'queued', currency: 'INR' });
    // One run at a time per source.
    const busy = await owner.post('/v1/attribution/mmm/runs').send({ source: 'practice' }).expect(409);
    expect(busy.body.error.code).toBe('mmm_run_busy');
    // Anyone who may see the mix model may run it (analytics:view + budget:view; no plan:edit):
    // the Viewer gets past the permission check to the same one-at-a-time rule.
    expect((await viewer.post('/v1/attribution/mmm/runs').send({ source: 'practice' }).expect(409)).body.error.code).toBe('mmm_run_busy');
    expect(await runJobs()).toBe(1);
    const overview = (await viewer.get('/v1/attribution/mmm').expect(200)).body;
    expect(overview.canRun).toBe(true);
    const run = overview.latest.practice;
    expect(run).toMatchObject({ id: queued.id, status: 'done' });
    expect(run.result.weeks).toBe(104);
    expect(run.result.channels.map((channel: { key: string }) => channel.key)).toEqual(['email', 'paid_search', 'paid_social']);
    for (const channel of run.result.channels) {
      expect(channel.roi.low).toBeLessThanOrEqual(channel.roi.mean);
      expect(channel.roi.mean).toBeLessThanOrEqual(channel.roi.high);
      expect(channel.curve).toHaveLength(11);
    }
    expect(run.result.samples).toBeUndefined();
    expect((await owner.get(`/v1/attribution/mmm/runs/${queued.id}`).expect(200)).body.result.fit.r2).toBeGreaterThan(0.8);
    const audit = await asAdmin((client) => client.query(`SELECT action, after FROM audit.entries WHERE tenant_id = $1 AND record_type = 'mmm_run' AND record_id = $2`, [LOTUS_ID, queued.id]));
    expect(audit.rows).toEqual([{ action: 'create', after: { source: 'practice', trigger: 'manual' } }]);
  });

  it('builds the company series from ad platform days, spend entries, won deals and purchases (company currency, weekly)', async () => {
    const service = app.get(MmmService);
    const at = new Date();
    const read = () => app.get(Database).inTenant(LOTUS_ID, (client) => service.companySeries(client, at));
    const before = await read();
    const today = before.weeks[before.weeks.length - 1]!;
    const day = new Date(new Date(`${today}T00:00:00Z`).getTime() - 14 * 86_400_000 + 2 * 86_400_000).toISOString().slice(0, 10);
    await asAdmin(async (client) => {
      spend.push((await client.query(`INSERT INTO spend.entries (tenant_id, entry_date, amount, currency, vendor, status, channel) VALUES ($1, $2, 12345, 'INR', 'M28 mix test', 'actual', 'events') RETURNING id`, [LOTUS_ID, day])).rows[0].id);
      // Another currency and a committed entry never count.
      spend.push((await client.query(`INSERT INTO spend.entries (tenant_id, entry_date, amount, currency, vendor, status, channel) VALUES ($1, $2, 999, 'AED', 'M28 mix test', 'actual', 'events') RETURNING id`, [LOTUS_ID, day])).rows[0].id);
      spend.push((await client.query(`INSERT INTO spend.entries (tenant_id, entry_date, amount, currency, vendor, status, channel) VALUES ($1, $2, 777, 'INR', 'M28 mix test', 'committed', 'events') RETURNING id`, [LOTUS_ID, day])).rows[0].id);
    });
    // Purchases count net of refunds (the same week: 5,000 bought, 1,200 refunded).
    const buyer = await asAdmin(async (client) => {
      const id = (await client.query<{ id: string }>(`INSERT INTO contacts.contacts (tenant_id, display_name, email, source, brand_ids) VALUES ($1, 'M28 mix buyer', $2, 'test', ARRAY[(SELECT id FROM tenant.brands WHERE tenant_id = $1 ORDER BY created_at LIMIT 1)]) RETURNING id`, [LOTUS_ID, `mix-${Date.now()}@m28-test.example`])).rows[0]!.id;
      await client.query(`INSERT INTO contacts.events (tenant_id, contact_id, type, occurred_at, channel, summary, source, amount, currency) VALUES ($1, $2, 'purchase', $3, 'web', '{}', 'test', 5000, 'INR'), ($1, $2, 'purchase_refunded', $3, 'web', '{}', 'test', 1200, 'INR')`, [LOTUS_ID, id, `${day}T12:00:00Z`]);
      return id;
    });
    buyers.push(buyer);
    const after = await read();
    const week = after.weeks.indexOf(mondayOf(day));
    expect(after.revenue[week]! - before.revenue[before.weeks.indexOf(mondayOf(day))]!).toBeCloseTo(3800, 2);
    expect(week).toBeGreaterThanOrEqual(0);
    const events = (series: typeof after) => series.channels.find((channel) => channel.key === 'events')?.spend[series.weeks.indexOf(mondayOf(day))] ?? 0;
    expect(events(after) - events(before)).toBe(12345);
    // Weeks are consecutive Mondays.
    for (let i = 1; i < after.weeks.length; i++) expect(new Date(`${after.weeks[i]}T00:00:00Z`).getTime() - new Date(`${after.weeks[i - 1]}T00:00:00Z`).getTime()).toBe(7 * 86_400_000);
    expect(after.weeks.length).toBeLessThanOrEqual(104);
  });

  it('a company run ends done or not enough data (saying what is missing); the weekly loop queues once a week', async () => {
    const queued = (await owner.post('/v1/attribution/mmm/runs').send({}).expect(202)).body;
    expect(queued.source).toBe('company');
    await runJobs();
    const run = (await owner.get(`/v1/attribution/mmm/runs/${queued.id}`).expect(200)).body;
    expect(['done', 'not_enough_data']).toContain(run.status);
    if (run.status === 'not_enough_data') expect(run.missing.length).toBeGreaterThan(0);
    const service = app.get(MmmService);
    // A company run was made today: nothing for Lotus now; eight days on, one weekly run.
    const lotusWeekly = async () => (await asAdmin((client) => client.query(`SELECT count(*)::int AS n FROM attribution.mmm_runs WHERE tenant_id = $1 AND trigger = 'weekly'`, [LOTUS_ID]))).rows[0].n;
    await service.enqueueWeekly(new Date());
    expect(await lotusWeekly()).toBe(0);
    await service.enqueueWeekly(new Date(Date.now() + 8 * 86_400_000));
    expect(await lotusWeekly()).toBe(1);
    await service.enqueueWeekly(new Date(Date.now() + 8 * 86_400_000));
    expect(await lotusWeekly()).toBe(1);
    await runJobs();
  });

  it('refuses a wrong source, people without budget access for every brand, and unknown runs', async () => {
    await owner.post('/v1/attribution/mmm/runs').send({ source: 'other' }).expect(400);
    await agency.get('/v1/attribution/mmm').expect(403);
    await agency.post('/v1/attribution/mmm/runs').send({ source: 'practice' }).expect(403);
    await owner.get('/v1/attribution/mmm/runs/00000000-0000-4000-8000-000000000000').expect(404);
    await owner.get('/v1/attribution/mmm/runs/not-an-id').expect(404);
  });
});
