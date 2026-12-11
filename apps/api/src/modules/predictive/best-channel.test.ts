// M24-05 through the API: the best channel model (fitted with its holdout, or refused), each
// person's best reachable channel with their counts, the company's best for people with too few
// messages, consent deciding reach, and the profile and overview.
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DESERT_OWNER, LOTUS_ID, LOTUS_OWNER } from '../../../test/sample-data.js';
import { inCompany, type PredictPeople, seedBuyers } from '../../../test/predict-fixture.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { random } from './simulate.js';

const unique = () => Math.random().toString(36).slice(2, 8);
const DAY = 86_400_000;

describe('Best channel (M24-05)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let desert: request.Agent;
  let people: PredictPeople;
  const tag = unique();

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    desert = await signedIn(app, mailer, DESERT_OWNER);
    const brand = await asAdmin(async (client) => (await client.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE tenant_id = $1 AND name = 'Lotus Home'`, [LOTUS_ID])).rows[0]!.id);
    people = await seedBuyers(LOTUS_ID, brand, tag, { count: 120, seed: 51, currency: 'INR' });
    // Everyone gets a phone and WhatsApp / SMS consent; even people answer WhatsApp, odd ones email;
    // the last 5 got only one message.
    const rand = random(52);
    await inCompany(LOTUS_ID, async (client) => {
      for (const [index, id] of people.ids.entries()) {
        await client.query(`UPDATE contacts.contacts SET phone = $2 WHERE id = $1`, [id, `+9197${String(index).padStart(4, '0')}${tag.length}${String(Date.now()).slice(-3)}`]);
        for (const purpose of ['whatsapp', 'sms']) await client.query(`INSERT INTO contacts.consent_records (contact_id, purpose, status, source, occurred_at) VALUES ($1, $2, 'given', 'import', now() - interval '300 days')`, [id, purpose]);
        const favourite = index % 2 === 0 ? 'whatsapp' : 'email';
        const counts = index >= people.ids.length - 5 ? { email: 1, whatsapp: 0 } : { email: 6, whatsapp: 6 };
        for (const channel of ['email', 'whatsapp'] as const) {
          for (let n = 0; n < counts[channel]; n += 1) {
            const at = new Date(Date.now() - (1 + Math.floor(rand() * 200)) * DAY);
            await client.query(`INSERT INTO contacts.events (contact_id, type, channel, occurred_at, source, summary) VALUES ($1, 'message_sent', $2, $3, 'test', '{}')`, [id, channel, at]);
            if (rand() < (channel === favourite ? 0.6 : 0.05)) await client.query(`INSERT INTO contacts.events (contact_id, type, channel, occurred_at, source, summary) VALUES ($1, 'message_clicked', $2, $3, 'test', '{}')`, [id, channel, new Date(at.getTime() + 3_600_000)]);
          }
        }
      }
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it('fits with its holdout against always using the company’s best; people get their own best reachable channel', async () => {
    const body = (await owner.post('/v1/predictions/recompute').expect(200)).body;
    const model = body.models.best_channel;
    expect(model).toMatchObject({ outcome: 'fitted', refusal: null });
    expect(model.metrics.channels.email.sent).toBeGreaterThanOrEqual(50);
    expect(model.metrics.holdout).toMatchObject({ days: 30, judged: expect.any(Number), rate: expect.any(Number), baselineRate: expect.any(Number) });
    expect(model.metrics.holdout.judged).toBeGreaterThanOrEqual(20);
    expect(model.metrics.holdout.rate).toBeGreaterThan(model.metrics.holdout.baselineRate);
    expect(body.bestChannel.people.whatsapp.people).toBeGreaterThan(0);
    // A WhatsApp person and an email person (with enough messages).
    const whatsapp = (await owner.get(`/v1/predictions/contacts/${people.ids[0]}`).expect(200)).body.bestChannel;
    expect(whatsapp).toMatchObject({ channel: 'whatsapp', basis: 'person' });
    expect(whatsapp.rates.whatsapp.sent).toBeGreaterThan(0);
    expect(whatsapp.rates.whatsapp.sent).toBeLessThanOrEqual(6);
    const email = (await owner.get(`/v1/predictions/contacts/${people.ids[1]}`).expect(200)).body.bestChannel;
    expect(email).toMatchObject({ channel: 'email', basis: 'person' });
    // One message only: the company's best, marked as such.
    const quiet = (await owner.get(`/v1/predictions/contacts/${people.ids.at(-1)}`).expect(200)).body.bestChannel;
    expect(quiet).toMatchObject({ basis: 'company' });
  });

  it('without WhatsApp consent WhatsApp is not their best channel; without profiling consent nothing is shown', async () => {
    const id = people.ids[2]!;
    await inCompany(LOTUS_ID, (client) => client.query(`INSERT INTO contacts.consent_records (contact_id, purpose, status, source, occurred_at) VALUES ($1, 'whatsapp', 'withdrawn', 'manual', now())`, [id]));
    await owner.post('/v1/predictions/recompute').expect(200);
    const after = (await owner.get(`/v1/predictions/contacts/${id}`).expect(200)).body.bestChannel;
    expect(after.channel).not.toBe('whatsapp');
    await inCompany(LOTUS_ID, (client) => client.query(`INSERT INTO contacts.consent_records (contact_id, purpose, status, source, occurred_at) VALUES ($1, 'profiling', 'withdrawn', 'manual', now())`, [id]));
    await owner.post('/v1/predictions/recompute').expect(200);
    expect((await owner.get(`/v1/predictions/contacts/${id}`).expect(200)).body).toMatchObject({ profilingConsent: false, bestChannel: null });
  });

  it('with too few messages the model refuses and says what is missing', async () => {
    const body = (await desert.post('/v1/predictions/recompute').expect(200)).body;
    expect(body.models.best_channel).toMatchObject({ outcome: 'refused', refusal: { code: expect.stringMatching(/too_few_messages|too_few_to_check/), need: expect.any(Number) } });
    expect(Object.values(body.bestChannel.people).every((one) => (one as { people: number }).people === 0)).toBe(true);
  });
});
