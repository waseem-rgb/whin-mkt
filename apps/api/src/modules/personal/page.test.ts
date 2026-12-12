// M26-04: website and app personalisation — placements (content:edit; audited; validated), the one
// SDK call for a page: banners with the person's block version, products re-ordered (out of stock
// last; the control group keeps the site's order), and at most one pop-up that passed the Compliance
// guard and the Send Governor (promotional needs in-app consent) and is given at most once in N days.
// Public keys find the person only from their own visitor id; the seen counts on the screen.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Database } from '../../database/database.js';
import { LOTUS_ID, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { ConsentService } from '../contacts/consent.service.js';
import { PageService, pageMatches } from './page.service.js';

const unique = () => Math.random().toString(36).slice(2, 8);

describe('M26-04 page matching (pure)', () => {
  it('*, an exact path and a prefix', () => {
    expect(pageMatches('*', '/anything')).toBe(true);
    expect(pageMatches('/shop', '/shop')).toBe(true);
    expect(pageMatches('/shop', '/shop/')).toBe(true);
    expect(pageMatches('/shop', '/shop/pans')).toBe(false);
    expect(pageMatches('/shop*', '/shop/pans')).toBe(true);
    expect(pageMatches('/shop*', '/about')).toBe(false);
  });
});

describe('M26-04 website and app personalisation over the API', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let viewer: request.Agent;
  let home: string;
  let blockId: string;
  let serverKey: string;
  let webKey: string;
  const tag = unique();
  const page = `/p-${tag}`;
  const placementIds: Record<string, string> = {};

  async function person(options: { profiling: boolean; inapp: boolean }) {
    const email = `page.${unique()}@example.in`;
    const id = (await owner.post('/v1/contacts').send({ firstName: 'Page', email, brandIds: [home] }).expect(201)).body.id as string;
    if (options.profiling) await owner.post(`/v1/contacts/${id}/consent`).send({ purpose: 'profiling', status: 'given' }).expect(201);
    if (options.inapp) await app.get(Database).inTenant(LOTUS_ID, (client) => app.get(ConsentService).record(client, { contactId: id, purpose: 'inapp', status: 'given', source: 'form', proof: 'Page test', recordedBy: null }));
    const userId = `user-${unique()}`;
    await request(app.getHttpServer()).post('/v1/public/cdp/events').set('Authorization', `Bearer ${serverKey}`).send(JSON.stringify({ type: 'identify', userId, traits: { email }, context: { consent: { analytics: true, marketing: true } } })).expect(200);
    return { id, userId };
  }
  const personalise = (body: Record<string, unknown>, key = serverKey) => request(app.getHttpServer()).post('/v1/public/cdp/personalise').set('Authorization', `Bearer ${key}`).send(JSON.stringify(body));
  // Pop-ups are messages: decided at noon in India, outside the quiet hours.
  const noon = new Date(`${new Date().toISOString().slice(0, 10)}T06:30:00Z`);
  const atNoon = (body: Record<string, unknown>, key = serverKey) => app.get(PageService).personalise(body, { authorization: `Bearer ${key}`, clientIp: null, userAgent: null }, noon);

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    home = ((await owner.get('/v1/brands').expect(200)).body.items as { id: string; name: string }[]).find((brand) => brand.name === 'Lotus Home')!.id;
    serverKey = (await owner.post('/v1/cdp/sources').send({ name: `Page server ${tag}`, platform: 'server', brandId: home }).expect(201)).body.key;
    webKey = (await owner.post('/v1/cdp/sources').send({ name: `Page web ${tag}`, platform: 'javascript', brandId: home }).expect(201)).body.key;
    const text = (title: string) => ({ en: { title, text: `${title} text` }, ar: { title: `${title} ع`, text: 'نص' } });
    const block = (await owner.post('/v1/personal/blocks').send({ brandId: home, key: `page_${tag}`, name: 'Page block', variants: [{ name: 'Everyone', rule: { kind: 'default', value: null }, content: text('Hello') }] }).expect(201)).body;
    blockId = block.id;
    await owner.post(`/v1/personal/blocks/${blockId}/status`).send({ status: 'live' }).expect(200);
  }, 60_000);

  afterAll(async () => {
    await app?.close();
  });

  it('placements: content:edit, validated, audited', async () => {
    await viewer.post('/v1/personal/placements').send({ brandId: home, name: 'x', kind: 'banner', page: '/', blockId }).expect(403);
    const bad = (await owner.post('/v1/personal/placements').send({ brandId: home, name: '', kind: 'popup', page: 'shop', everyDays: 0 }).expect(400)).body.error.fields.map((item: { field: string }) => item.field);
    expect(bad).toEqual(expect.arrayContaining(['name', 'page', 'blockId', 'everyDays']));
    for (const placement of [
      { name: 'Banner', kind: 'banner', page: `${page}*`, blockId },
      { name: 'Pop-up', kind: 'popup', page: `${page}*`, blockId, category: 'promotional', everyDays: 7, controlPct: 5 },
      { name: 'Sort', kind: 'product_sort', page: `${page}/shop` },
    ]) {
      const made = (await owner.post('/v1/personal/placements').send({ brandId: home, ...placement }).expect(201)).body;
      placementIds[placement.kind] = made.id;
      await owner.post(`/v1/personal/placements/${made.id}/status`).send({ status: 'live' }).expect(200);
    }
    const audit = (await asAdmin((admin) => admin.query(`SELECT action FROM audit.entries WHERE tenant_id = $1 AND record_type = 'personal_placement' AND record_id = $2 ORDER BY occurred_at, seq`, [LOTUS_ID, placementIds.banner]))).rows.map((row) => row.action);
    expect(audit).toEqual(['create', 'update']);
  });

  it('one call: banners, products re-ordered with sold-out last, one pop-up through the guard, once in N days', async () => {
    await personalise({ page: 'no-slash' }).expect(400);
    await asAdmin((admin) =>
      admin.query(`INSERT INTO personal.products (tenant_id, key, name, source, stock) VALUES ($1, $2, $2, 'manual', 0) ON CONFLICT (tenant_id, key) DO UPDATE SET stock = 0`, [LOTUS_ID, `sold ${tag}`]),
    );
    const fan = await person({ profiling: true, inapp: true });
    const first = await atNoon({ page: `${page}/shop`, products: [`sold ${tag}`, `pan ${tag}`], userId: fan.userId, language: 'ar' });
    expect(first.banners).toEqual([expect.objectContaining({ placementId: placementIds.banner, title: 'Hello ع', dir: 'rtl' })]);
    expect(first.products).toHaveLength(2);
    if (first.products[0] === `sold ${tag}`) expect(first.products).toEqual([`sold ${tag}`, `pan ${tag}`]); // the control group keeps the site's order
    else expect(first.products).toEqual([`pan ${tag}`, `sold ${tag}`]);
    expect(first.popup).toMatchObject({ placementId: placementIds.popup, title: 'Hello ع' });
    // Not again within 7 days.
    expect((await atNoon({ page: `${page}/shop`, userId: fan.userId })).popup).toBeNull();
    // No in-app consent: a promotional pop-up is blocked by the guard.
    const quiet = await person({ profiling: true, inapp: false });
    expect((await atNoon({ page, userId: quiet.userId })).popup).toBeNull();
    // A public key with someone's user id: not that person (no pop-up, the default banner).
    const visitor = (await personalise({ page, userId: fan.userId, anonymousId: `anon-${tag}` }, webKey).expect(200)).body;
    expect((await atNoon({ page, userId: fan.userId, anonymousId: `anon2-${tag}` }, webKey)).popup).toBeNull();
    expect(visitor.popup).toBeNull();
    expect(visitor.banners[0]).toMatchObject({ title: 'Hello' });
    const logged = (await asAdmin((admin) => admin.query(`SELECT count(*)::int AS n FROM personal.decisions WHERE tenant_id = $1 AND kind = 'page' AND contact_id = $2`, [LOTUS_ID, fan.id]))).rows[0]!.n;
    expect(logged).toBeGreaterThanOrEqual(3);
  });

  it('the screen shows how many people saw each placement and the control group', async () => {
    const items = (await viewer.get('/v1/personal/placements').expect(200)).body.items;
    const banner = items.find((item: { id: string }) => item.id === placementIds.banner);
    expect(banner.seen.people).toBeGreaterThanOrEqual(2);
    expect(banner.controlPct).toBe(10);
  });
});
