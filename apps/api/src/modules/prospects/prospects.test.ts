// M18-01 (WD-230) the Google Maps business finder through the API with the local practice finder:
// search (words checked, results, next page, saved flags), the daily cap, saving prospects (only
// the place ID kept; duplicates; a practice ID never saved as Google's), the list reading details
// back, remove, roles (Viewer reads, Marketer saves, Agency needs a brand), audit and tenant isolation.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DESERT_OWNER, LOTUS_MANAGER, LOTUS_MARKETER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { MockPlacesClient } from './places-provider.js';

describe('Business finder and prospects (M18-01)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let manager: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let desert: request.Agent;

  const clean = () => asAdmin((client) => client.query('DELETE FROM prospects.places; DELETE FROM prospects.searches;'));

  beforeAll(async () => {
    await resetSignInLimits();
    await clean();
    app = await createTestApp(mailer);
    manager = await signedIn(app, mailer, LOTUS_MANAGER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    desert = await signedIn(app, mailer, DESERT_OWNER);
  });
  beforeEach(clean);
  afterAll(async () => {
    await clean();
    await app.close();
  });

  it('the practice finder answers the same businesses for the same words, with a next page; words are checked', async () => {
    const status = await marketer.get('/v1/prospects/finder').expect(200);
    expect(status.body).toMatchObject({ mode: 'mock', dailyCap: 100, usedToday: 0, canSearch: true });

    const missing = await marketer.post('/v1/prospects/search').send({ what: 'x', where: '' }).expect(400);
    expect(missing.body.error.fields.map((field: { field: string }) => field.field).sort()).toEqual(['what', 'where']);

    const first = await marketer.post('/v1/prospects/search').send({ what: 'interior designers', where: 'Pune' }).expect(200);
    expect(first.body.provider).toBe('mock');
    expect(first.body.results).toHaveLength(20);
    expect(first.body.results[0]).toMatchObject({ category: 'Interior Designer', savedId: null });
    expect(first.body.results[0].address).toContain('Pune');
    expect(first.body.results[0].phone).toMatch(/^\+91 99999 \d{5}$/);
    expect(first.body.usedToday).toBe(1);
    const again = await marketer.post('/v1/prospects/search').send({ what: 'interior designers', where: 'Pune' }).expect(200);
    expect(again.body.results.map((r: { placeId: string }) => r.placeId)).toEqual(first.body.results.map((r: { placeId: string }) => r.placeId));
    const next = await marketer.post('/v1/prospects/search').send({ what: 'interior designers', where: 'Pune', pageToken: first.body.nextPageToken }).expect(200);
    expect(next.body.results).toHaveLength(8);
    expect(next.body.nextPageToken).toBeNull();
    // Every search is counted (for the cap and, later, the wallet), with its words and result count.
    const searches = await asAdmin((client) => client.query<{ search_text: string; results: number; provider: string }>('SELECT search_text, results, provider FROM prospects.searches ORDER BY created_at'));
    expect(searches.rows.map((row) => row.results)).toEqual([20, 20, 8]);
    expect(searches.rows[0]).toMatchObject({ search_text: 'interior designers in Pune', provider: 'mock' });
  });

  it('the daily cap stops searching for the company', async () => {
    const userId = (await asAdmin((client) => client.query<{ id: string }>(`SELECT id FROM identity.users WHERE email = $1`, [LOTUS_MARKETER]))).rows[0]!.id;
    const tenantId = (await asAdmin((client) => client.query<{ tenant_id: string }>(`SELECT m.tenant_id FROM identity.memberships m JOIN identity.users u ON u.id = m.user_id WHERE u.email = $1 LIMIT 1`, [LOTUS_MARKETER]))).rows[0]!.tenant_id;
    await asAdmin((client) => client.query(`INSERT INTO prospects.searches (tenant_id, user_id, search_text, provider, results) SELECT $1, $2, 'filler', 'mock', 0 FROM generate_series(1, 100)`, [tenantId, userId]));
    const refused = await marketer.post('/v1/prospects/search').send({ what: 'cafes', where: 'Pune' }).expect(429);
    expect(refused.body.error.code).toBe('business_finder_cap_reached');
    const status = await manager.get('/v1/prospects/finder').expect(200);
    expect(status.body).toMatchObject({ usedToday: 100, canSearch: false });
    // Another company is not affected.
    await desert.post('/v1/prospects/search').send({ what: 'cafes', where: 'Dubai Marina' }).expect(200);
  });

  it('saves chosen businesses as prospects (place ID only), skips ones already saved, reads details back and removes', async () => {
    const found = await marketer.post('/v1/prospects/search').send({ what: 'caterers', where: 'Mumbai' }).expect(200);
    const ids = found.body.results.slice(0, 3).map((r: { placeId: string }) => r.placeId);
    const saved = await marketer.post('/v1/prospects').send({ placeIds: ids, searchText: 'caterers in Mumbai' }).expect(201);
    expect(saved.body).toEqual({ saved: 3, already: 0 });
    const twice = await marketer.post('/v1/prospects').send({ placeIds: ids.slice(0, 2) }).expect(201);
    expect(twice.body).toEqual({ saved: 0, already: 2 });

    // Only the place ID and our own work are stored: no name, phone or address columns exist.
    const columns = await asAdmin((client) => client.query<{ column_name: string }>(`SELECT column_name FROM information_schema.columns WHERE table_schema = 'prospects' AND table_name = 'places'`));
    expect(columns.rows.map((row) => row.column_name)).not.toEqual(expect.arrayContaining(['name']));
    expect(columns.rows.map((row) => row.column_name).some((name) => /phone|address|website/.test(name))).toBe(false);

    // The next search marks them as saved.
    const marked = await marketer.post('/v1/prospects/search').send({ what: 'caterers', where: 'Mumbai' }).expect(200);
    expect(marked.body.results.filter((r: { savedId: string | null }) => r.savedId).length).toBe(3);

    // The Viewer reads the list, with details read from the finder now.
    const list = await viewer.get('/v1/prospects').expect(200);
    expect(list.body.total).toBe(3);
    expect(list.body.items[0]).toMatchObject({ status: 'new', provider: 'mock', owner: { name: expect.any(String) }, searchText: 'caterers in Mumbai' });
    expect(list.body.items[0].place).toMatchObject({ name: expect.stringContaining('Caterer'), address: expect.stringContaining('Mumbai'), area: 'Mumbai', phoneType: 'mobile' });
    expect(list.body.items[0].phoneCheck).toBe('mobile');
    await viewer.post('/v1/prospects/search').send({ what: 'caterers', where: 'Mumbai' }).expect(403);
    await viewer.post('/v1/prospects').send({ placeIds: ids }).expect(403);

    // Audit: one entry for the save.
    const audit = await asAdmin((client) => client.query<{ action: string }>(`SELECT action FROM audit.entries WHERE record_type = 'prospect' ORDER BY occurred_at`));
    expect(audit.rows.map((row) => row.action)).toContain('create');

    // Remove one; a converted one is kept.
    await marketer.delete(`/v1/prospects/${list.body.items[0].id}`).expect(204);
    await asAdmin((client) => client.query(`UPDATE prospects.places SET status = 'converted' WHERE id = $1`, [list.body.items[1].id]));
    const kept = await marketer.delete(`/v1/prospects/${list.body.items[1].id}`).expect(409);
    expect(kept.body.error.code).toBe('prospect_converted');
    expect((await viewer.get('/v1/prospects').expect(200)).body.total).toBe(2);
  });

  it('refuses bad IDs (a Google-looking ID while the practice finder is on, too many, unknown campaign) and keeps companies apart', async () => {
    await marketer.post('/v1/prospects').send({ placeIds: ['ChIJN1t_tDeuEmsRUsoyG83frY4'] }).expect(400);
    await marketer.post('/v1/prospects').send({ placeIds: [] }).expect(400);
    await marketer.post('/v1/prospects').send({ placeIds: Array.from({ length: 51 }, (_, i) => `mock_x_${i}`) }).expect(400);
    const found = await marketer.post('/v1/prospects/search').send({ what: 'florists', where: 'Pune' }).expect(200);
    const one = found.body.results[0].placeId;
    const badCampaign = await marketer.post('/v1/prospects').send({ placeIds: [one], campaignId: '00000000-0000-4000-8000-000000000000' }).expect(400);
    expect(badCampaign.body.error.fields[0].field).toBe('campaignId');
    await marketer.post('/v1/prospects').send({ placeIds: [one] }).expect(201);
    // Desert Bloom sees none of Lotus Retail's prospects and cannot remove them.
    expect((await desert.get('/v1/prospects').expect(200)).body.total).toBe(0);
    const lotusId = (await viewer.get('/v1/prospects').expect(200)).body.items[0].id;
    await desert.delete(`/v1/prospects/${lotusId}`).expect(404);
  });

  it('the practice finder never makes a real-looking business and reads a saved ID back after a restart', async () => {
    const mock = new MockPlacesClient();
    const answer = await mock.search({ text: 'bakeries in Dubai Marina', regionCode: 'AE', language: 'en' });
    expect(answer.places.every((place) => place.phone!.startsWith('+971 50 000 ') && (place.website === null || place.website.endsWith('.example')))).toBe(true);
    const fresh = new MockPlacesClient();
    const back = await fresh.details([answer.places[3]!.placeId]);
    expect(back.get(answer.places[3]!.placeId)).toEqual(answer.places[3]);
  });
});
