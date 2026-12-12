// M27-04: bandit mode. Pure: Thompson-sampling shares with a 10% floor (the same data and step give
// the same shares), waves and whole people per arm. Over the API: a real bandit A/B test sends its
// test group in 4 waves (wave 1 evenly, the later ones by the results so far), keeps and audits every
// step, ends with the most likely best variant and sends it to the rest; a bandit must send for real;
// a page bandit recomputes its shares from its results once an hour (audited, shown on the test).
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LOTUS_ID, LOTUS_MANAGER, LOTUS_OWNER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { backdateCampaigns, parkOtherTests, unparkTests } from '../../../test/park-ab-tests.js';
import { AbTestsService } from '../campaigns/ab-tests.service.js';
import { type CapturedEmail, type DefaultEmailDelivery, EMAIL_DELIVERY } from '../email/delivery.js';
import { AbDeliveryService } from './ab-delivery.service.js';
import { BANDIT_FLOOR, banditShares, countsOf, waveAt, waveSizes } from './bandit-rules.js';
import { ExperimentTestsService } from './tests.service.js';

const unique = () => Math.random().toString(36).slice(2, 8);
const istDay = (days: number) => new Date(Date.now() + 5.5 * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10);
const at = (local: string) => new Date(`${local}:00+05:30`);

describe('M27-04 bandit rules', () => {
  it('shares: even with no results; the better arm gets more, every arm keeps the floor; seeded', () => {
    expect(banditShares([{ label: 'A', n: 0, x: 0 }, { label: 'B', n: 0, x: 0 }], 's')).toEqual([0.5, 0.5]);
    const arms = [{ label: 'A', n: 500, x: 25 }, { label: 'B', n: 500, x: 60 }, { label: 'C', n: 500, x: 30 }];
    const shares = banditShares(arms, 'test:2');
    expect(shares.reduce((sum, s) => sum + s, 0)).toBeCloseTo(1, 4);
    expect(shares[1]!).toBeGreaterThan(0.7);
    for (const share of shares) expect(share).toBeGreaterThanOrEqual(BANDIT_FLOOR - 1e-6);
    expect(banditShares(arms, 'test:2')).toEqual(shares);
  });

  it('waves and whole people: as even as possible, largest remainder', () => {
    expect(waveSizes(10)).toEqual([3, 3, 2, 2]);
    expect(waveSizes(3)).toEqual([1, 1, 1, 0]);
    expect(countsOf(10, [0.5, 0.5])).toEqual([5, 5]);
    expect(countsOf(7, [0.1, 0.9])).toEqual([1, 6]);
    expect(countsOf(3, [1, 1])).toEqual([2, 1]);
    expect(countsOf(0, [1, 1])).toEqual([0, 0]);
    const start = new Date('2027-01-05T04:30:00Z');
    expect(waveAt(start, 4, 1).toISOString()).toBe('2027-01-05T04:30:00.000Z');
    expect(waveAt(start, 4, 3).toISOString()).toBe('2027-01-05T06:30:00.000Z');
  });
});

describe('M27-04 bandits over the API', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let manager: request.Agent;
  let home: string;
  let kids: string;
  let list: string;
  const people: { id: string; email: string }[] = [];
  let parked: string[] = [];
  const made: string[] = [];
  const day = istDay(3);

  async function person() {
    const firstName = `Bd${unique()}`;
    const email = `${firstName.toLowerCase()}@example.in`;
    const id = (await owner.post('/v1/contacts').send({ firstName, email, brandIds: [home] }).expect(201)).body.id as string;
    await owner.post(`/v1/contacts/${id}/consent`).send({ purpose: 'email', status: 'given' }).expect(201);
    return { id, email };
  }
  async function runningCampaign() {
    const body = { name: `Bandit ${unique()}`, objective: 'sales', brandId: home, segmentIds: [list], channels: ['email'], message: 'Brief', startsOn: istDay(0), endsOn: istDay(20), budget: '5000' };
    const campaign = (await manager.post('/v1/campaigns').send(body).expect(201)).body;
    await asAdmin((admin) => admin.query(`UPDATE campaigns.campaigns SET status = 'running' WHERE id = $1`, [campaign.id]));
    made.push(campaign.id);
    return campaign as { id: string };
  }
  const banditTest = (overrides: Record<string, unknown> = {}) => ({
    name: `Bandit subject ${unique()}`,
    variable: 'subject',
    channel: 'email',
    metric: 'click',
    testPercent: '80',
    waitHours: 4,
    fallback: 'pick_best',
    startsAt: `${day}T10:00`,
    bandit: true,
    variants: [
      { share: '50', subject: 'Spring is here', content: 'Hello {{first_name}}, see https://lotus.example/spring' },
      { share: '50', subject: 'Your spring picks', content: 'Hello {{first_name}}, see https://lotus.example/spring' },
    ],
    ...overrides,
  });

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    manager = await signedIn(app, mailer, LOTUS_MANAGER);
    const brands = (await owner.get('/v1/brands').expect(200)).body.items as { id: string; name: string }[];
    home = brands.find((brand) => brand.name === 'Lotus Home')!.id;
    kids = brands.find((brand) => brand.name === 'Lotus Kids')!.id;
    list = (await owner.post('/v1/lists').send({ name: `Bandit ${unique()}`, brandId: home }).expect(201)).body.id;
    for (let index = 0; index < 10; index += 1) people.push(await person());
    await owner.post(`/v1/lists/${list}/members`).send({ contactIds: people.map((p) => p.id) }).expect(200);
    parked = await parkOtherTests(LOTUS_ID);
  }, 90_000);
  afterAll(async () => {
    await unparkTests(parked);
    await backdateCampaigns(made);
    await app?.close();
  });

  it('a bandit must send for real, and not as a send-time test', async () => {
    const campaign = await runningCampaign();
    const practice = await manager.post(`/v1/campaigns/${campaign.id}/ab-tests`).send(banditTest({ delivery: 'practice' })).expect(400);
    expect(practice.body.error.fields).toEqual(expect.arrayContaining([expect.objectContaining({ field: 'bandit', code: 'ab_bandit_real' })]));
  });

  it('sends in 4 waves, the later ones by the results so far; every step kept and audited; the most likely best goes to the rest', async () => {
    const campaign = await runningCampaign();
    const created = (await manager.post(`/v1/campaigns/${campaign.id}/ab-tests`).send(banditTest()).expect(201)).body;
    expect(created).toMatchObject({ bandit: true, delivery: 'real' });
    await manager.post(`/v1/campaigns/${campaign.id}/ab-tests/${created.id}/status`).send({ action: 'schedule' }).expect(200);
    const service = app.get(AbTestsService);
    const sender = app.get(AbDeliveryService);
    await service.runDue(LOTUS_ID, at(`${day}T10:00`));
    const rows = async () => (await asAdmin((admin) => admin.query(`SELECT contact_id, variant, status, wave FROM experiments.ab_messages WHERE test_id = $1 AND phase = 'test'`, [created.id]))).rows as { contact_id: string; variant: string; status: string; wave: number }[];
    // 10 people, 80 % test group = 8, in waves of 2: wave 1 queued 1 + 1, the rest planned.
    const first = await rows();
    expect(first).toHaveLength(8);
    expect(first.filter((r) => r.status === 'queued').map((r) => r.variant).sort()).toEqual(['A', 'B']);
    expect(first.filter((r) => r.status === 'planned')).toHaveLength(6);

    const delivery = app.get<DefaultEmailDelivery>(EMAIL_DELIVERY);
    const before = delivery.captured.length;
    expect(await sender.runCompany(LOTUS_ID, at(`${day}T10:00`))).toBe(2);
    const mails = delivery.captured.slice(before) as CapturedEmail[];
    const bMail = mails.find((mail) => mail.message.subject === 'Your spring picks')!;
    const click = /\/v1\/public\/ab\/c\/([^"]+)"/.exec(bMail.message.html as string)![1]!;
    await request(app.getHttpServer()).get(`/v1/public/ab/c/${click}`).expect(302);

    // Wave 2 at 11:00: its split comes from the results so far, then it goes.
    expect(await sender.runCompany(LOTUS_ID, at(`${day}T11:00`))).toBe(2);
    expect((await rows()).filter((r) => r.wave === 2 && r.status === 'sent')).toHaveLength(2);
    // Waves 3 and 4 by 13:00.
    await sender.runCompany(LOTUS_ID, at(`${day}T12:00`));
    await sender.runCompany(LOTUS_ID, at(`${day}T13:00`));
    expect((await rows()).filter((r) => r.status === 'sent')).toHaveLength(8);

    await service.runDue(LOTUS_ID, at(`${day}T14:00`));
    const done = (await manager.get(`/v1/campaigns/${campaign.id}/ab-tests`).expect(200)).body.items.find((item: { id: string }) => item.id === created.id);
    expect(done).toMatchObject({ status: 'completed', bandit: true, winner: { reason: 'bandit' }, restStep: { count: 2 } });
    expect(done.banditSteps.map((s: { step: number; kind: string }) => `${s.step}:${s.kind}`)).toEqual(['1:wave', '2:wave', '3:wave', '4:wave', '5:final']);
    expect(done.banditSteps[0].shares).toEqual({ A: 0.5, B: 0.5 });
    // B had the only click: it is the most likely best after wave 1.
    expect(done.banditSteps[1].shares.B).toBeGreaterThan(done.banditSteps[1].shares.A);
    const audit = (await asAdmin((admin) => admin.query(`SELECT after FROM audit.entries WHERE record_type = 'ab_test' AND record_id = $1 AND jsonb_typeof(after->'bandit') = 'string' ORDER BY seq`, [created.id]))).rows as { after: { bandit: string; step: number } }[];
    expect(audit.map((entry) => `${entry.after.step}:${entry.after.bandit}`)).toEqual(['1:wave', '2:wave', '3:wave', '4:wave', '5:final']);
  });

  it('fix round 1: a winner picked while the bandit runs sends it to the later waves too — everyone in the audience gets exactly one message', async () => {
    const later = istDay(5);
    const campaign = await runningCampaign();
    const created = (await manager.post(`/v1/campaigns/${campaign.id}/ab-tests`).send(banditTest({ startsAt: `${later}T10:00` })).expect(201)).body;
    await manager.post(`/v1/campaigns/${campaign.id}/ab-tests/${created.id}/status`).send({ action: 'schedule' }).expect(200);
    const sender = app.get(AbDeliveryService);
    // Whatever earlier tests left queued goes first.
    while ((await sender.runCompany(LOTUS_ID, at(`${later}T09:00`))) > 0);
    await app.get(AbTestsService).runDue(LOTUS_ID, at(`${later}T10:00`));
    expect(await sender.runCompany(LOTUS_ID, at(`${later}T10:00`))).toBe(2);
    // Waves 2–4 (6 people) are still planned when a person picks B.
    await owner.post(`/v1/campaigns/${campaign.id}/ab-tests/${created.id}/winner`).send({ label: 'B' }).expect(200);
    const rest = (await asAdmin((admin) => admin.query(`SELECT rest_send_at FROM campaigns.ab_tests WHERE id = $1`, [created.id]))).rows[0].rest_send_at as Date;
    const when = new Date(Math.max(rest.getTime(), at(`${later}T10:05`).getTime()));
    await sender.runCompany(LOTUS_ID, when);
    await sender.runCompany(LOTUS_ID, when);
    const rows = (await asAdmin((admin) => admin.query(`SELECT contact_id, variant, status, phase FROM experiments.ab_messages WHERE test_id = $1`, [created.id]))).rows as { contact_id: string; variant: string; status: string; phase: string }[];
    expect(rows.filter((r) => r.status === 'planned')).toHaveLength(0);
    expect(rows).toHaveLength(people.length);
    expect(new Set(rows.map((r) => r.contact_id)).size).toBe(people.length);
    expect(rows.every((r) => r.status === 'sent')).toBe(true);
    // The 2 of wave 1 kept their test version; the 6 of the later waves and the 2 outside the test group got B.
    expect(rows.filter((r) => r.phase === 'rest').map((r) => r.variant)).toEqual(Array(8).fill('B'));
    const done = (await manager.get(`/v1/campaigns/${campaign.id}/ab-tests`).expect(200)).body.items.find((item: { id: string }) => item.id === created.id);
    expect(done).toMatchObject({ status: 'completed', winner: { label: 'B', reason: 'person' }, restStep: { count: 8 } });
  });

  it('a page bandit recomputes its shares from its results once an hour (audited, shown on the test)', async () => {
    const page = async (heading: string) => {
      const made = (await owner.post('/v1/pages').send({ brandId: kids, name: `${heading} ${unique()}`, language: 'en', template: 'blank' }).expect(201)).body;
      await owner.put(`/v1/pages/${made.id}`).send({ document: { seo: { title: heading, description: 'Bandit' }, blocks: [{ id: 'hero', type: 'hero', heading, text: 'Fun', buttonLabel: 'Book', buttonUrl: 'https://lotus.example/book' }, { type: 'footer' }] } }).expect(200);
      return (await owner.post(`/v1/pages/${made.id}/publish`).expect(200)).body as { id: string };
    };
    const one = await page('Bandit page one');
    const two = await page('Bandit page two');
    const journey = await manager.post('/v1/experiments/tests').send({ name: `Journey bandit ${unique()}`, kind: 'journey', arms: [one.id, two.id], bandit: true }).expect(400);
    expect(journey.body.error.fields).toEqual([expect.objectContaining({ field: 'bandit', code: 'experiment_bandit_kind' })]);
    const test = (await manager.post('/v1/experiments/tests').send({ name: `Page bandit ${unique()}`, kind: 'page', arms: [one.id, two.id], bandit: true }).expect(201)).body;
    expect(test).toMatchObject({ bandit: true });
    const started = (await manager.post(`/v1/experiments/tests/${test.id}/status`).send({ action: 'start' }).expect(200)).body;
    expect(started.banditSteps).toHaveLength(1);
    const service = app.get(ExperimentTestsService);
    // Within the hour nothing moves.
    expect(await service.recompute(LOTUS_ID, new Date(Date.now() + 10 * 60_000))).toBe(0);
    const today = new Date().toISOString().slice(0, 10);
    await asAdmin((admin) => admin.query(`INSERT INTO experiments.arm_stats (tenant_id, test_id, arm, day, exposures, conversions) VALUES ($1, $2, 0, $3, 400, 8), ($1, $2, 1, $3, 400, 40)`, [LOTUS_ID, test.id, today]));
    expect(await service.recompute(LOTUS_ID, new Date(Date.now() + 61 * 60_000))).toBeGreaterThanOrEqual(1);
    const after = (await manager.get(`/v1/experiments/tests/${test.id}`).expect(200)).body;
    expect(after.banditSteps.map((s: { step: number }) => s.step)).toEqual([1, 2]);
    expect(after.banditSteps[1].shares.B).toBeGreaterThan(0.8);
    expect(after.banditSteps[1].shares.A).toBeGreaterThanOrEqual(BANDIT_FLOOR - 1e-6);
    expect(after.arms[1].share).toBeGreaterThan(0.8);
    const audit = (await asAdmin((admin) => admin.query(`SELECT after FROM audit.entries WHERE record_type = 'experiment' AND record_id = $1 AND jsonb_typeof(after->'bandit') = 'string'`, [test.id]))).rows;
    expect(audit).toHaveLength(1);
    await manager.post(`/v1/experiments/tests/${test.id}/status`).send({ action: 'stop' }).expect(200);
  });
});
