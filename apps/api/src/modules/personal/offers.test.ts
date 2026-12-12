// M26-02: next-best-offer — the contextual bandit (Thompson sampling with a shrunk prior, kept value
// after the offer's cost, seeded), offers per slot over the API (content:edit; audited; validated),
// the control group gets none and people without profiling consent the first open offer, the slot's
// learning view from measured outcomes, "Try for a person", the email value and the SDK call.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LOTUS_ID, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { chooseArm, contextOf, historiesOf, posterior, shareOfChoices } from './bandit-rules.js';
import { PersonalSendService } from './personal-send.service.js';
import { inControl, seeded } from './personal-rules.js';

const unique = () => Math.random().toString(36).slice(2, 8);

describe('M26-02 contextual bandit (pure)', () => {
  const rows = [
    { choice: 'a', context: 'top|none', shown: 200, bought: 60 },
    { choice: 'b', context: 'top|none', shown: 200, bought: 10 },
    { choice: 'a', context: 'low|high', shown: 200, bought: 6 },
    { choice: 'b', context: 'low|high', shown: 200, bought: 50 },
  ];
  const histories = historiesOf(rows);

  it('learns which offer works in which context, and keeps margin', () => {
    const arms = [
      { id: 'a', costPct: 0 },
      { id: 'b', costPct: 0 },
    ];
    expect(shareOfChoices(arms, histories, 'top|none').a).toBeGreaterThan(0.95);
    expect(shareOfChoices(arms, histories, 'low|high').b).toBeGreaterThan(0.95);
    // A context never seen starts from each offer's overall results (similar here): both get chosen.
    const fresh = shareOfChoices(arms, histories, 'middle|low');
    expect(fresh.a).toBeGreaterThan(0.1);
    expect(fresh.b).toBeGreaterThan(0.1);
    // The same rate, but b gives away 60%: a wins on kept value.
    const even = historiesOf([
      { choice: 'a', context: 'x', shown: 300, bought: 60 },
      { choice: 'b', context: 'x', shown: 300, bought: 60 },
    ]);
    expect(shareOfChoices([{ id: 'a', costPct: 0 }, { id: 'b', costPct: 60 }], even, 'x').a).toBeGreaterThan(0.95);
    // Seeded: the same seed, the same choice.
    expect(chooseArm(arms, histories, 'middle|low', seeded(42)).id).toBe(chooseArm(arms, histories, 'middle|low', seeded(42)).id);
    // The prior is at most 20 pseudo-observations from the overall results.
    const { alpha, beta } = posterior(histories.get('a'), 'nowhere');
    expect(alpha + beta).toBeCloseTo(22, 5);
    // The prior comes from the other contexts only: this context's own results are not counted twice.
    const alone = historiesOf([{ choice: 'a', context: 'x', shown: 50, bought: 40 }]);
    expect(posterior(alone.get('a'), 'x')).toEqual({ alpha: 41, beta: 11 });
    const own = posterior(histories.get('a'), 'top|none');
    // Elsewhere (low|high): 6 of 200 → mean 7/202; strength 20; plus top|none's own 60 of 200.
    expect(own.alpha).toBeCloseTo(1 + (20 * 7) / 202 + 60, 6);
    expect(own.beta).toBeCloseTo(1 + 20 * (1 - 7 / 202) + 140, 6);
    expect(contextOf({ clvBand: null, discountBand: 'high' })).toBe('none|high');
  });
});

describe('M26-02 next-best-offer over the API', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let viewer: request.Agent;
  let home: string;
  let consented: string;
  let unconsented: string;
  let slotId: string;
  const slot = `chk_${unique()}`;
  const offerIds: string[] = [];

  async function person(profiling: boolean) {
    const email = `offer.${unique()}@example.in`;
    const id = (await owner.post('/v1/contacts').send({ firstName: 'Offer', email, brandIds: [home] }).expect(201)).body.id as string;
    if (profiling) await owner.post(`/v1/contacts/${id}/consent`).send({ purpose: 'profiling', status: 'given' }).expect(201);
    return id;
  }

  /** n contacts straight into the database (their ids). */
  async function people(n: number): Promise<string[]> {
    return asAdmin(async (admin) =>
      (
        await admin.query<{ id: string }>(
          `INSERT INTO contacts.contacts (tenant_id, display_name, email, country, language, brand_ids, source)
           SELECT $1, 'Offer ' || g, 'offer.' || $3 || '.' || g || '@example.in', 'IN', 'en', ARRAY[$2::uuid], 'import' FROM generate_series(1, $4::int) g RETURNING id`,
          [LOTUS_ID, home, unique(), n],
        )
      ).rows.map((row) => row.id),
    );
  }

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    home = ((await owner.get('/v1/brands').expect(200)).body.items as { id: string; name: string }[]).find((brand) => brand.name === 'Lotus Home')!.id;
    consented = await person(true);
    unconsented = await person(false);
  }, 60_000);

  afterAll(async () => {
    await app?.close();
  });

  const offer = (name: string, extra: Record<string, unknown> = {}) => ({ brandId: home, slot, name, kind: 'discount', costPct: 10, code: 'SAVE10', content: { en: { title: name, text: `${name} text`, button: 'Shop', url: 'https://lotus.example/shop' }, hi: { title: `${name} (हिंदी)`, text: 'छूट' } }, ...extra });

  it('offers per slot: content:edit, validated, audited; the slot is made with the first offer', async () => {
    await viewer.post('/v1/personal/offers').send(offer('Ten off')).expect(403);
    const bad = (await owner.post('/v1/personal/offers').send({ brandId: home, slot: 'code', name: '', kind: 'gift', costPct: 120, code: 'no spaces', content: { en: { title: '' , text: 'x' } } }).expect(400)).body.error.fields.map((item: { field: string }) => item.field);
    expect(bad).toEqual(expect.arrayContaining(['slot', 'name', 'kind', 'costPct', 'code', 'content.en.title']));
    const first = (await owner.post('/v1/personal/offers').send(offer('Ten off', { position: 0 })).expect(201)).body;
    const second = (await owner.post('/v1/personal/offers').send(offer('Free delivery', { kind: 'free_delivery', costPct: 4, code: null, position: 1 })).expect(201)).body;
    expect(first.slotId).toBe(second.slotId);
    slotId = first.slotId;
    offerIds.push(first.id, second.id);
    for (const id of offerIds) await owner.post(`/v1/personal/offers/${id}/status`).send({ status: 'live' }).expect(200);
    const listed = (await viewer.get(`/v1/personal/offers?brandId=${home}`).expect(200)).body;
    expect(listed.slots.find((item: { id: string }) => item.id === slotId)).toMatchObject({ key: slot, variable: `{{offer_${slot}}}`, controlPct: 10 });
    await owner.put(`/v1/personal/slots/${slotId}`).send({ controlPct: 3 }).expect(400);
    await owner.put(`/v1/personal/slots/${slotId}`).send({ controlPct: 5 }).expect(200);
    const audit = (await asAdmin((admin) => admin.query(`SELECT action FROM audit.entries WHERE tenant_id = $1 AND record_type = 'personal_offer' AND record_id = $2 ORDER BY occurred_at, seq`, [LOTUS_ID, first.id]))).rows.map((row) => row.action);
    expect(audit).toEqual(['create', 'update']);
  });

  it('try for a person: the control group gets none, no profiling consent the first open offer', async () => {
    await viewer.get(`/v1/personal/slots/${slotId}/try?contact=${consented}`).expect(403);
    const tried = (await owner.get(`/v1/personal/slots/${slotId}/try?contact=${consented}`).expect(200)).body;
    if (inControl(slotId, consented, 5)) expect(tried).toMatchObject({ arm: 'control', offer: null });
    else expect(tried).toMatchObject({ arm: 'personal', context: 'none|none' });
    expect((await owner.get(`/v1/personal/slots/${slotId}/try?contact=${unconsented}`).expect(200)).body).toMatchObject({ arm: 'default', context: null, offer: { id: offerIds[0], code: 'SAVE10' } });
  });

  it('learning: measured results per offer and context; still learning below 30; the better offer gets more choices', async () => {
    const empty = (await viewer.get(`/v1/personal/slots/${slotId}/learning`).expect(200)).body;
    expect(empty.totals.every((item: { learning: boolean }) => item.learning)).toBe(true);
    const ids = await people(60);
    await asAdmin(async (admin) => {
      for (let index = 0; index < 60; index += 1) {
        const [good, poor] = offerIds;
        await admin.query(
          `INSERT INTO personal.decisions (tenant_id, brand_id, kind, subject_id, contact_id, arm, choice, channel, context, latency_ms, decided_at, evaluated_at, converted_at)
           VALUES ($1, $2, 'offer', $3, $4, 'personal', $5, 'email', '{"context":"top|high"}', 1, now() - interval '9 days', now(), CASE WHEN $6 THEN now() - interval '8 days' END),
                  ($1, $2, 'offer', $3, $4, 'personal', $7, 'email', '{"context":"top|high"}', 1, now() - interval '9 days', now(), CASE WHEN $8 THEN now() - interval '8 days' END)`,
          [LOTUS_ID, home, slotId, ids[index], good, index % 3 === 0, poor, index % 20 === 0],
        );
      }
    });
    const learnt = (await viewer.get(`/v1/personal/slots/${slotId}/learning`).expect(200)).body;
    expect(learnt.totals.find((item: { offerId: string }) => item.offerId === offerIds[0])).toMatchObject({ shown: 60, bought: 20, learning: false });
    const context = learnt.contexts.find((item: { context: string }) => item.context === 'top|high');
    const share = Object.fromEntries(context.offers.map((item: { offerId: string; share: number }) => [item.offerId, item.share]));
    expect(share[offerIds[0]!]).toBeGreaterThan(0.9);
  });

  it('one person with many decisions and one purchase is 1 shown and 1 bought for the offer', async () => {
    const [someone] = await people(1);
    const third = (await owner.post('/v1/personal/offers').send(offer(`Third ${unique()}`)).expect(201)).body.id as string;
    await owner.post(`/v1/personal/offers/${third}/status`).send({ status: 'live' }).expect(200);
    await asAdmin(async (admin) => {
      for (let index = 0; index < 15; index += 1) {
        await admin.query(
          `INSERT INTO personal.decisions (tenant_id, brand_id, kind, subject_id, contact_id, arm, choice, channel, context, latency_ms, decided_at, evaluated_at, converted_at)
           VALUES ($1, $2, 'offer', $3, $4, 'personal', $5, 'sdk', '{"context":"low|low"}', 1, now() - interval '14 days' + make_interval(hours => $6), now(), now() - interval '8 days')`,
          [LOTUS_ID, home, slotId, someone, third, index * 8],
        );
      }
    });
    const learnt = (await viewer.get(`/v1/personal/slots/${slotId}/learning`).expect(200)).body;
    expect(learnt.totals.find((item: { offerId: string }) => item.offerId === third)).toMatchObject({ shown: 1, bought: 1, learning: true });
  });

  it('email value and the SDK: decisions logged with their context; a public key cannot name someone', async () => {
    const values = await app.get(PersonalSendService).valuesFor(LOTUS_ID, { brandId: home, names: [`offer_${slot}`], recipients: [{ contactId: unconsented, ref: 'm-1' }], language: 'hi' });
    expect(values.get('m-1')![`offer_${slot}`]).toBe('Ten off (हिंदी)\nछूट\nकोड: SAVE10');
    const logged = (await asAdmin((admin) => admin.query(`SELECT arm, choice, channel FROM personal.decisions WHERE subject_id = $1 AND contact_id = $2`, [slotId, unconsented]))).rows;
    expect(logged).toEqual([{ arm: 'default', choice: offerIds[0], channel: 'email' }]);
    const webKey = (await owner.post('/v1/cdp/sources').send({ name: `Offer web ${unique()}`, platform: 'javascript', brandId: home }).expect(201)).body.key;
    const pub = (body: unknown) => request(app.getHttpServer()).post('/v1/public/cdp/offer').set('Authorization', `Bearer ${webKey}`).send(JSON.stringify(body));
    await pub({ slot: 'Bad!' }).expect(400);
    expect((await pub({ slot: 'nothing_here' }).expect(200)).body).toEqual({ offer: null });
    const visitor = (await pub({ slot, userId: 'someone-else', anonymousId: `anon-${unique()}` }).expect(200)).body.offer;
    expect(visitor).toMatchObject({ title: 'Ten off', code: 'SAVE10', kind: 'discount', dir: 'ltr' });
    expect(Object.keys(visitor)).not.toContain('context');
  });
});
