// M21-04: every merge keeps a record and can be undone. Unmerge brings the other person back with
// their values, timeline, visitors-like rows (CDP identifiers), list memberships; the survivor's
// values return unless changed since (kept and listed); consent never becomes more permissive;
// both timelines and the audit log; refused after a later merge of the same people.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LOTUS_ID, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';

const unique = () => Math.random().toString(36).slice(2, 8);
const mobile = () => `+9197${String(Math.floor(10_000_000 + Math.random() * 89_999_999))}`;

describe('M21-04 merge and unmerge', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let viewer: request.Agent;
  let listId: string;

  const create = async (body: Record<string, unknown>) => (await owner.post('/v1/contacts').send({ lastName: `Unm${unique()}`, ...body }).expect(201)).body as { id: string; displayName: string };
  const consentOf = async (id: string) => (await owner.get(`/v1/contacts/${id}/consent`).expect(200)).body.current;
  const timeline = async (id: string) => ((await owner.get(`/v1/contacts/${id}/events`).expect(200)).body.items as { type: string }[]).map((item) => item.type);

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    listId = (await asAdmin((db) => db.query<{ id: string }>(`INSERT INTO segments.segments (tenant_id, kind, name, marketable_for) VALUES ($1, 'list', $2, '{}') RETURNING id`, [LOTUS_ID, `Unmerge list ${unique()}`]))).rows[0]!.id;
  }, 60_000);

  afterAll(async () => {
    await app?.close();
  });

  it('a merge keeps a record; unmerge brings the other person back and keeps later changes', async () => {
    const survivor = await create({ firstName: 'Sara', email: `sara.${unique()}@example.in`, city: 'Pune', tags: ['vip'] });
    const otherPhone = mobile();
    const merged = await create({ firstName: 'Sarah', email: `sarah.${unique()}@example.in`, phone: otherPhone, whatsapp: otherPhone, city: 'Delhi', tags: ['webinar'] });
    // The other person's own things: a page visit, a list, a user id, email and WhatsApp consent.
    await owner.post(`/v1/contacts/${merged.id}/events`).send({ type: 'page_visit', summary: { page: '/sale' } }).expect(201);
    await asAdmin(async (db) => {
      await db.query('INSERT INTO segments.list_members (tenant_id, list_id, contact_id) VALUES ($1, $2, $3)', [LOTUS_ID, listId, merged.id]);
      await db.query(`INSERT INTO cdp.identifiers (tenant_id, kind, value, contact_id, linked_via) VALUES ($1, 'user_id', $2, $3, 'server_identify')`, [LOTUS_ID, `u-${unique()}`, merged.id]);
    });
    const earlier = new Date(Date.now() - 86_400_000).toISOString();
    await owner.post(`/v1/contacts/${merged.id}/consent`).send({ purpose: 'email', status: 'given', occurredAt: earlier }).expect(201);
    await owner.post(`/v1/contacts/${merged.id}/consent`).send({ purpose: 'whatsapp', status: 'given', occurredAt: earlier }).expect(201);

    await owner.post('/v1/contacts/merge').send({ survivorId: survivor.id, mergedId: merged.id, origin: 'fax' }).expect(400);
    await owner.post('/v1/contacts/merge').send({ survivorId: survivor.id, mergedId: merged.id, origin: 'duplicates' }).expect(200);
    const history = (await owner.get(`/v1/contacts/${survivor.id}/merges`).expect(200)).body;
    expect(history.canUndo).toBe(true);
    const record = history.items[0];
    expect(record).toMatchObject({ role: 'survivor', origin: 'duplicates', status: 'active', canUndo: true, other: { id: merged.id }, mergedBy: 'Priya Sharma' });
    expect(record.moved).toMatchObject({ lists: 1, identifiers: 1 });
    expect(record.moved.events).toBeGreaterThanOrEqual(2);
    expect(record.moved.consentCopied).toBe(2);
    expect((await owner.get(`/v1/contacts/${merged.id}/merges`).expect(200)).body.items[0]).toMatchObject({ role: 'merged', canUndo: false });
    expect(await timeline(merged.id)).toContain('merged_into');
    expect((await consentOf(survivor.id)).email).toBe('given'); // copied from Sarah

    // After the merge: the city changes, and WhatsApp is withdrawn on the merged profile.
    await owner.patch(`/v1/contacts/${survivor.id}`).send({ city: 'Mumbai' }).expect(200);
    await owner.post(`/v1/contacts/${survivor.id}/consent`).send({ purpose: 'whatsapp', status: 'withdrawn' }).expect(201);

    await viewer.post(`/v1/contacts/${survivor.id}/merges/${record.id}/undo`).expect(403);
    await owner.post(`/v1/contacts/${merged.id}/merges/${record.id}/undo`).expect(404);
    const undone = (await owner.post(`/v1/contacts/${survivor.id}/merges/${record.id}/undo`).expect(200)).body;
    expect(undone.keptChanges).toContain('city');
    expect(undone.survivor).toMatchObject({ city: 'Mumbai', phone: null, whatsapp: null, tags: ['vip'] });
    expect(undone.restored).toMatchObject({ id: merged.id, status: 'active', mergedInto: null, phone: otherPhone, city: 'Delhi', tags: ['webinar'] });

    // Rows moved back; the list membership is the other person's again.
    expect(await timeline(merged.id)).toEqual(expect.arrayContaining(['page_visit', 'created', 'merged_into', 'unmerged']));
    expect(await timeline(survivor.id)).toEqual(expect.arrayContaining(['merged', 'unmerged']));
    expect(await timeline(survivor.id)).not.toContain('page_visit');
    const members = (await asAdmin((db) => db.query('SELECT contact_id FROM segments.list_members WHERE list_id = $1', [listId]))).rows.map((row) => row.contact_id);
    expect(members).toEqual([merged.id]);
    const ids = (await asAdmin((db) => db.query(`SELECT contact_id, linked_via FROM cdp.identifiers WHERE contact_id = ANY($1::uuid[])`, [[survivor.id, merged.id]]))).rows;
    expect(ids).toEqual([{ contact_id: merged.id, linked_via: 'unmerge' }]);

    // Consent: never more permissive. Sara's email "given" came only from Sarah: her earlier choice
    // (none) is recorded again as withdrawn; the WhatsApp withdrawal after the merge applies to both.
    expect(undone.consentRecorded).toBe(2);
    expect((await consentOf(survivor.id)).email).toBe('withdrawn');
    expect((await consentOf(merged.id)).email).toBe('given');
    expect((await consentOf(merged.id)).whatsapp).toBe('withdrawn');
    const copies = (await asAdmin((db) => db.query('SELECT count(*)::int AS n FROM contacts.consent_records WHERE contact_id = $1 AND copied_from IS NOT NULL', [survivor.id]))).rows[0];
    expect(copies.n).toBe(2); // the ledger keeps the copies

    const audit = (await asAdmin((db) => db.query(`SELECT action, record_id FROM audit.entries WHERE tenant_id = $1 AND action IN ('merge', 'unmerge') AND record_id = ANY($2::text[]) ORDER BY occurred_at`, [LOTUS_ID, [survivor.id, merged.id]]))).rows;
    expect(audit[0]).toEqual({ action: 'merge', record_id: survivor.id });
    expect(audit.slice(1)).toEqual(expect.arrayContaining([{ action: 'unmerge', record_id: survivor.id }, { action: 'unmerge', record_id: merged.id }]));
    expect(audit).toHaveLength(3);
    // Segments are refreshed for both (queued by the contact changes).
    const queued = (await asAdmin((db) => db.query('SELECT DISTINCT contact_id FROM segments.changes WHERE contact_id = ANY($1::uuid[])', [[survivor.id, merged.id]]))).rows.length;
    expect(queued).toBeGreaterThan(0);

    expect((await owner.post(`/v1/contacts/${survivor.id}/merges/${record.id}/undo`).expect(409)).body.error.code).toBe('unmerge_done');
    expect((await owner.get(`/v1/contacts/${survivor.id}/merges`).expect(200)).body.items[0]).toMatchObject({ status: 'undone', undoneBy: 'Priya Sharma', keptChanges: ['city'], canUndo: false });
  });

  it('refuses to undo a merge followed by a later merge of the same people, until that one is undone', async () => {
    const a = await create({ firstName: 'Anil', email: `anil.${unique()}@example.in` });
    const b = await create({ firstName: 'Bina', email: `bina.${unique()}@example.in` });
    const c = await create({ firstName: 'Chet', email: `chet.${unique()}@example.in` });
    await owner.post('/v1/contacts/merge').send({ survivorId: b.id, mergedId: a.id }).expect(200);
    await owner.post('/v1/contacts/merge').send({ survivorId: b.id, mergedId: c.id }).expect(200);
    const items = (await owner.get(`/v1/contacts/${b.id}/merges`).expect(200)).body.items as { id: string; other: { id: string }; canUndo: boolean; undoBlockedBy: string | null; origin: string }[];
    const first = items.find((item) => item.other.id === a.id)!;
    const second = items.find((item) => item.other.id === c.id)!;
    expect(first).toMatchObject({ canUndo: false, undoBlockedBy: c.displayName, origin: 'manual' });
    const refused = (await owner.post(`/v1/contacts/${b.id}/merges/${first.id}/undo`).expect(409)).body.error;
    expect(refused.code).toBe('unmerge_later_merge');
    await owner.post(`/v1/contacts/${b.id}/merges/${second.id}/undo`).expect(200);
    await owner.post(`/v1/contacts/${b.id}/merges/${first.id}/undo`).expect(200);
    const statuses = (await asAdmin((db) => db.query(`SELECT status FROM contacts.contacts WHERE id = ANY($1::uuid[])`, [[a.id, b.id, c.id]]))).rows.map((row) => row.status);
    expect(statuses).toEqual(['active', 'active', 'active']);
  });

  it('a merge from a possible match: undoing it marks the pair as different people', async () => {
    const phone = mobile();
    const left = await create({ firstName: 'Mira', email: `mira.${unique()}@gmail.com`, phone, city: 'Agra' });
    const right = await create({ firstName: 'Meera', email: `meera.${unique()}@yahoo.com`, whatsapp: phone, city: 'Agra' });
    const [a, b] = [left.id, right.id].sort();
    const suggestion = (await asAdmin((db) => db.query<{ id: string }>(`INSERT INTO cdp.match_suggestions (tenant_id, contact_a, contact_b, score, signals, found_by) VALUES ($1, $2, $3, 90, '[{"code":"same_phone","points":60}]', 'scan') RETURNING id`, [LOTUS_ID, a, b]))).rows[0]!.id;
    await owner.put('/v1/identity/settings').send({ threshold: 85 }).expect(200);
    await owner.post(`/v1/identity/matches/${suggestion}/merge`).send({ survivorId: left.id }).expect(200);
    const record = (await owner.get(`/v1/contacts/${left.id}/merges`).expect(200)).body.items[0];
    expect(record.origin).toBe('match_suggestion');
    await owner.post(`/v1/contacts/${left.id}/merges/${record.id}/undo`).expect(200);
    const status = (await asAdmin((db) => db.query('SELECT status FROM cdp.match_suggestions WHERE id = $1', [suggestion]))).rows[0].status;
    expect(status).toBe('dismissed');
  });

  it('fix round 1: erasing a person clears both people\'s values from their merge records and the other timeline', async () => {
    const tag = unique();
    const kept = await create({ firstName: 'Kavya', email: `kavya.${tag}@example.in`, city: 'Kochi' });
    const gone = await create({ firstName: 'Gopal', email: `gopal.${tag}@example.in`, city: 'Goa' });
    await owner.post('/v1/contacts/merge').send({ survivorId: kept.id, mergedId: gone.id }).expect(200);
    const record = (await owner.get(`/v1/contacts/${kept.id}/merges`).expect(200)).body.items[0];
    await owner.post(`/v1/contacts/${kept.id}/merges/${record.id}/undo`).expect(200);
    // Gopal (back as his own contact) asks to be erased.
    const request = (await owner.post('/v1/privacy/requests').send({ contactId: gone.id, type: 'erasure', receivedVia: 'email' }).expect(201)).body;
    await owner.post(`/v1/privacy/requests/${request.id}/erase`).send({ confirm: 'ERASE' }).expect(200);
    const row = (await asAdmin((db) => db.query('SELECT * FROM contacts.merges WHERE id = $1', [record.id]))).rows[0];
    expect(row).toMatchObject({ survivor_before: {}, merged_before: {}, survivor_after: {}, survivor_consent: {} });
    expect(row.erased_at).not.toBeNull();
    expect(row.undo_result.keptChanges).toBeUndefined();
    expect(JSON.stringify(row)).not.toMatch(new RegExp(`Gopal|gopal\\.${tag}|Goa|Kavya|kavya\\.${tag}|Kochi`));
    // Kavya's merged / unmerged timeline entries that named him are blanked.
    const named = (await asAdmin((db) => db.query(`SELECT summary FROM contacts.events WHERE contact_id = $1 AND type IN ('merged', 'unmerged') ORDER BY seq`, [kept.id]))).rows;
    expect(named).toEqual([{ summary: { erased: true } }, { summary: { erased: true } }]);
    // The erase audit entry counts the cleared merge records.
    const audit = (await asAdmin((db) => db.query(`SELECT after FROM audit.entries WHERE tenant_id = $1 AND record_id = $2 AND action = 'erase'`, [LOTUS_ID, gone.id]))).rows[0];
    expect(audit.after.mergeRecordsCleared).toBe(1);
  });
});
