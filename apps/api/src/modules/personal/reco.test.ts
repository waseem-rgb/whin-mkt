// M26-03: recommendations — the pure model (collaborative filtering with in-house embeddings, the
// refusals, the holdout against best sellers, business rules: never bought, stock, switched off,
// margin lift), then over the API: products from purchases, practice values, changes audited, the
// model (scores:train), the person's recommendations (contacts:view), {{reco_top}} and the SDK call.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LOTUS_ID, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { PersonalSendService } from './personal-send.service.js';
import { inControl } from './personal-rules.js';
import { bestSellers, type Bought, buildModel, cosine, embed, fitReco, MAX_STORED_CHARS, packParams, type Product, recommend, type Rules, storable, unpackParams } from './reco-rules.js';

const unique = () => Math.random().toString(36).slice(2, 8);

/** Two kinds of buyers: kitchen people buy pans, knives and boards; garden people pots, seeds and gloves. */
function shoppers(count: number, tag = ''): Bought[] {
  const kitchen = ['pan', 'knife', 'board', 'apron'].map((item) => `${item}${tag}`);
  const garden = ['pot', 'seeds', 'gloves', 'hose'].map((item) => `${item}${tag}`);
  return Array.from({ length: count }, (_, index) => {
    const set = index % 2 ? garden : kitchen;
    // Three of the four, a different one left out and a different order from person to person.
    const skip = Math.floor(index / 2) % 4;
    const three = set.filter((_, at) => at !== skip);
    const turn = Math.floor(index / 8) % 3;
    const picks = [...three.slice(turn), ...three.slice(0, turn)];
    return { id: `p${index}`, items: picks.map((key, day) => ({ key, day })) };
  });
}
const product = (key: string, extra: Partial<Product> = {}): Product => ({ key, name: key, category: '', description: '', marginPct: null, stock: null, active: true, never: false, ...extra });

describe('M26-03 recommendations (pure)', () => {
  it('a catalogue of ~800 products with 50-character names is stored compactly within the limit; else refused cleanly', () => {
    // 400 catalogue products and 400 bought ones (3 buyers each), every name 50 characters.
    const name = (prefix: string, index: number) => `${prefix} handwoven cotton cushion cover no ${String(index).padStart(4, '0')}`.padEnd(50, 'x').slice(0, 50);
    const catalogue = Array.from({ length: 400 }, (_, index) => product(name('catalogue', index)));
    const people: Bought[] = Array.from({ length: 1200 }, (_, index) => ({ id: `b${index}`, items: [{ key: name('bought', index % 400), day: 1 }, { key: name('bought', (index * 7 + 3) % 400), day: 2 }] }));
    const params = buildModel(people, catalogue);
    const keys = new Set([...Object.keys(params.neighbours), ...Object.values(params.neighbours).flatMap((list) => list.map(([key]) => key))]);
    expect(keys.size).toBeGreaterThanOrEqual(780);
    // The first stored form would not have fitted the column (600,000 characters).
    expect(JSON.stringify(params).length).toBeGreaterThan(600_000);
    const stored = storable(params);
    if (!('json' in stored)) throw new Error('refused');
    expect(stored.json.length).toBeLessThanOrEqual(MAX_STORED_CHARS);
    // Nothing lost: read back it is the same model.
    expect(unpackParams(JSON.parse(stored.json))).toEqual(params);
    expect(unpackParams(params)).toBe(params);
    expect(packParams(params).keys.length).toBe(new Set([...keys, ...params.popular]).size);
    // Too large even trimmed: a clean refusal that says what it would take.
    expect(storable(params, 20_000)).toEqual({ refusal: { code: 'model_too_large', have: expect.any(Number), need: 20 } });
  });

  it('refuses with too few buyers or products, says what is missing', () => {
    expect(fitReco(shoppers(20), [])).toEqual({ outcome: 'refused', refusal: { code: 'too_few_buyers', have: 20, need: 30 } });
    const few = Array.from({ length: 40 }, (_, index) => ({ id: `q${index}`, items: [{ key: 'one', day: 1 }, { key: 'two', day: 2 }] }));
    expect(fitReco(few, [])).toEqual({ outcome: 'refused', refusal: { code: 'too_few_products', have: 2, need: 5 } });
  });

  it('learns who buys what together; the holdout is measured against best sellers', () => {
    const fit = fitReco(shoppers(80), []);
    expect(fit.outcome).toBe('fitted');
    if (fit.outcome !== 'fitted') return;
    expect(fit.metrics).toMatchObject({ buyers: 80, products: 8 });
    expect(fit.metrics.holdout.judged).toBe(80);
    expect(fit.metrics.holdout.hitRate).toBeGreaterThan(fit.metrics.holdout.baselineHitRate);
    const rules: Rules = { marginWeight: 0, products: new Map() };
    const top = recommend(fit.params, ['pan', 'knife'], rules).map((item) => item.key);
    expect(top.slice(0, 2).sort()).toEqual(['apron', 'board']);
    expect(top).not.toContain('pan');
  });

  it('business rules: out of stock and switched off never; the margin weight lifts; best sellers skip what was bought', () => {
    const fit = fitReco(shoppers(80), []);
    if (fit.outcome !== 'fitted') throw new Error('not fitted');
    const products = new Map(['pan', 'knife', 'board', 'apron', 'pot', 'seeds', 'gloves', 'hose'].map((key) => [key, product(key)]));
    products.set('board', product('board', { stock: 0 }));
    products.set('apron', product('apron', { never: true }));
    const rules: Rules = { marginWeight: 100, products };
    const top = recommend(fit.params, ['pan', 'knife'], rules).map((item) => item.key);
    expect(top).not.toContain('board');
    expect(top).not.toContain('apron');
    expect(bestSellers(fit.params, ['pan'], rules)).not.toContain('pan');
    // Similar names are close in the in-house embedding (new products still get neighbours).
    expect(cosine(embed('Steel frying pan'), embed('Non-stick frying pan'))).toBeGreaterThan(cosine(embed('Steel frying pan'), embed('Garden hose')));
  });
});

describe('M26-03 recommendations over the API', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let viewer: request.Agent;
  let home: string;
  const tag = unique();
  const people: string[] = [];
  let unconsented: string;

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    home = ((await owner.get('/v1/brands').expect(200)).body.items as { id: string; name: string }[]).find((brand) => brand.name === 'Lotus Home')!.id;
    // Earlier runs' buyers (same database) are archived: their tagged products would otherwise pile up
    // past the model's 400-product limit, and ties are cut by name, so this run's pan could fall out.
    await asAdmin((admin) => admin.query(`UPDATE contacts.contacts SET status = 'archived' WHERE tenant_id = $1 AND first_name = 'Reco' AND status = 'active'`, [LOTUS_ID]));
    // 40 buyers with profiling consent and the two buying patterns; one more without consent.
    const pattern = shoppers(40, ` ${tag}`);
    for (const shopper of pattern) {
      const id = (await owner.post('/v1/contacts').send({ firstName: 'Reco', email: `reco.${unique()}@example.in`, brandIds: [home] }).expect(201)).body.id as string;
      await owner.post(`/v1/contacts/${id}/consent`).send({ purpose: 'profiling', status: 'given' }).expect(201);
      people.push(id);
      await asAdmin(async (admin) => {
        for (const item of shopper.items) await admin.query(`INSERT INTO contacts.events (tenant_id, contact_id, type, occurred_at, source, amount, currency, summary) VALUES ($1, $2, 'purchase', now() - make_interval(days => $3), 'store', 1000, 'INR', $4)`, [LOTUS_ID, id, 30 - item.day, JSON.stringify({ item: item.key })]);
      });
    }
    unconsented = (await owner.post('/v1/contacts').send({ firstName: 'Reco', email: `reco.no.${unique()}@example.in`, brandIds: [home] }).expect(201)).body.id as string;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  it('products from purchases; practice values marked; a change is audited; content:edit only', async () => {
    await viewer.post('/v1/personal/products/sync').expect(403);
    expect((await owner.post('/v1/personal/products/sync').expect(200)).body.added).toBeGreaterThanOrEqual(8);
    await owner.post('/v1/personal/products/practice').expect(200);
    const listed = (await viewer.get('/v1/personal/products').expect(200)).body;
    const board = listed.products.find((item: { key: string }) => item.key === `board ${tag}`);
    expect(board).toMatchObject({ source: 'purchases', practice: true });
    await owner.put(`/v1/personal/products/${board.id}`).send({ stock: -1, url: 'http://x' }).expect(400);
    expect((await owner.put(`/v1/personal/products/${board.id}`).send({ stock: 0, marginPct: 40 }).expect(200)).body).toMatchObject({ stock: 0, marginPct: 40, practice: false, source: 'manual' });
    const audit = (await asAdmin((admin) => admin.query(`SELECT action FROM audit.entries WHERE tenant_id = $1 AND record_type = 'personal_product' AND record_id = $2`, [LOTUS_ID, board.id]))).rows;
    expect(audit).toEqual([{ action: 'update' }]);
    await owner.put('/v1/personal/recommendations/settings').send({ marginWeight: 101 }).expect(400);
    expect((await owner.put('/v1/personal/recommendations/settings').send({ marginWeight: 30, controlPct: 5 }).expect(200)).body).toEqual({ marginWeight: 30, controlPct: 5 });
  });

  it('recompute needs scores:train; the fitted model shows measured holdout figures', async () => {
    await viewer.post('/v1/personal/recommendations/recompute').expect(403);
    const model = (await owner.post('/v1/personal/recommendations/recompute').expect(200)).body.model;
    expect(model.outcome).toBe('fitted');
    expect(model.metrics.buyers).toBeGreaterThanOrEqual(40);
    expect(model.metrics.holdout).toMatchObject({ judged: expect.any(Number), hitRate: expect.any(Number), baselineHitRate: expect.any(Number) });
  });

  it('a person: never what they bought or out of stock; without consent best sellers; email and SDK logged', async () => {
    // A kitchen buyer who left pan out (every fourth person from the first), not in the control group (5%).
    const settingsId = (await asAdmin((admin) => admin.query<{ id: string }>('SELECT id FROM personal.reco_settings WHERE tenant_id = $1', [LOTUS_ID]))).rows[0]!.id;
    const chosen = people.find((id, index) => index % 8 === 0 && !inControl(settingsId, id, 5))!;
    await viewer.get(`/v1/personal/recommendations/person?contact=${chosen}`).expect(403);
    const mine = (await owner.get(`/v1/personal/recommendations/person?contact=${chosen}`).expect(200)).body;
    const keys = mine.items.map((item: { key: string }) => item.key);
    // They bought knife, board and apron (pan left out): pan comes first, nothing bought again.
    expect(keys[0]).toBe(`pan ${tag}`);
    for (const bought of ['knife', 'board', 'apron']) expect(keys).not.toContain(`${bought} ${tag}`);
    expect(mine.items.length).toBe(3);
    expect((await owner.get(`/v1/personal/recommendations/person?contact=${unconsented}`).expect(200)).body.arm).toBe('default');
    const values = await app.get(PersonalSendService).valuesFor(LOTUS_ID, { brandId: home, names: ['reco_top'], recipients: [{ contactId: people[1]!, ref: 'm-1' }], language: 'en' });
    expect(values.get('m-1')!.reco_top!.split('\n')).toHaveLength(3);
    const logged = (await asAdmin((admin) => admin.query(`SELECT kind, channel FROM personal.decisions WHERE tenant_id = $1 AND contact_id = $2`, [LOTUS_ID, people[1]]))).rows;
    expect(logged).toEqual([{ kind: 'recommendation', channel: 'email' }]);
    const webKey = (await owner.post('/v1/cdp/sources').send({ name: `Reco web ${unique()}`, platform: 'javascript', brandId: home }).expect(201)).body.key;
    const pub = (body: unknown) => request(app.getHttpServer()).post('/v1/public/cdp/recommendations').set('Authorization', `Bearer ${webKey}`).send(JSON.stringify(body));
    await pub({ limit: 50 }).expect(400);
    const answer = (await pub({ userId: 'someone', anonymousId: `anon-${unique()}`, limit: 2 }).expect(200)).body;
    expect(answer.items.length).toBeLessThanOrEqual(2);
    for (const item of answer.items) expect(Object.keys(item)).not.toContain('because');
  });
});
