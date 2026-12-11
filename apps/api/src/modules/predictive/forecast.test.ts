// M24-04 through the API: the revenue forecast (method, months, this quarter and next with ranges,
// the 3-month holdout against the naive guess), its refusal, the hour cache cleared by a new fit,
// and the campaign forecast from past sends on the same channel (or its refusal); who may.
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LOTUS_ID, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { inCompany, type PredictPeople, seedBuyers } from '../../../test/predict-fixture.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import type { CompanyContext } from '../identity/session-context.js';
import { CacheService, MemoryStore } from '../../cache/cache.service.js';
import { ForecastService, MAX_SENDS } from './forecast.service.js';

const unique = () => Math.random().toString(36).slice(2, 8);
const DAY = 86_400_000;
const SAMPLE_SEND = 'e3a10000-0000-4000-8000-500000000001';

describe('Revenue forecast (M24-04)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let forecasts: ForecastService;
  let people: PredictPeople;
  const tag = unique();

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    forecasts = app.get(ForecastService);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    const brand = await asAdmin(async (client) => (await client.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE tenant_id = $1 AND name = 'Lotus Home'`, [LOTUS_ID])).rows[0]!.id);
    people = await seedBuyers(LOTUS_ID, brand, tag, { count: 150, seed: 41, currency: 'INR', spanDays: 900 });
    // Four past email sends, 40 to 160 days ago, each to 30 of the buyers.
    await asAdmin(async (client) => {
      for (let index = 0; index < 4; index += 1) {
        const at = new Date(Date.now() - (40 + index * 40) * DAY);
        const send = (
          await client.query<{ id: string }>(
            `INSERT INTO email.sends SELECT (jsonb_populate_record(NULL::email.sends, to_jsonb(s) || $2::jsonb)).* FROM email.sends s WHERE s.id = $1 RETURNING id`,
            [SAMPLE_SEND, JSON.stringify({ id: crypto.randomUUID(), brand_id: brand, campaign_id: null, name: `Forecast ${tag} ${index}`, status: 'sent', scheduled_at: at, started_at: at, finished_at: at, sample: false })],
          )
        ).rows[0]!.id;
        const to = people.ids.slice(index * 30, index * 30 + 30);
        await client.query(
          `INSERT INTO email.send_messages (tenant_id, send_id, brand_id, contact_id, email, status, due_at, sent_at)
           SELECT $1, $2, $3, c.id, coalesce(c.email, c.id || '@x.test'), 'sent', $5, $5 FROM contacts.contacts c WHERE c.id = ANY($4::uuid[])`,
          [LOTUS_ID, send, brand, to, at],
        );
      }
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it('forecasts monthly revenue with this quarter and next, an 80% range and the 3-month holdout', async () => {
    await owner.post('/v1/predictions/recompute').expect(200);
    const body = (await marketer.get('/v1/predictions/forecast').expect(200)).body;
    expect(body).toMatchObject({ currency: 'INR', outcome: 'fitted', refusal: null });
    expect(['holt', 'holt_winters']).toContain(body.method);
    expect(body.params.months).toBeGreaterThanOrEqual(24);
    expect(body.method).toBe('holt_winters');
    expect(body.months.length).toBeGreaterThan(0);
    expect(body.months.length).toBeLessThanOrEqual(24);
    expect(body.forecast).toHaveLength(6);
    const first = body.forecast[0];
    expect(first.month).toBe(new Date().toISOString().slice(0, 7));
    expect(Number(first.low)).toBeLessThanOrEqual(Number(first.value));
    expect(Number(first.high)).toBeGreaterThanOrEqual(Number(first.value));
    const quarter = body.quarters.this;
    expect(Number(quarter.total)).toBeCloseTo(Number(quarter.actual) + Number(quarter.rest), 1);
    expect(Number(quarter.low)).toBeLessThanOrEqual(Number(quarter.total));
    expect(body.quarters.next.quarter).toMatch(/^\d{4}-Q[1-4]$/);
    expect(body.holdout.months).toBe(3);
    expect(body.holdout.rows).toHaveLength(3);
    expect(typeof body.holdout.naiveMape).toBe('number');
  });

  it('refuses with too little history; the hour cache is cleared by a new fit', async () => {
    const refused = await forecasts.compute(LOTUS_ID, new Date('2000-06-15T00:00:00Z'));
    expect(refused).toMatchObject({ outcome: 'refused', refusal: { code: 'too_little_revenue_history', have: 0, need: 6 }, forecast: [], quarters: null, holdout: null });
    const before = (await owner.get('/v1/predictions/forecast').expect(200)).body;
    // A purchase today is not seen while the forecast is cached (when a cache is configured), and is after a recompute.
    await inCompany(LOTUS_ID, (client) => client.query(`INSERT INTO contacts.events (contact_id, type, occurred_at, source, amount, currency, summary) VALUES ($1, 'purchase', now(), 'store', 99999, 'INR', '{}'::jsonb)`, [people.ids[0]]));
    await owner.post('/v1/predictions/recompute').expect(200);
    const after = (await owner.get('/v1/predictions/forecast').expect(200)).body;
    expect(Number(after.thisMonthSoFar) - Number(before.thisMonthSoFar)).toBeCloseTo(99999, 0);
  });

  it('campaign forecast: audience × revenue per recipient of past sends on the channel, with a range and a check', async () => {
    const body = (await marketer.get('/v1/predictions/forecast/campaign').query({ channel: 'email', audience: 1000 }).expect(200)).body;
    expect(body).toMatchObject({ currency: 'INR', channel: 'email', audience: 1000, outcome: 'fitted', windowDays: 30 });
    expect(body.basis.sends).toBeGreaterThanOrEqual(4);
    expect(Number(body.revenue)).toBeCloseTo(body.basis.perRecipient * 1000, 0);
    expect(Number(body.low)).toBeLessThanOrEqual(Number(body.high));
    const segment = (await owner.post('/v1/lists').send({ name: `Forecast list ${tag}` }).expect(201)).body;
    await owner.post(`/v1/lists/${segment.id}/members`).send({ contactIds: people.ids.slice(0, 12) }).expect(200);
    const forList = (await marketer.get('/v1/predictions/forecast/campaign').query({ channel: 'email', segmentId: segment.id }).expect(200)).body;
    expect(forList).toMatchObject({ audience: 12, segmentName: `Forecast list ${tag}` });
    const company = { tenantId: LOTUS_ID, brandIds: null } as unknown as CompanyContext;
    const none = await forecasts.campaign(company, { channel: 'push', audience: '10' }, new Date('2000-06-15T00:00:00Z'));
    expect(none).toMatchObject({ outcome: 'refused', refusal: { code: 'too_few_past_sends', have: 0, need: 3 }, revenue: null });
    await marketer.get('/v1/predictions/forecast/campaign').query({ channel: 'fax', audience: 10 }).expect(400);
    await marketer.get('/v1/predictions/forecast/campaign').query({ channel: 'email', audience: 0 }).expect(400);
    await marketer.get('/v1/predictions/forecast/campaign').query({ channel: 'email', segmentId: crypto.randomUUID() }).expect(400);
  });

  it('who may: the revenue forecast needs scores:view; the campaign forecast campaigns:view', async () => {
    await viewer.get('/v1/predictions/forecast').expect(403);
    // Viewers may see campaigns.
    await viewer.get('/v1/predictions/forecast/campaign').query({ channel: 'email', audience: 10 }).expect(200);
  });

  /** Past email sends (finished `daysAgo` ago), each to one of our buyers. */
  const addSends = (count: number, daysAgo: number) =>
    asAdmin(async (client) => {
      const brand = (await client.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE tenant_id = $1 AND name = 'Lotus Home'`, [LOTUS_ID])).rows[0]!.id;
      const at = new Date(Date.now() - daysAgo * DAY);
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO email.sends SELECT (jsonb_populate_record(NULL::email.sends, to_jsonb(s) || jsonb_build_object('id', gen_random_uuid(), 'brand_id', $2::uuid, 'campaign_id', NULL, 'name', 'Bulk ' || g, 'status', 'sent', 'scheduled_at', $3::timestamptz, 'started_at', $3::timestamptz, 'finished_at', $3::timestamptz, 'sample', false))).*
           FROM email.sends s, generate_series(1, $4::int) g WHERE s.id = $1 RETURNING id`,
        [SAMPLE_SEND, brand, at, count],
      );
      await client.query(
        `INSERT INTO email.send_messages (tenant_id, send_id, brand_id, contact_id, email, status, due_at, sent_at)
         SELECT $1, u.id, $3, $4, 'bulk@x.test', 'sent', $5, $5 FROM unnest($2::uuid[]) AS u(id)`,
        [LOTUS_ID, rows.map((row) => row.id), brand, people.ids[0], at],
      );
    });

  it('the campaign forecast is cached per channel for an hour and cleared by a new fit (review issue 7)', async () => {
    const cache = app.get(CacheService);
    await cache.use(new MemoryStore());
    try {
      const first = (await marketer.get('/v1/predictions/forecast/campaign').query({ channel: 'email', audience: 100 }).expect(200)).body;
      await addSends(1, 60);
      // Cached: the new past send is not read yet (other audiences use the same cached rate).
      const cached = (await marketer.get('/v1/predictions/forecast/campaign').query({ channel: 'email', audience: 200 }).expect(200)).body;
      expect(cached.basis.sends).toBe(first.basis.sends);
      expect(Number(cached.revenue)).toBeCloseTo(Number(first.revenue) * 2, 1);
      await owner.post('/v1/predictions/recompute').expect(200);
      const fresh = (await marketer.get('/v1/predictions/forecast/campaign').query({ channel: 'email', audience: 100 }).expect(200)).body;
      expect(fresh.basis.sends).toBe(first.basis.sends + 1);
    } finally {
      await cache.use(null);
    }
  });

  it('reads only the most recent past sends of the channel (review issue 7)', async () => {
    await addSends(MAX_SENDS, 50);
    const company = { tenantId: LOTUS_ID, brandIds: null } as unknown as CompanyContext;
    const bounded = await forecasts.campaign(company, { channel: 'email', audience: '10' }, new Date());
    expect(bounded).toMatchObject({ outcome: 'fitted' });
    expect(bounded.basis!.sends).toBe(MAX_SENDS);
  });
});
