// M25-09: "Why did this happen?". Unit: the code's words in three languages. Through the API (the
// March 2023 fixture): the change against the period before, split by campaign, source and channel
// with each group's share; the Analyst's text with its chip (a made-up number is replaced by the
// code's); the reader's rights (Agency sees only its brands, money needs budget:view); a bad plan
// is refused.
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Database } from '../../database/database.js';
import { createInsightsFixture, type InsightsFixture, MARCH } from '../../../test/insights-fixture.js';
import { AGENCY, LOTUS_ID, LOTUS_OWNER } from '../../../test/sample-data.js';
import { createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { AiProviderHolder } from '../ai/ai-provider-holder.js';
import { resetAiLimits } from '../ai/ai-scope.js';
import { FakeAiProvider } from '../ai/providers.js';
import { whyFallback } from './why-text.js';

const facts = {
  metricName: 'Leads',
  total: { nowText: '4', beforeText: '2', change: '+100.0%', direction: 'up' as const },
  drivers: [
    { dimensionName: 'campaign', label: 'Spring sale', contributionText: '+3', share: '150.0%' },
    { dimensionName: 'source', label: 'WhatsApp', contributionText: '+1', share: '50.0%' },
  ],
};

describe('M25-09 why words', () => {
  it('the code explains the change from the drivers in each language', () => {
    expect(whyFallback(facts, 'en')).toBe('Leads went from 2 to 4 (+100.0%). The biggest contributors: Spring sale (campaign) +3, 150.0% of the change; WhatsApp (source) +1, 50.0% of the change.');
    expect(whyFallback(facts, 'hi')).toContain('सबसे बड़े योगदान');
    expect(whyFallback(facts, 'ar')).toContain('أكبر المساهمين');
    expect(whyFallback({ ...facts, drivers: [] }, 'en')).toContain('No single brand');
  });
});

describe('M25-09 why did this happen, through the API', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let agency: request.Agent;
  let fixture: InsightsFixture;
  const plan = (metric: string, extra: Record<string, unknown> = {}) => ({ metric, period: MARCH, groupBy: null, compare: false, filters: { brand: fixture.brandName }, top: null, ...extra });

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    agency = await signedIn(app, mailer, AGENCY);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    fixture = await createInsightsFixture();
  }, 60_000);

  beforeEach(async () => {
    await resetAiLimits(app.get(Database).pool);
    app.get(AiProviderHolder).use(new FakeAiProvider());
  });

  afterAll(async () => {
    await fixture?.remove();
    await app?.close();
  });

  it('splits the change in leads against the period before and ranks the contributors', async () => {
    const res = await owner.post('/v1/insights/why').send({ plan: plan('leads') }).expect(200);
    expect(res.body).toMatchObject({
      metric: 'leads',
      range: { from: '2023-03-01', to: '2023-03-31' },
      previousRange: { from: '2023-01-29', to: '2023-02-28' },
      total: { nowText: '4', beforeText: '2', change: '+100.0%', direction: 'up' },
      ai: true,
      confidence: '0.80',
    });
    // The brand is filtered, so it is not a split; March's campaign leads explain the rise.
    expect(res.body.byDimension.map((part: { dimension: string }) => part.dimension)).toEqual(['campaign', 'source', 'channel']);
    expect(res.body.drivers[0]).toMatchObject({ dimension: 'campaign', label: fixture.campaignName, beforeText: '0', nowText: '3', contributionText: '+3', direction: 'up', share: '150.0%' });
    const campaign = res.body.byDimension[0].rows;
    expect(campaign).toContainEqual(expect.objectContaining({ contributionText: '-1', direction: 'down', share: '-50.0%' }));
    const source = res.body.byDimension[1].rows;
    expect(source).toContainEqual(expect.objectContaining({ key: 'form', beforeText: '2', nowText: '2', contributionText: '0', direction: 'flat' }));
    // A flat group is never a driver.
    expect(res.body.drivers.every((driver: { direction: string }) => driver.direction !== 'flat')).toBe(true);
    expect(res.body.summary).toContain('Leads went from 2 to 4 (+100.0%).');
    expect(res.body.summary).toContain(fixture.campaignName);
    expect(res.body.reasons.length).toBeGreaterThan(0);
  });

  it('a rate is explained by the change of the rate in each group (no share)', async () => {
    const res = await owner.post('/v1/insights/why').send({ plan: plan('win_rate') }).expect(200);
    expect(res.body.total.nowText).toBe('50.0%');
    for (const part of res.body.byDimension) for (const row of part.rows) expect(row.share).toBeNull();
  });

  it('money needs budget:view and stays in one currency', async () => {
    const res = await owner.post('/v1/insights/why').send({ plan: plan('spend') }).expect(200);
    expect(res.body.total).toMatchObject({ currency: 'INR', nowText: 'INR 8,000.00', beforeText: 'INR 3,000.00' });
    expect(JSON.stringify(res.body.byDimension)).not.toContain('AED');
    // Agency has no budget:view.
    await agency.post('/v1/insights/why').send({ plan: plan('spend') }).expect(403);
  });

  it('Agency sees only its brands: the fixture brand is not one of them', async () => {
    const res = await agency.post('/v1/insights/why').send({ plan: plan('leads') }).expect(200);
    expect(res.body.total).toMatchObject({ nowText: '0', beforeText: '0' });
    expect(res.body.drivers).toEqual([]);
    expect(JSON.stringify(res.body)).not.toContain(fixture.campaignName);
  });

  it('an Analyst text with a number the drivers do not hold is replaced by the code text', async () => {
    app.get(AiProviderHolder).use(new FakeAiProvider().script(JSON.stringify({ summary: 'Leads jumped by 37 because of TV.', confidence: 0.9, reasons: [] })));
    const res = await owner.post('/v1/insights/why').send({ plan: plan('leads') }).expect(200);
    expect(res.body.ai).toBe(false);
    expect(res.body.summary).toContain('Leads went from 2 to 4');
    expect(res.body.summary).not.toContain('37');
  });

  it('fix round 1: an invented number in Arabic-Indic or Devanagari digits is caught too', async () => {
    for (const summary of ['قفز عدد العملاء المحتملين بمقدار ٣٧ بسبب التلفزيون.', 'टीवी की वजह से लीड ३७ बढ़ीं।']) {
      app.get(AiProviderHolder).use(new FakeAiProvider().script(JSON.stringify({ summary, confidence: 0.9, reasons: [] })));
      const res = await owner.post('/v1/insights/why').send({ plan: plan('leads') }).expect(200);
      expect(res.body.ai, summary).toBe(false);
      expect(res.body.summary).not.toContain('٣٧');
      expect(res.body.summary).not.toContain('३७');
    }
  });

  it('a plan that is not valid is refused with the field', async () => {
    const res = await owner.post('/v1/insights/why').send({ plan: { metric: 'nonsense', period: MARCH } }).expect(400);
    expect(res.body.error.code).toBe('insights_metric_unknown');
    await owner.post('/v1/insights/why').send({ plan: plan('leads'), sql: 'DROP TABLE x' }).expect(400);
  });
});
