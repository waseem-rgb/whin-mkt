// M21-03: the identity graph through the API — suggestions found from the event log and by the
// batch, with every signal's points; the threshold; dismiss (never suggested again) and merge (the
// contacts merge); who may read and decide; Agency scoping and masking; the Identity card.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AGENCY, LOTUS_ID, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { EventLogService } from '../../eventlog/eventlog.service.js';
import { AuditService } from '../audit/audit.service.js';

const unique = () => Math.random().toString(36).slice(2, 8);
const mobile = () => `+9198${String(Math.floor(10_000_000 + Math.random() * 89_999_999))}`;

describe('M21-03 identity graph', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  let home: string;
  let kids: string;
  const ids: Record<string, string> = {};
  const tag = unique();

  const create = async (key: string, body: Record<string, unknown>) => {
    ids[key] = (await owner.post('/v1/contacts').send(body).expect(201)).body.id;
  };
  const deliverAll = async () => {
    for (let round = 0; round < 200; round += 1) if (!(await app.get(EventLogService).deliver(['cdp.identity'])).delivered) return;
  };
  type Suggestion = { id: string; score: number; foundBy: string; status: string; signals: { code: string; points: number }[]; a: { id: string }; b: { id: string } };
  /** The pair's suggestion (undefined at run time when it is not listed). */
  const pairOf = (items: Suggestion[], left: string, right: string): Suggestion =>
    items.find((item) => [item.a.id, item.b.id].sort().join() === [ids[left], ids[right]].sort().join()) as Suggestion;

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    const brands: { id: string; name: string }[] = (await owner.get('/v1/brands').expect(200)).body.items;
    home = brands.find((brand) => brand.name === 'Lotus Home')!.id;
    kids = brands.find((brand) => brand.name === 'Lotus Kids')!.id;
    await asAdmin((db) => db.query('DELETE FROM cdp.identity_settings WHERE tenant_id = $1', [LOTUS_ID]));
  }, 60_000);

  afterAll(async () => {
    await app?.close();
  });

  it('a new profile is matched through the event log; each suggestion lists its signals and points', async () => {
    const phone = mobile();
    await create('neha', { firstName: 'Neha', lastName: `Verma${tag}`, email: `neha.verma${tag}@gmail.com`, phone, city: 'Pune', brandIds: [home] });
    await create('neha2', { firstName: `Verma${tag}`, lastName: 'Neha', email: `nehaverma${tag}+shop@gmail.com`, phone: mobile(), whatsapp: phone, city: 'pune', brandIds: [kids] });
    await create('deepak', { firstName: 'Deepak', lastName: `Pillaiz${tag}`, email: `d1${tag}@gmail.com`, phone: mobile(), city: 'Chennai', brandIds: [home] });
    await create('deepak2', { firstName: 'Deepak', lastName: `Pillaiz${tag}`, email: `d2${tag}@yahoo.com`, phone: mobile(), city: 'Chennai', brandIds: [home] });
    await deliverAll();

    const list = (await owner.get('/v1/identity/matches').expect(200)).body;
    expect(list).toMatchObject({ threshold: 85, canDecide: true });
    const found = pairOf(list.items, 'neha', 'neha2');
    expect(found).toMatchObject({ score: 100, foundBy: 'event', status: 'open' });
    expect(found.signals).toEqual([
      { code: 'same_phone', points: 60 },
      { code: 'similar_email', points: 40 },
      { code: 'same_name', points: 25 },
      { code: 'same_city', points: 5 },
    ]);
    // Same name and city only (30): below the floor, never kept.
    expect(pairOf(list.items, 'deepak', 'deepak2')).toBeUndefined();
    const stored = (await asAdmin((db) => db.query('SELECT count(*)::int AS n FROM cdp.match_suggestions WHERE contact_a = ANY($1::uuid[]) AND contact_b = ANY($1::uuid[])', [[ids.deepak, ids.deepak2]]))).rows[0];
    expect(stored.n).toBe(0);
    // Nothing was merged by itself.
    const both = (await asAdmin((db) => db.query(`SELECT count(*)::int AS n FROM contacts.contacts WHERE id = ANY($1::uuid[]) AND status = 'active'`, [[ids.neha, ids.neha2]]))).rows[0];
    expect(both.n).toBe(2);
  });

  it('contacts:view reads; contacts:edit decides; Agency sees only pairs inside its brands, and masked linked profiles', async () => {
    const found = pairOf((await owner.get('/v1/identity/matches').expect(200)).body.items, 'neha', 'neha2');
    // The Viewer role has no contacts:view.
    await viewer.get('/v1/identity/matches').expect(403);
    await viewer.get(`/v1/identity/contacts/${ids.neha}`).expect(403);
    await viewer.post(`/v1/identity/matches/${found.id}/dismiss`).expect(403);
    await viewer.post(`/v1/identity/matches/${found.id}/merge`).send({ survivorId: ids.neha }).expect(403);
    await viewer.put('/v1/identity/settings').send({ threshold: 60 }).expect(403);

    // Agency (Lotus Home only): Neha 2 is a Lotus Kids contact.
    expect(pairOf((await agency.get('/v1/identity/matches').expect(200)).body.items, 'neha', 'neha2')).toBeUndefined();
    await agency.post(`/v1/identity/matches/${found.id}/dismiss`).expect(404);
    const card = (await agency.get(`/v1/identity/contacts/${ids.neha}`).expect(200)).body;
    const linked = card.linked.find((item: { id: string }) => item.id === ids.neha2);
    expect(linked).toMatchObject({ relation: 'possible_match', score: 100, masked: true });
    expect(linked.email).toBe(`n***@gmail.com`);
    expect(linked.phone).toMatch(/^\+91\*+\d{4}$/);
    const ownerCard = (await owner.get(`/v1/identity/contacts/${ids.neha}`).expect(200)).body;
    expect(ownerCard.linked.find((item: { id: string }) => item.id === ids.neha2)).toMatchObject({ masked: false, email: `nehaverma${tag}+shop@gmail.com` });
    await agency.get(`/v1/identity/contacts/${ids.neha2}`).expect(404);
  });

  it('the threshold: 50 to 100, audited; a lower one shows weaker pairs', async () => {
    await owner.put('/v1/identity/settings').send({ threshold: 101 }).expect(400);
    await owner.put('/v1/identity/settings').send({ threshold: '90' }).expect(400);
    expect((await owner.put('/v1/identity/settings').send({ threshold: 60 }).expect(200)).body).toEqual({ threshold: 60, canEdit: true });
    const audit = (await asAdmin((db) => db.query(`SELECT before, after FROM audit.entries WHERE tenant_id = $1 AND record_type = 'identity_settings' ORDER BY occurred_at DESC LIMIT 1`, [LOTUS_ID]))).rows[0];
    expect(audit.after).toMatchObject({ threshold: 60 });
    await owner.put('/v1/identity/settings').send({ threshold: 85 }).expect(200);
  });

  it('dismiss: audited and never suggested again, even after a new batch', async () => {
    const found = pairOf((await owner.get('/v1/identity/matches').expect(200)).body.items, 'neha', 'neha2');
    await owner.post(`/v1/identity/matches/${found.id}/dismiss`).expect(200);
    expect((await owner.post(`/v1/identity/matches/${found.id}/dismiss`).expect(409)).body.error.code).toBe('identity_match_closed');
    await owner.post('/v1/identity/matches/scan').expect(200);
    await deliverAll();
    expect(pairOf((await owner.get('/v1/identity/matches').expect(200)).body.items, 'neha', 'neha2')).toBeUndefined();
    const row = (await asAdmin((db) => db.query('SELECT status, decided_by_name FROM cdp.match_suggestions WHERE id = $1', [found.id]))).rows[0];
    expect(row).toEqual({ status: 'dismissed', decided_by_name: 'Priya Sharma' });
    const audit = (await asAdmin((db) => db.query(`SELECT action, after FROM audit.entries WHERE record_type = 'identity_match' AND record_id = $1`, [found.id]))).rows;
    expect(audit).toEqual([expect.objectContaining({ action: 'update', after: expect.objectContaining({ status: 'dismissed' }) })]);
  });

  it('the batch finds pairs too; merging a suggestion merges the contacts and shows on the Identity card', async () => {
    const phone = mobile();
    await create('imran', { firstName: 'Imran', lastName: `Sheikh${tag}`, email: `imran.s${tag}@gmail.com`, phone, city: 'Mumbai', brandIds: [home] });
    await create('imran2', { firstName: 'Imran', lastName: `Shaikh${tag}`, email: `imrans${tag}@gmail.com`, whatsapp: phone, city: 'Mumbai', brandIds: [home] });
    const scan = (await owner.post('/v1/identity/matches/scan').expect(200)).body;
    expect(scan.checked).toBeGreaterThan(0);
    const found = pairOf((await owner.get('/v1/identity/matches').expect(200)).body.items, 'imran', 'imran2');
    expect(found.score).toBe(100); // 60 + 40 + 15 + 5, capped
    expect(found.signals.map((signal: { code: string }) => signal.code)).toEqual(['same_phone', 'similar_email', 'similar_name', 'same_city']);

    await owner.post(`/v1/identity/matches/${found.id}/merge`).send({ survivorId: ids.deepak }).expect(400);
    expect((await owner.post(`/v1/identity/matches/${found.id}/merge`).send({ survivorId: ids.imran }).expect(200)).body).toEqual({ survivorId: ids.imran });
    const merged = (await asAdmin((db) => db.query('SELECT status, merged_into FROM contacts.contacts WHERE id = $1', [ids.imran2]))).rows[0];
    expect(merged).toEqual({ status: 'archived', merged_into: ids.imran });
    expect((await asAdmin((db) => db.query('SELECT status FROM cdp.match_suggestions WHERE id = $1', [found.id]))).rows[0].status).toBe('merged');
    const card = (await owner.get(`/v1/identity/contacts/${ids.imran}`).expect(200)).body;
    expect(card.linked).toEqual([expect.objectContaining({ id: ids.imran2, relation: 'merged_into_this', masked: false })]);
    // A CRM link left connected by an earlier test file may add a crm_id in the background: not what this checks.
    expect(card.identifiers.map((item: { kind: string }) => item.kind).filter((kind: string) => kind !== 'crm_id')).toEqual(['email', 'phone']); // the WhatsApp number taken over is the same as the phone
  });

  it('fix round 1: merging a suggestion is one transaction — a failure leaves both contacts, the open suggestion and no audit entry', async () => {
    const phone = mobile();
    await create('ola', { firstName: 'Ola', lastName: `Nair${tag}`, email: `ola.n${tag}@gmail.com`, phone, city: 'Kochi', brandIds: [home] });
    await create('ola2', { firstName: 'Ola', lastName: `Nayar${tag}`, email: `olan${tag}@gmail.com`, whatsapp: phone, city: 'Kochi', brandIds: [home] });
    const [a, b] = [ids.ola!, ids.ola2!].sort();
    const suggestion = (await asAdmin((db) => db.query<{ id: string }>(`INSERT INTO cdp.match_suggestions (tenant_id, contact_a, contact_b, score, signals, found_by) VALUES ($1, $2, $3, 95, '[{"code":"same_phone","points":60}]', 'scan') RETURNING id`, [LOTUS_ID, a, b]))).rows[0]!.id;
    const audit = app.get(AuditService);
    const original = audit.record.bind(audit);
    const spy = vi.spyOn(audit, 'record').mockImplementation(async (client, entry) => {
      if (entry.record.type === 'identity_match') throw new Error('audit store down');
      return original(client, entry);
    });
    try {
      await owner.post(`/v1/identity/matches/${suggestion}/merge`).send({ survivorId: ids.ola }).expect(500);
    } finally {
      spy.mockRestore();
    }
    const people = (await asAdmin((db) => db.query('SELECT status, merged_into FROM contacts.contacts WHERE id = ANY($1::uuid[])', [[ids.ola, ids.ola2]]))).rows;
    expect(people).toEqual([{ status: 'active', merged_into: null }, { status: 'active', merged_into: null }]);
    expect((await asAdmin((db) => db.query('SELECT status FROM cdp.match_suggestions WHERE id = $1', [suggestion]))).rows[0].status).toBe('open');
    expect((await asAdmin((db) => db.query('SELECT 1 FROM contacts.merges WHERE suggestion_id = $1', [suggestion]))).rowCount).toBe(0);
    expect((await asAdmin((db) => db.query(`SELECT 1 FROM audit.entries WHERE record_type = 'identity_match' AND record_id = $1`, [suggestion]))).rowCount).toBe(0);
    // It works once the audit log answers again.
    await owner.post(`/v1/identity/matches/${suggestion}/merge`).send({ survivorId: ids.ola }).expect(200);
    expect((await asAdmin((db) => db.query('SELECT status FROM cdp.match_suggestions WHERE id = $1', [suggestion]))).rows[0].status).toBe('merged');
  });

  it('identifiers from the Events API: user id and device (hashed) with where and when first seen', async () => {
    const brandId = home;
    const key = (await owner.post('/v1/cdp/sources').send({ name: `Identity ${tag}`, platform: 'server', brandId }).expect(201)).body.key;
    await request(app.getHttpServer())
      .post('/v1/public/cdp/events')
      .set('Authorization', `Bearer ${key}`)
      .send(JSON.stringify({ type: 'identify', userId: `u-neha-${tag}`, anonymousId: `anon-${tag}-neha`, traits: { email: `neha.verma${tag}@gmail.com` }, context: { device: { id: `device-${tag}-0001` }, consent: { analytics: true, marketing: true } } }))
      .expect(200);
    const card = (await owner.get(`/v1/identity/contacts/${ids.neha}`).expect(200)).body;
    const byKind = Object.fromEntries(card.identifiers.map((item: { kind: string }) => [item.kind, item]));
    expect(byKind.user_id).toMatchObject({ value: `u-neha-${tag}`, where: `Identity ${tag}`, linkedVia: 'server_identify' });
    expect(byKind.device_id.value).toMatch(/^…[0-9a-f]{8}$/);
    expect(byKind.anonymous_id.firstSeenAt).toEqual(expect.any(String));
    // The raw device id is never kept.
    const raw = (await asAdmin((db) => db.query(`SELECT count(*)::int AS n FROM cdp.events WHERE context::text LIKE $1`, [`%device-${tag}%`]))).rows[0];
    expect(raw.n).toBe(0);
  });
});
