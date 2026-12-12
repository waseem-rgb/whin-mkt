// M28-01 through the API: the data-driven model on real journey paths, beside the rule-based
// models; credits add up exactly; honest "not enough data" with have / need; deterministic.
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AttributionFixture } from '../../../test/attribution-fixture.js';
import { DESERT_OWNER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';

type Row = { key: string; leads: string; won: Record<string, string>; revenue?: Record<string, string> };
type Report = {
  models: { model: string; rows: Row[]; total: Omit<Row, 'key'> }[];
  paths: { shares: Record<string, string[]> }[];
  dataDriven: { method: string; status: string; stage: string; converting: number; nonConverting: number; confidence: string | null; missing: { what: string; have: number; need: number }[]; effects: { key: string; effect: string; share: string }[] };
};

describe('M28-01 data-driven attribution', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let viewer: request.Agent;
  let desert: request.Agent;
  const fixture = new AttributionFixture();
  let brand: string;
  let thinBrand: string;
  let oneCampaignBrand: string;
  const tag = Math.random().toString(36).slice(2, 8);

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    desert = await signedIn(app, mailer, DESERT_OWNER);
    await fixture.start();
    brand = await fixture.brand(`M28 data-driven ${tag}`);
    thinBrand = await fixture.brand(`M28 thin ${tag}`);
    oneCampaignBrand = await fixture.brand(`M28 one campaign ${tag}`);
    await asAdmin(async (client) => {
      // 40 people come by email (30 buy), 40 by search (5 buy), 10 search first then email (6 buy).
      const group = async (count: number, buyers: number, first: string | null, last: string) => {
        for (let i = 0; i < count; i++) {
          const person = await fixture.person(client, brand);
          if (first) await fixture.pageView(client, brand, person, fixture.ago(12), { utm_source: 'google', utm_medium: first });
          const won = i < buyers;
          await fixture.lead(client, brand, {
            contact: person,
            source: 'form',
            utm: { utm_source: last === 'email' ? 'newsletter' : 'google', utm_medium: last },
            status: won ? 'won' : 'new',
            stage: won ? 'sql' : 'new',
            mql: won ? fixture.ago(9) : null,
            sql: won ? fixture.ago(8) : null,
            closed: won ? fixture.ago(5) : null,
            amount: won ? '1000' : null,
            currency: won ? 'INR' : null,
            created: fixture.ago(10),
          });
        }
      };
      await group(40, 30, null, 'email');
      await group(40, 5, null, 'cpc');
      await group(10, 6, 'cpc', 'email');
      // A brand with one real campaign and leads with no campaign: the placeholder is not a second campaign.
      const only = await fixture.campaign(client, oneCampaignBrand, `M28 only campaign ${tag}`);
      for (let i = 0; i < 80; i++) {
        const person = await fixture.person(client, oneCampaignBrand);
        const won = i % 2 === 0;
        await fixture.lead(client, oneCampaignBrand, { contact: person, campaign: i < 40 ? only : null, status: won ? 'won' : 'new', stage: won ? 'sql' : 'new', closed: won ? fixture.ago(5) : null, amount: won ? '100' : null, currency: won ? 'INR' : null, created: fixture.ago(10) });
      }
      // A brand with three leads: too little to learn from.
      for (let i = 0; i < 3; i++) {
        const person = await fixture.person(client, thinBrand);
        await fixture.lead(client, thinBrand, { contact: person, status: i === 0 ? 'won' : 'new', closed: i === 0 ? fixture.ago(2) : null, amount: i === 0 ? '500' : null, currency: i === 0 ? 'INR' : null, created: fixture.ago(3) });
      }
    });
  }, 120_000);

  afterAll(async () => {
    await fixture.cleanUp();
    await app?.close();
  });

  const report = async (agent: request.Agent, brandId: string, by = 'channel') => (await agent.get('/v1/analytics/attribution').query({ brandId, by, from: fixture.day(30), to: fixture.today }).expect(200)).body as Report;

  it('learns from the won stage and shows the data-driven model beside the others, adding up exactly', async () => {
    const result = await report(owner, brand);
    expect(result.dataDriven).toMatchObject({ method: 'markov', status: 'ready', stage: 'won', converting: 41, nonConverting: 49, confidence: 'early', missing: [] });
    expect(result.models.map((item) => item.model)).toEqual(['first', 'last', 'linear', 'time_decay', 'position', 'recorded', 'data_driven']);
    const effects = Object.fromEntries(result.dataDriven.effects.map((item) => [item.key, Number(item.effect)]));
    expect(effects.email!).toBeGreaterThan(effects.paid_search!);
    expect(result.dataDriven.effects.reduce((sum, item) => sum + Number(item.share), 0)).toBeCloseTo(100, 0);
    const dataDriven = result.models.find((item) => item.model === 'data_driven')!;
    const linear = result.models.find((item) => item.model === 'linear')!;
    // Every conversion is shared in full: the totals match the other models.
    expect(dataDriven.total.won.INR).toBe('41.00');
    expect(dataDriven.total.revenue?.INR).toBe(linear.total.revenue?.INR);
    const sum = dataDriven.rows.reduce((total, row) => total + BigInt(row.won.INR!.replace('.', '')), 0n);
    expect(sum).toBe(4100n);
    // The mixed paths (search, then email) give email more than half under data-driven, half under linear.
    const won = (model: { rows: Row[] }, key: string) => Number(model.rows.find((row) => row.key === key)?.won.INR ?? '0');
    expect(won(dataDriven, 'email')).toBeGreaterThan(won(linear, 'email'));
    // Each won deal's path also shows its data-driven shares.
    expect(result.paths.every((path) => Array.isArray(path.shares.data_driven))).toBe(true);
  });

  it('is the same every time, and by campaign it learns from the campaign keys', async () => {
    const first = await report(owner, brand);
    const second = await report(owner, brand);
    expect(second.dataDriven).toEqual(first.dataDriven);
    expect(second.models).toEqual(first.models);
    const byCampaign = await report(owner, brand, 'campaign');
    // Every touchpoint here has no campaign: "no campaign" is not a key, so nothing can be learned.
    expect(byCampaign.dataDriven.status).toBe('not_enough_data');
    expect(byCampaign.dataDriven.missing).toContainEqual({ what: 'keys', have: 0, need: 2 });
  });

  it('does not count "no campaign" towards the two campaigns it needs', async () => {
    const byCampaign = await report(owner, oneCampaignBrand, 'campaign');
    expect(byCampaign.dataDriven.status).toBe('not_enough_data');
    expect(byCampaign.dataDriven.missing).toEqual([{ what: 'keys', have: 1, need: 2 }]);
  });

  it('says what is missing when the data is thin, and gives no data-driven figures', async () => {
    const result = await report(owner, thinBrand);
    expect(result.dataDriven.status).toBe('not_enough_data');
    expect(result.dataDriven.stage).toBe('mql');
    expect(result.dataDriven.missing.map((item) => item.what)).toEqual(['converting', 'non_converting', 'keys']);
    expect(result.models.some((item) => item.model === 'data_driven')).toBe(false);
  });

  it('follows the attribution permissions: Viewer reads, another company cannot name the brand', async () => {
    const result = await report(viewer, brand);
    expect(result.dataDriven.status).toBe('ready');
    await desert.get('/v1/analytics/attribution').query({ brandId: brand }).expect(404);
  });
});
