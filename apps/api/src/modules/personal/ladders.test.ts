// M26-05: the smallest discount that still converts — the pure analysis (uplift against 0% with a 95%
// interval, still learning below 30 per level with what is missing, the smallest level within the
// tolerance of the best), then ladders over the API (content:edit; audited; validated), the results
// per band from measured outcomes (one person counted once a level; the holdout apart), "Try for a person", the email value and the SDK call.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LOTUS_ID, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { analyseBand, type Cell, difference, levelFor } from './ladder-rules.js';
import { PersonalSendService } from './personal-send.service.js';
import { inControl, seeded } from './personal-rules.js';

const unique = () => Math.random().toString(36).slice(2, 8);

describe('M26-05 discount ladder (pure)', () => {
  it('uplift with a 95% interval; still learning below 30 a level says what is missing', () => {
    expect(difference({ people: 100, bought: 30 }, { people: 100, bought: 10 })).toEqual({ diff: 0.2, low: 0.0926, high: 0.3074 });
    const learning = analyseBand('high', [0, 10, 20], new Map<number, Cell>([[0, { people: 40, bought: 4 }], [10, { people: 12, bought: 3 }]]), 0.9);
    expect(learning).toMatchObject({ status: 'learning', chosen: null, missing: [{ level: 10, have: 12, need: 30 }, { level: 20, have: 0, need: 30 }] });
    // Learning explores every level evenly.
    const random = seeded(7);
    const seen = new Set(Array.from({ length: 60 }, () => levelFor([0, 10, 20], learning, false, random).level));
    expect([...seen].sort((a, b) => a - b)).toEqual([0, 10, 20]);
  });

  it('chooses the smallest level within the tolerance of the best, and the margin kept', () => {
    const cells = new Map<number, Cell>([
      [0, { people: 100, bought: 10 }],
      [10, { people: 100, bought: 28 }],
      [20, { people: 100, bought: 30 }],
    ]);
    const result = analyseBand('medium', [0, 10, 20], cells, 0.9);
    expect(result).toMatchObject({ status: 'chosen', chosen: 10, savedPoints: 10 });
    expect(result.levels[1]!.uplift!.low).toBeGreaterThan(0);
    expect(levelFor([0, 10, 20], result, false, seeded(1))).toEqual({ level: 10, how: 'chosen' });
  });
});

describe('M26-05 discount ladders over the API', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let viewer: request.Agent;
  let home: string;
  let ladderId: string;
  let consented: string;
  let unconsented: string;
  const slot = `sale_${unique()}`;

  async function person(profiling: boolean) {
    const id = (await owner.post('/v1/contacts').send({ firstName: 'Ladder', email: `ladder.${unique()}@example.in`, brandIds: [home] }).expect(201)).body.id as string;
    if (profiling) await owner.post(`/v1/contacts/${id}/consent`).send({ purpose: 'profiling', status: 'given' }).expect(201);
    return id;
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

  it('ladders: content:edit, validated (0% first, rising), audited', async () => {
    await viewer.post('/v1/personal/ladders').send({ brandId: home, slot, name: 'Sale', levels: [0, 10] }).expect(403);
    const bad = (await owner.post('/v1/personal/ladders').send({ brandId: home, slot: 'Bad!', name: '', levels: [5, 10], codes: { 15: 'X' }, tolerancePct: 20 }).expect(400)).body.error.fields.map((item: { field: string }) => item.field);
    expect(bad).toEqual(expect.arrayContaining(['slot', 'name', 'levels', 'tolerancePct']));
    const made = (await owner.post('/v1/personal/ladders').send({ brandId: home, slot, name: 'Sale', levels: [0, 10, 20], codes: { 10: 'SAVE10', 20: 'SAVE20' }, defaultLevel: 10 }).expect(201)).body;
    expect(made).toMatchObject({ variable: `{{discount_${slot}}}`, explorePct: 20, tolerancePct: 90, holdoutPct: 10, status: 'draft' });
    ladderId = made.id;
    await owner.post('/v1/personal/ladders').send({ brandId: home, slot, name: 'Again', levels: [0, 5] }).expect(409);
    await owner.post(`/v1/personal/ladders/${ladderId}/status`).send({ status: 'live' }).expect(200);
    const audit = (await asAdmin((admin) => admin.query(`SELECT action FROM audit.entries WHERE tenant_id = $1 AND record_type = 'discount_ladder' AND record_id = $2 ORDER BY occurred_at, seq`, [LOTUS_ID, ladderId]))).rows.map((row) => row.action);
    expect(audit).toEqual(['create', 'update']);
  });

  /** n contacts straight into the database (their ids). */
  async function people(n: number): Promise<string[]> {
    return asAdmin(async (admin) =>
      (
        await admin.query<{ id: string }>(
          `INSERT INTO contacts.contacts (tenant_id, display_name, email, country, language, brand_ids, source)
           SELECT $1, 'Ladder ' || g, 'ladder.' || $3 || '.' || g || '@example.in', 'IN', 'en', ARRAY[$2::uuid], 'import' FROM generate_series(1, $4::int) g RETURNING id`,
          [LOTUS_ID, home, unique(), n],
        )
      ).rows.map((row) => row.id),
    );
  }

  it('results per band from measured outcomes only, one person counted once; the holdout apart; learning says what is missing', async () => {
    const before = (await viewer.get(`/v1/personal/ladders/${ladderId}/results`).expect(200)).body;
    expect(before.bands.map((band: { band: string; status: string }) => `${band.band}:${band.status}`)).toEqual(['high:learning', 'medium:learning', 'low:learning', 'none:learning']);
    const ids = await people(130);
    await asAdmin(async (admin) => {
      // Band high: 0% → 10%, 10% → 30%, 20% → 32% buyers, 40 people each; 10 more in the holdout
      // (all bought: pooled into 0% they would make it look best).
      let at = 0;
      for (const [arm, level, count, buyers] of [['personal', 0, 40, 4], ['personal', 10, 40, 12], ['personal', 20, 40, 13], ['control', 0, 10, 10]] as const) {
        for (let index = 0; index < count; index += 1) {
          await admin.query(
            `INSERT INTO personal.decisions (tenant_id, brand_id, kind, subject_id, contact_id, arm, choice, channel, context, latency_ms, decided_at, evaluated_at, converted_at)
             VALUES ($1, $2, 'discount', $3, $4, $5, $6, 'email', '{"band":"high","how":"explore"}', 1, now() - interval '9 days', now(), CASE WHEN $7 THEN now() - interval '8 days' END)`,
            [LOTUS_ID, home, ladderId, ids[at++], arm, String(level), index < buyers],
          );
        }
      }
    });
    const after = (await viewer.get(`/v1/personal/ladders/${ladderId}/results`).expect(200)).body;
    const high = after.bands.find((band: { band: string }) => band.band === 'high');
    expect(high).toMatchObject({ status: 'chosen', chosen: 10, savedPoints: 10, holdout: { people: 10, bought: 10, rate: 1 } });
    expect(high.levels[0]).toMatchObject({ level: 0, people: 40, bought: 4, rate: 0.1 });
    expect(high.levels[1]).toMatchObject({ level: 10, people: 40, bought: 12, rate: 0.3 });
    expect(after.bands.find((band: { band: string }) => band.band === 'low').status).toBe('learning');
  });

  it('one person with many decisions and one purchase is 1 person and 1 buyer on the level', async () => {
    const [someone] = await people(1);
    await asAdmin(async (admin) => {
      // 12 emails at 20% in 6 days (all windows hold the one purchase): every decision "converted".
      for (let index = 0; index < 12; index += 1) {
        await admin.query(
          `INSERT INTO personal.decisions (tenant_id, brand_id, kind, subject_id, contact_id, arm, choice, channel, context, latency_ms, decided_at, evaluated_at, converted_at)
           VALUES ($1, $2, 'discount', $3, $4, 'personal', '20', 'email', '{"band":"low","how":"explore"}', 1, now() - interval '14 days' + make_interval(hours => $5), now(), now() - interval '8 days')`,
          [LOTUS_ID, home, ladderId, someone, index * 12],
        );
      }
    });
    const low = (await viewer.get(`/v1/personal/ladders/${ladderId}/results`).expect(200)).body.bands.find((band: { band: string }) => band.band === 'low');
    expect(low.levels.find((level: { level: number }) => level.level === 20)).toMatchObject({ people: 1, bought: 1 });
    expect(low.missing.find((item: { level: number }) => item.level === 20)).toEqual({ level: 20, have: 1, need: 30 });
  });

  it('try for a person; the email value; the SDK call (visitor only on public keys)', async () => {
    await viewer.get(`/v1/personal/ladders/${ladderId}/try?contact=${consented}`).expect(403);
    const tried = (await owner.get(`/v1/personal/ladders/${ladderId}/try?contact=${consented}`).expect(200)).body;
    if (inControl(ladderId, consented, 10)) expect(tried).toMatchObject({ level: 0, arm: 'control', how: 'holdout' });
    else expect(tried.arm).toBe('personal');
    expect((await owner.get(`/v1/personal/ladders/${ladderId}/try?contact=${unconsented}`).expect(200)).body).toMatchObject({ level: 10, arm: 'default', how: 'default', code: 'SAVE10' });
    const values = await app.get(PersonalSendService).valuesFor(LOTUS_ID, { brandId: home, names: [`discount_${slot}`], recipients: [{ contactId: unconsented, ref: 'm-1' }], language: 'hi' });
    expect(values.get('m-1')![`discount_${slot}`]).toBe('10% की छूट (कोड: SAVE10)');
    const webKey = (await owner.post('/v1/cdp/sources').send({ name: `Ladder web ${unique()}`, platform: 'javascript', brandId: home }).expect(201)).body.key;
    const pub = (body: unknown) => request(app.getHttpServer()).post('/v1/public/cdp/discount').set('Authorization', `Bearer ${webKey}`).send(JSON.stringify(body));
    await pub({ slot: 'Bad!' }).expect(400);
    expect((await pub({ slot: 'nothing_here' }).expect(200)).body).toEqual({ discount: null });
    const visitor = (await pub({ slot, userId: 'someone', anonymousId: `anon-${unique()}` }).expect(200)).body.discount;
    expect(visitor).toMatchObject({ level: 10, code: 'SAVE10', text: '10% off (Code: SAVE10)' });
  });
});
