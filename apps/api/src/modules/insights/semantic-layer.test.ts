// M25-02: the semantic layer. Unit: periods, plan checks, dimensions. Through the API: every
// metric equals the hand-counted figure of the fixture (March 2023), leads match the Home figures,
// money needs budget:view, Agency sees only its brands, another company's rows never count, and
// company words are kept per company and audited.
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createInsightsFixture, EXPECTED, FEBRUARY, type InsightsFixture, MARCH } from '../../../test/insights-fixture.js';
import { AGENCY, DESERT_OWNER, LOTUS_ID, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { composeQuery, dimensionsOf, METRICS, type MetricDef, metricOf, PlanError, readPlan, resolvePeriod } from './semantic-layer.js';

describe('M25-02 semantic layer rules', () => {
  it('periods resolve on the company today, with the comparable period before', () => {
    expect(resolvePeriod({ code: 'last_7_days' }, '2026-12-11')).toEqual({ from: '2026-12-05', to: '2026-12-11', previous: { from: '2026-11-28', to: '2026-12-04' } });
    expect(resolvePeriod({ code: 'yesterday' }, '2026-12-11')).toMatchObject({ from: '2026-12-10', to: '2026-12-10', previous: { from: '2026-12-09', to: '2026-12-09' } });
    expect(resolvePeriod({ code: 'last_month' }, '2026-03-15')).toEqual({ from: '2026-02-01', to: '2026-02-28', previous: { from: '2026-01-01', to: '2026-01-31' } });
    expect(resolvePeriod({ code: 'this_month' }, '2026-03-15')).toEqual({ from: '2026-03-01', to: '2026-03-15', previous: { from: '2026-02-01', to: '2026-02-15' } });
    expect(resolvePeriod({ code: 'this_month' }, '2026-03-31').previous).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    // 11 Dec 2026 is a Friday: the week starts on Monday 7 Dec.
    expect(resolvePeriod({ code: 'this_week' }, '2026-12-11')).toMatchObject({ from: '2026-12-07', to: '2026-12-11' });
    expect(resolvePeriod({ code: 'last_week' }, '2026-12-11')).toMatchObject({ from: '2026-11-30', to: '2026-12-06' });
    expect(resolvePeriod({ code: 'last_year' }, '2026-12-11')).toMatchObject({ from: '2025-01-01', to: '2025-12-31' });
    expect(resolvePeriod({ code: 'last_n_days', days: 14 }, '2026-12-11')).toMatchObject({ from: '2026-11-28', to: '2026-12-11' });
  });

  it('a plan is checked field by field: unknown metric, bad period, grouping or filter the metric does not have', () => {
    expect(readPlan({ metric: 'leads', groupBy: 'source', period: { code: 'last_7_days' } })).toMatchObject({ metric: 'leads', groupBy: 'source', compare: false, filters: {} });
    expect(readPlan({ metric: 'leads' }).period).toEqual({ code: 'last_30_days' });
    const problem = (value: unknown) => {
      try {
        readPlan(value);
        return null;
      } catch (error) {
        return (error as PlanError).problem;
      }
    };
    expect(problem({ metric: 'profit' })).toBe('metric_unknown');
    expect(problem({ metric: 'leads', period: { code: 'range', from: '2023-03-31', to: '2023-03-01' } })).toBe('period_invalid');
    expect(problem({ metric: 'leads', period: { code: 'last_n_days', days: 0 } })).toBe('period_invalid');
    expect(problem({ metric: 'email_sent', groupBy: 'source' })).toBe('group_not_allowed');
    expect(problem({ metric: 'campaigns_active', groupBy: 'day' })).toBe('group_not_allowed');
    expect(problem({ metric: 'email_sent', filters: { source: 'form' } })).toBe('filter_not_allowed');
    expect(problem({ metric: 'leads', filters: { owner: 'x' } })).toBe('plan_invalid');
    expect(problem({ metric: 'leads', top: 500 })).toBe('plan_invalid');
    expect(problem({ metric: 'leads', groupBy: "source'; DROP TABLE x" })).toBe('group_not_allowed');
  });

  it('every metric has words in three languages, a meaning, and the dimensions of all its views', () => {
    for (const metric of METRICS as readonly MetricDef[]) {
      for (const language of ['en', 'ar', 'hi'] as const) {
        expect(metric.name[language].length, metric.key).toBeGreaterThan(1);
        expect(metric.meaning[language].length, metric.key).toBeGreaterThan(10);
        expect(metric.formula[language].length, metric.key).toBeGreaterThan(3);
        expect(metric.words[language].length, metric.key).toBeGreaterThan(0);
      }
    }
    expect(dimensionsOf(metricOf('leads')!)).toEqual(['brand', 'campaign', 'source', 'channel', 'country', 'day', 'week', 'month']);
    expect(dimensionsOf(metricOf('cost_per_lead')!)).toEqual(['brand', 'campaign', 'channel', 'day', 'week', 'month']);
    expect(dimensionsOf(metricOf('campaigns_active')!)).toEqual(['brand']);
  });

  it('the SQL is one SELECT over the insights views; every value is a parameter', () => {
    const scope = { today: '2026-12-11', timeZone: 'Asia/Kolkata', companyCurrency: 'INR', brandIds: ['00000000-0000-4000-8000-000000000001'], everyBrand: true };
    const composed = composeQuery(readPlan({ metric: 'leads', groupBy: 'campaign', filters: { brand: "x' OR 1=1 --" } }), scope, { from: '2026-11-12', to: '2026-12-11' });
    expect(composed.sql.startsWith('WITH ')).toBe(true);
    expect(composed.sql).not.toContain("x' OR 1=1");
    expect(composed.params).toContain("x' OR 1=1 --");
    expect(composed.sql).not.toMatch(/;/);
    expect(composed.views).toEqual(['leads', 'campaigns']);
    expect([...composed.sql.matchAll(/FROM (\w+)\.(\w+)/g)].every((match) => match[1] === 'insights')).toBe(true);
  });
});

describe('M25-02 the metrics through the API (fixture: March 2023)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  let desert: request.Agent;
  let fixture: InsightsFixture;
  const words: string[] = [];

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    desert = await signedIn(app, mailer, DESERT_OWNER);
    fixture = await createInsightsFixture();
  }, 60_000);

  afterAll(async () => {
    await fixture?.remove();
    await asAdmin((client) => client.query('DELETE FROM insights.metric_words WHERE id = ANY($1::uuid[])', [words]));
    await app?.close();
  });

  const run = (agent: request.Agent, plan: Record<string, unknown>) => agent.post('/v1/insights/run').send({ plan });
  const value = async (metric: string, extra: Record<string, unknown> = {}) => {
    const response = await run(owner, { metric, period: MARCH, filters: { brand: fixture.brandName }, ...extra }).expect(200);
    return response.body.rows as { key: string; label: string; currency: string | null; value: string }[];
  };

  it('every count and rate equals the hand-counted figure', async () => {
    for (const metric of ['leads', 'mqls', 'sqls', 'won', 'win_rate', 'mql_to_sql_rate', 'cost_per_lead', 'roas', 'email_sent', 'email_open_rate', 'email_click_rate', 'whatsapp_sent', 'whatsapp_read_rate', 'campaigns_active'] as const) {
      const rows = await value(metric);
      expect(rows.map((row) => row.value), metric).toEqual([EXPECTED[metric]]);
    }
  });

  it('money is per currency, never added up', async () => {
    const revenue = Object.fromEntries((await value('revenue')).map((row) => [row.currency, row.value]));
    expect(revenue).toEqual(EXPECTED.revenue);
    const spend = Object.fromEntries((await value('spend')).map((row) => [row.currency, row.value]));
    expect(spend).toEqual(EXPECTED.spend);
  });

  it('grouping, the period before, and names for brand and campaign keys', async () => {
    const bySource = Object.fromEntries((await value('leads', { groupBy: 'source' })).map((row) => [row.key, row.value]));
    expect(bySource).toEqual(EXPECTED.bySource);
    const byCampaign = await value('leads', { groupBy: 'campaign' });
    expect(byCampaign.find((row) => row.key === fixture.campaign)).toMatchObject({ label: fixture.campaignName, value: '3' });
    expect(byCampaign.find((row) => row.key === '')).toMatchObject({ value: '1' });
    const byDay = await value('leads', { groupBy: 'day' });
    expect(byDay.map((row) => [row.key, row.value])).toEqual([
      ['2023-03-05', '2'],
      ['2023-03-12', '1'],
      ['2023-03-20', '1'],
    ]);
    const compared = await run(owner, { metric: 'leads', period: MARCH, compare: true, filters: { brand: fixture.brandName } }).expect(200);
    expect(compared.body.previousRange).toEqual({ from: '2023-01-29', to: '2023-02-28' });
    expect(compared.body.previous.map((row: { value: string }) => row.value)).toEqual([EXPECTED.february.leads]);
    expect((await value('leads', { period: FEBRUARY }))[0]!.value).toBe(EXPECTED.february.leads);
    // Show working: the SQL, its values and the views read.
    expect(compared.body.working.sql).toMatch(/^WITH a AS \(SELECT/);
    expect(compared.body.working.views).toEqual(['leads']);
  });

  it('the whole company: Lotus counts only its own rows, Desert Bloom only its own', async () => {
    const lotus = await run(owner, { metric: 'leads', period: MARCH }).expect(200);
    expect(lotus.body.rows[0].value).toBe(EXPECTED.leads);
    const desertRows = await run(desert, { metric: 'leads', period: MARCH }).expect(200);
    expect(desertRows.body.rows[0].value).toBe(EXPECTED.desertLeads);
    // Desert asking about Lotus's brand by name finds nothing.
    const named = await run(desert, { metric: 'leads', period: MARCH, filters: { brand: fixture.brandName } }).expect(200);
    expect(named.body.rows).toEqual([]);
  });

  it('leads match the Home figures for the same period', async () => {
    const home = await owner.get('/v1/analytics/home').expect(200);
    const mine = await run(owner, { metric: 'leads', period: { code: 'range', from: home.body.from, to: home.body.to } }).expect(200);
    expect(mine.body.rows[0]?.value ?? '0').toBe(home.body.counts.leads.value);
  });

  it('money needs budget:view; Agency sees only its own brands', async () => {
    expect((await run(agency, { metric: 'spend', period: MARCH }).expect(403)).body.error.code).toBe('insights_money_hidden');
    const agencyLeads = await run(agency, { metric: 'leads', period: MARCH, filters: { brand: fixture.brandName } }).expect(200);
    expect(agencyLeads.body.rows).toEqual([]);
    // The Viewer has budget:view and sees every brand.
    expect((await run(viewer, { metric: 'spend', period: MARCH, filters: { brand: fixture.brandName } }).expect(200)).body.rows.length).toBe(2);
    expect((await run(owner, { metric: 'profit' }).expect(400)).body.error.code).toBe('insights_metric_unknown');
    expect((await run(owner, { metric: 'email_sent', groupBy: 'source' }).expect(400)).body.error.code).toBe('insights_group_not_allowed');
  });

  it('the catalogue lists every metric with its SQL; company words are per company, need company:edit and are audited', async () => {
    const catalogue = await owner.get('/v1/insights/metrics').expect(200);
    expect(catalogue.body.metrics).toHaveLength(METRICS.length);
    expect(catalogue.body.metrics.find((metric: { key: string }) => metric.key === 'leads')).toMatchObject({ name: 'Leads', unit: 'count', money: false, visible: true, views: ['leads'] });
    expect(catalogue.body.canEditWords).toBe(true);
    const agencyCatalogue = await agency.get('/v1/insights/metrics').expect(200);
    expect(agencyCatalogue.body.metrics.find((metric: { key: string }) => metric.key === 'spend').visible).toBe(false);

    const word = `Walk-ins ${fixture.tag}`;
    const added = await owner.post('/v1/insights/metrics/words').send({ metric: 'leads', word }).expect(201);
    words.push(added.body.id);
    expect((await owner.post('/v1/insights/metrics/words').send({ metric: 'won', word: word.toUpperCase() }).expect(409)).body.error.code).toBe('insights_word_taken');
    expect((await owner.post('/v1/insights/metrics/words').send({ metric: 'won', word: 'leads' }).expect(409)).body.error.code).toBe('insights_word_taken');
    await marketer.post('/v1/insights/metrics/words').send({ metric: 'leads', word: `x ${fixture.tag}` }).expect(403);
    expect((await desert.get('/v1/insights/metrics').expect(200)).body.metrics.find((metric: { key: string }) => metric.key === 'leads').companyWords).toEqual([]);
    await desert.delete(`/v1/insights/metrics/words/${added.body.id}`).expect(404);
    await owner.delete(`/v1/insights/metrics/words/${added.body.id}`).expect(204);
    const audit = await asAdmin(async (client) => (await client.query(`SELECT action FROM audit.entries WHERE tenant_id = $1 AND record_type = 'metric_word' AND record_label = $2 ORDER BY seq`, [LOTUS_ID, word])).rows);
    expect(audit.map((row) => row.action)).toEqual(['create', 'delete']);
  });
});
