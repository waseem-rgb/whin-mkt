// M26-07: decisions under 100 ms. 300 decisions of each kind (content block, offer, recommendation,
// page, discount) against the test database, each one a real decision for one person (their context
// read, the choice made and logged), timed from the outside; the 95th percentile must be under 100 ms.
// Then the Results tab's speed and uplift figures over the API (campaigns:view).
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LOTUS_ID, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { PageService } from './page.service.js';
import { PersonalSendService } from './personal-send.service.js';
import { MIN_BUYERS, MIN_PEOPLE, upliftOf } from './results.service.js';

const unique = () => Math.random().toString(36).slice(2, 8);
const DECISIONS = 300;
const p95 = (times: number[]) => times.slice().sort((a, b) => a - b)[Math.ceil(times.length * 0.95) - 1]!;

describe('M26-07 uplift (pure)', () => {
  it('not enough data says what is missing; proven only when the interval is above zero', () => {
    const small = upliftOf({ people: 50, buyers: 5, revenue: 0 }, { people: 20, buyers: 1, revenue: 0 });
    expect(small.status).toBe('not_enough_data');
    expect(small.missing).toEqual([
      { what: 'personal', have: 50, need: MIN_PEOPLE },
      { what: 'control', have: 20, need: MIN_PEOPLE },
      { what: 'buyers', have: 6, need: MIN_BUYERS },
    ]);
    expect(small.difference).toBeNull();
    const proven = upliftOf({ people: 1000, buyers: 200, revenue: 200000 }, { people: 1000, buyers: 100, revenue: 100000 });
    expect(proven.status).toBe('proven');
    expect(proven.difference!.low).toBeGreaterThan(0);
    expect(proven.personal.revenuePerPerson).toBe(200);
    expect(upliftOf({ people: 200, buyers: 22, revenue: 0 }, { people: 200, buyers: 20, revenue: 0 }).status).toBe('not_proven');
  });
});

describe('M26-07 decisions under 100 ms, and the Results tab', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let home: string;
  const people: string[] = [];
  let blockId = '';
  const tag = unique();

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    home = ((await owner.get('/v1/brands').expect(200)).body.items as { id: string; name: string }[]).find((brand) => brand.name === 'Lotus Home')!.id;
    // 60 people with profiling consent and purchases (two patterns), straight into the database.
    await asAdmin(async (admin) => {
      for (let index = 0; index < 60; index += 1) {
        const id = (
          await admin.query<{ id: string }>(`INSERT INTO contacts.contacts (tenant_id, display_name, email, country, language, brand_ids, source) VALUES ($1, $2, $3, 'IN', 'en', ARRAY[$4::uuid], 'import') RETURNING id`, [
            LOTUS_ID,
            `Speed ${index}`,
            `speed.${tag}.${index}@example.in`,
            home,
          ])
        ).rows[0]!.id;
        await admin.query(`INSERT INTO contacts.consent_records (tenant_id, contact_id, purpose, status, source, occurred_at) VALUES ($1, $2, 'profiling', 'given', 'import', now() - interval '1 day')`, [LOTUS_ID, id]);
        const set = index % 2 ? ['pot', 'seeds', 'gloves', 'hose'] : ['pan', 'knife', 'board', 'apron'];
        for (let n = 0; n < 3; n += 1) {
          await admin.query(`INSERT INTO contacts.events (tenant_id, contact_id, type, occurred_at, source, amount, currency, summary) VALUES ($1, $2, 'purchase', now() - make_interval(days => $3), 'store', 500, 'INR', $4)`, [
            LOTUS_ID,
            id,
            20 - n,
            JSON.stringify({ item: `${set[(index + n) % 4]} ${tag}` }),
          ]);
        }
        people.push(id);
      }
    });
    // One live thing of each kind.
    const text = (title: string) => ({ en: { title, text: `${title} text` } });
    const block = (await owner.post('/v1/personal/blocks').send({ brandId: home, key: `speed_${tag}`, name: 'Speed block', variants: [{ name: 'Top', rule: { kind: 'clv_band', value: 'top' }, content: text('Top') }, { name: 'Everyone', rule: { kind: 'default', value: null }, content: text('Everyone') }] }).expect(201)).body;
    await owner.post(`/v1/personal/blocks/${block.id}/status`).send({ status: 'live' }).expect(200);
    blockId = block.id;
    for (const name of ['Ten off', 'Free delivery']) {
      const offer = (await owner.post('/v1/personal/offers').send({ brandId: home, slot: `speed_${tag}`, name, kind: 'discount', costPct: 5, content: text(name) }).expect(201)).body;
      await owner.post(`/v1/personal/offers/${offer.id}/status`).send({ status: 'live' }).expect(200);
    }
    const ladder = (await owner.post('/v1/personal/ladders').send({ brandId: home, slot: `speed_${tag}`, name: 'Speed ladder', levels: [0, 5, 10] }).expect(201)).body;
    await owner.post(`/v1/personal/ladders/${ladder.id}/status`).send({ status: 'live' }).expect(200);
    await owner.post('/v1/personal/products/sync').expect(200);
    await owner.post('/v1/personal/recommendations/recompute').expect(200);
    for (const placement of [
      { name: 'Speed banner', kind: 'banner', page: `/speed-${tag}*`, blockId: block.id },
      { name: 'Speed sort', kind: 'product_sort', page: `/speed-${tag}*` },
    ]) {
      const made = (await owner.post('/v1/personal/placements').send({ brandId: home, ...placement }).expect(201)).body;
      await owner.post(`/v1/personal/placements/${made.id}/status`).send({ status: 'live' }).expect(200);
    }
  }, 180_000);

  afterAll(async () => {
    await app?.close();
  });

  it(`${DECISIONS} decisions of each kind: the 95th percentile is under 100 ms`, async () => {
    const send = app.get(PersonalSendService);
    const timed: Record<string, number[]> = { block: [], offer: [], recommendation: [], discount: [], page: [] };
    const names: Record<string, string> = { block: `block_speed_${tag}`, offer: `offer_speed_${tag}`, recommendation: 'reco_top', discount: `discount_speed_${tag}` };
    for (let index = 0; index < DECISIONS; index += 1) {
      const contactId = people[index % people.length]!;
      for (const [kind, name] of Object.entries(names)) {
        const started = performance.now();
        const values = await send.valuesFor(LOTUS_ID, { brandId: home, names: [name], recipients: [{ contactId, ref: `r${index}` }], language: 'en' });
        timed[kind]!.push(performance.now() - started);
        expect(values.has(`r${index}`)).toBe(true);
      }
    }
    const serverKey = (await owner.post('/v1/cdp/sources').send({ name: `Speed server ${tag}`, platform: 'server', brandId: home }).expect(201)).body.key as string;
    const pages = app.get(PageService);
    // Many visitors from many addresses (one address may ask 120 times a minute).
    for (let index = 0; index < DECISIONS; index += 1) {
      const started = performance.now();
      const answer = await pages.personalise({ page: `/speed-${tag}/shop`, products: [`pan ${tag}`, `hose ${tag}`, `seeds ${tag}`], anonymousId: `speed-${tag}-${index % 30}` }, { authorization: `Bearer ${serverKey}`, clientIp: `10.26.7.${index % 250}`, userAgent: null });
      timed.page!.push(performance.now() - started);
      expect(answer.products).toHaveLength(3);
    }
    const summary = Object.fromEntries(Object.entries(timed).map(([kind, times]) => [kind, Math.round(p95(times) * 10) / 10]));
    console.info(`M26-07 decision p95 (ms): ${JSON.stringify(summary)}`);
    for (const [kind, value] of Object.entries(summary)) expect(value, kind).toBeLessThan(100);
    const logged = (await asAdmin((admin) => admin.query<{ kind: string; n: number }>(`SELECT kind, count(*)::int AS n FROM personal.decisions WHERE tenant_id = $1 AND decided_at > now() - interval '1 hour' GROUP BY kind`, [LOTUS_ID]))).rows;
    for (const kind of Object.keys(timed)) expect(logged.find((row) => row.kind === kind)?.n ?? 0).toBeGreaterThanOrEqual(DECISIONS);
  }, 300_000);

  it('the Results tab: speed per kind and uplift with measured figures only (campaigns:view)', async () => {
    const viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    const results = (await viewer.get('/v1/personal/results').expect(200)).body;
    const blocks = results.kinds.find((row: { kind: string }) => row.kind === 'block');
    expect(blocks.count).toBeGreaterThanOrEqual(DECISIONS);
    expect(blocks.p95).toBeLessThan(100);
    expect(blocks.underShare).toBeGreaterThan(0.9);
    // Outcomes are written 7 days later: nothing measured yet, so no uplift row for the block.
    expect(results.uplift.find((row: { subjectId: string }) => row.subjectId === blockId)).toBeUndefined();
    // Once measured (here: marked evaluated, a few bought), 60 people are too few: it says what is missing.
    await asAdmin((admin) =>
      admin.query(
        `UPDATE personal.decisions SET evaluated_at = now(), converted_at = CASE WHEN contact_id = ANY($3::uuid[]) THEN now() END, revenue = CASE WHEN contact_id = ANY($3::uuid[]) THEN 500 END
          WHERE tenant_id = $1 AND subject_id = $2`,
        [LOTUS_ID, blockId, people.slice(0, 6)],
      ),
    );
    const row = (await viewer.get('/v1/personal/results').expect(200)).body.uplift.find((item: { subjectId: string }) => item.subjectId === blockId);
    expect(row).toMatchObject({ kind: 'block', name: 'Speed block', status: 'not_enough_data', difference: null });
    expect(row.personal.people + row.control.people).toBe(60);
    expect(row.personal.buyers + row.control.buyers).toBe(6);
    expect(row.missing.map((item: { what: string }) => item.what)).toEqual(['personal', 'control', 'buyers']);
  });
});
