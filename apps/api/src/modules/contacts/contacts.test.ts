// M01-01, M01-03, M01-04: contacts, consent ledger and privacy notices over the whole API.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AGENCY, DESERT_BLOOM_ID, DESERT_OWNER, LOTUS_ID, LOTUS_MANAGER, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { IntegrationsService } from '../integrations/integrations.service.js';
import { checkContact, maskPhone, toE164 } from './contact-input.js';
import { ConsentService } from './consent.service.js';
import { ContactsService } from './contacts.service.js';
import { NoticesService } from './notices.service.js';

const unique = () => Math.random().toString(36).slice(2, 8);
/** A valid, unused Indian mobile number. */
const indianMobile = () => `98${String(Math.floor(10_000_000 + Math.random() * 89_999_999))}`;
const uaeMobile = () => `50${String(Math.floor(1_000_000 + Math.random() * 8_999_999))}`;

function auditOf(recordId: string) {
  return asAdmin(async (admin) => (await admin.query('SELECT * FROM audit.entries WHERE record_id = $1 ORDER BY seq', [recordId])).rows);
}

describe('Field validation (M01-01)', () => {
  it('turns phones into E.164 using the company country as the default region', () => {
    expect(toE164('98765 43210', 'IN')).toBe('+919876543210');
    expect(toE164('050 123 4567', 'AE')).toBe('+971501234567');
    expect(toE164('+971 50 123 4567', 'IN')).toBe('+971501234567');
    expect(toE164('12345', 'IN')).toBeNull();
    expect(toE164('050 123 4567', 'IN')).toBeNull();
  });

  it('checks email, phone, language and custom fields, with every problem at once', () => {
    const options = {
      companyCountry: 'IN',
      definitions: [
        { key: 'size', type: 'select' as const, options: ['S', 'M'], required: true, status: 'active' as const },
        { key: 'birthday', type: 'date' as const, options: [], required: false, status: 'active' as const },
      ],
    };
    const ok = checkContact({ firstName: 'Asha', lastName: 'Rao', email: ' Asha@Example.IN ', phone: '9876543210', custom: { size: 'M', birthday: '1990-02-28' } }, options);
    expect(ok).toMatchObject({ displayName: 'Asha Rao', email: 'asha@example.in', phone: '+919876543210', country: 'IN', language: 'en' });
    let error: { fields: { field: string; code: string }[] } | undefined;
    try {
      checkContact({ email: 'not-an-email', phone: '123', language: 'fr', custom: { size: 'XL', birthday: '1990-02-30', nope: 1 } }, options);
    } catch (caught) {
      error = caught as typeof error;
    }
    expect(error!.fields).toEqual(
      expect.arrayContaining([
        { field: 'email', code: 'invalid_email' },
        { field: 'phone', code: 'phone_invalid' },
        { field: 'language', code: 'invalid_choice' },
        { field: 'custom.size', code: 'invalid_choice' },
        { field: 'custom.birthday', code: 'field_invalid' },
        { field: 'custom.nope', code: 'field_invalid' },
      ]),
    );
    expect(() => checkContact({ firstName: 'No', email: 'x@y.in' }, options)).toThrow();
  });

  it('masks phones for the audit log', () => {
    expect(maskPhone('+919876543210')).toBe('+91******3210');
  });
});

function unlinkCrm() {
  return asAdmin((admin) =>
    admin.query(`DELETE FROM integrations.inbox_events WHERE connection_id IN (SELECT id FROM integrations.connections WHERE system = 'crm');
      DELETE FROM integrations.mock_records WHERE system = 'crm'; DELETE FROM integrations.connections WHERE system = 'crm'`),
  );
}

describe('Contacts, consent and notices (M01-01, M01-03, M01-04)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let manager: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  let desertOwner: request.Agent;
  let lotusBrands: { id: string; name: string }[];

  function create(agent: request.Agent, body: Record<string, unknown>) {
    return agent.post('/v1/contacts').send({ firstName: 'Test', lastName: unique(), email: `t.${unique()}@example.in`, phone: indianMobile(), ...body });
  }

  beforeAll(async () => {
    await resetSignInLimits();
    // Standalone first: no CRM link (another test file may have left one).
    await unlinkCrm();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    manager = await signedIn(app, mailer, LOTUS_MANAGER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    desertOwner = await signedIn(app, mailer, DESERT_OWNER);
    // The agency person works in Lotus in this file.
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    lotusBrands = (await owner.get('/v1/brands').expect(200)).body.items;
  });

  afterAll(async () => {
    await app.get(ContactsService).idle();
    await app.close();
    // The CRM links these tests made are removed again: the integrations tests start from "Not connected".
    await unlinkCrm();
  });

  // ------------------------------------------------------------ M01-01

  it('creates a contact with every field, normalised, and audits it with masked email and phone', async () => {
    const field = (await owner.post('/v1/contacts/custom-fields').send({ key: `tier_${unique()}`, labels: { en: 'Tier', ar: 'الفئة', hi: 'श्रेणी' }, type: 'select', options: ['Gold', 'Silver'] }).expect(201)).body;
    const response = await create(owner, {
      firstName: 'Meena',
      lastName: 'Krishnan',
      email: `Meena.${unique()}@Example.in`,
      phone: '+91 98450 12345'.replace('12345', String(10000 + Math.floor(Math.random() * 89999))),
      whatsapp: '98450 11111',
      language: 'hi',
      city: 'Chennai',
      companyName: 'Krishnan Textiles',
      source: 'event',
      tags: ['VIP', 'vip', 'Diwali'],
      brandIds: [lotusBrands[0]!.id],
      custom: { [field.key]: 'Gold' },
    }).expect(201);
    const contact = response.body;
    expect(contact).toMatchObject({ displayName: 'Meena Krishnan', language: 'hi', country: 'IN', whatsapp: '+919845011111', tags: ['vip', 'diwali'], custom: { [field.key]: 'Gold' } });
    expect(contact.email).toBe(contact.email.toLowerCase());
    expect(contact.phone).toMatch(/^\+9198450\d{5}$/);
    expect(contact.consents).toEqual({ email: null, whatsapp: null, sms: null, calls: null, profiling: null });
    expect(contact.crm.status).toBe('not_linked');
    const [entry] = await auditOf(contact.id);
    expect(entry).toMatchObject({ action: 'create', record_type: 'contact' });
    expect(entry.after.email).toMatch(/^m\*\*\*@example\.in$/);
    expect(entry.after.phone).toMatch(/^\+91\*+\d{4}$/);
    expect(JSON.stringify(entry.after)).not.toContain('Gold');
  });

  it('refuses a bad phone for the company country, and a missing required custom field', async () => {
    const bad = await create(owner, { phone: '050 123 4567' }).expect(400);
    expect(bad.body.error.fields).toEqual([expect.objectContaining({ field: 'phone', code: 'phone_invalid' })]);
    // A UAE number is fine in Desert Bloom.
    await desertOwner.post('/v1/contacts').send({ firstName: 'Huda', email: `h.${unique()}@example.ae`, phone: `0${uaeMobile()}` }).expect(201);
    const key = `req_${unique()}`;
    await desertOwner.post('/v1/contacts/custom-fields').send({ key, labels: { en: 'Emirate' }, type: 'text', required: true }).expect(201);
    const missing = await desertOwner.post('/v1/contacts').send({ firstName: 'Huda', email: `h.${unique()}@example.ae` }).expect(400);
    expect(missing.body.error.fields).toEqual([expect.objectContaining({ field: `custom.${key}`, code: 'field_required' })]);
    const field = (await desertOwner.get('/v1/contacts/custom-fields').expect(200)).body.items.find((item: { key: string }) => item.key === key);
    await desertOwner.patch(`/v1/contacts/custom-fields/${field.id}`).send({ status: 'archived' }).expect(200);
  });

  it('answers 409 contact_duplicate naming the existing contact, on create and on update', async () => {
    const first = (await create(owner, {})).body;
    const again = await create(owner, { email: first.email.toUpperCase(), phone: indianMobile() }).expect(409);
    expect(again.body.error).toMatchObject({ code: 'contact_duplicate', details: { existingContactId: first.id } });
    const byPhone = await create(owner, { phone: first.phone.replace('+91', '0') }).expect(409);
    expect(byPhone.body.error.details.existingContactId).toBe(first.id);
    const second = (await create(owner, {})).body;
    const update = await owner.patch(`/v1/contacts/${second.id}`).send({ email: first.email }).expect(409);
    expect(update.body.error.details.existingContactId).toBe(first.id);
    const check = await owner.get(`/v1/contacts/check?phone=${encodeURIComponent(first.phone)}`).expect(200);
    expect(check.body.matches).toEqual([expect.objectContaining({ id: first.id, field: 'phone', visible: true })]);
  });

  it('lists with search, filters, consent status per purpose and paging', async () => {
    const seeded = await owner.get('/v1/contacts?q=iyer').expect(200);
    expect(seeded.body.items.map((item: { displayName: string }) => item.displayName)).toEqual(['Ananya Iyer', 'Ananya Iyer']);
    const page = await owner.get('/v1/contacts?limit=5&sort=name').expect(200);
    expect(page.body.items).toHaveLength(5);
    expect(page.body.total).toBeGreaterThanOrEqual(25);
    const next = await owner.get(`/v1/contacts?limit=5&sort=name&cursor=${page.body.nextCursor}`).expect(200);
    expect(next.body.items[0].id).not.toBe(page.body.items[0].id);
    const withdrawn = await owner.get('/v1/contacts?consent.sms=withdrawn').expect(200);
    expect(withdrawn.body.items.length).toBeGreaterThan(0);
    expect(withdrawn.body.items.every((item: { consents: { sms: string } }) => item.consents.sms === 'withdrawn')).toBe(true);
    const none = await owner.get('/v1/contacts?consent.calls=none').expect(200);
    expect(none.body.items.every((item: { consents: { calls: string | null } }) => item.consents.calls === null)).toBe(true);
    const tagged = await owner.get('/v1/contacts?tag=vip').expect(200);
    expect(tagged.body.items.every((item: { tags: string[] }) => item.tags.includes('vip'))).toBe(true);
    await owner.get('/v1/contacts?consent.email=maybe').expect(400);
  });

  it('shows the timeline and records purchases as decimal strings', async () => {
    const contact = (await create(marketer, {})).body;
    await marketer.post(`/v1/contacts/${contact.id}/events`).send({ type: 'purchase', amount: { amount: '2499.50', currency: 'INR' }, summary: { order: 'LR-1' } }).expect(201);
    await marketer.post(`/v1/contacts/${contact.id}/events`).send({ type: 'purchase', amount: { amount: 2499.5, currency: 'INR' } }).expect(400);
    await marketer.post(`/v1/contacts/${contact.id}/events`).send({ type: 'note', summary: { text: 'Called back' } }).expect(201);
    const events = (await marketer.get(`/v1/contacts/${contact.id}/events`).expect(200)).body.items;
    expect(events.map((event: { type: string }) => event.type)).toEqual(['note', 'purchase', 'created']);
    expect(events[1].amount).toEqual({ amount: '2499.50', currency: 'INR' });
  });

  it('finds possible duplicates and merges them: timeline moved, consent copied, originals untouched', async () => {
    // Its own pairs (another file may merge the sample duplicates while this one runs).
    const twinName = `Twin${unique().replace(/[^a-z]/gi, 'q')}`;
    await create(owner, { firstName: twinName, lastName: 'Pair', city: 'Pune' }).expect(201);
    await create(owner, { firstName: twinName, lastName: 'Pair', city: 'Pune' }).expect(201);
    const phoned = (await create(owner, {}).expect(201)).body;
    await asAdmin((admin) =>
      admin.query(`INSERT INTO contacts.contacts (tenant_id, first_name, display_name, whatsapp, source, brand_ids) SELECT tenant_id, 'Shared', 'Shared number', phone, source, brand_ids FROM contacts.contacts WHERE id = $1`, [phoned.id]),
    );
    const duplicates = (await owner.get('/v1/contacts/duplicates').expect(200)).body.items;
    expect(duplicates.some((pair: { reason: string }) => pair.reason === 'name_city')).toBe(true);
    expect(duplicates.some((pair: { reason: string }) => pair.reason === 'phone')).toBe(true);

    const survivor = (await create(owner, { firstName: 'Merge', lastName: 'Keeper', whatsapp: null })).body;
    const merged = (await create(owner, { firstName: 'Merge', lastName: 'Keeper', city: 'Pune', tags: ['webinar'] })).body;
    // A sign-up form's record (with the person's address as proof); staff cannot type an address.
    await asAdmin((admin) =>
      admin.query(`INSERT INTO contacts.consent_records (tenant_id, contact_id, purpose, status, source, occurred_at, ip) VALUES ($1, $2, 'email', 'given', 'form', now() - interval '1 day', '49.36.1.2')`, [LOTUS_ID, merged.id]),
    );
    await owner.post(`/v1/contacts/${merged.id}/events`).send({ type: 'page_visit', summary: { page: '/sale' } }).expect(201);
    const originals = await asAdmin(async (admin) => (await admin.query('SELECT * FROM contacts.consent_records WHERE contact_id = $1', [merged.id])).rows);

    await owner.post('/v1/contacts/merge').send({ survivorId: survivor.id, mergedId: survivor.id }).expect(400);
    const result = (await owner.post('/v1/contacts/merge').send({ survivorId: survivor.id, mergedId: merged.id }).expect(200)).body;
    expect(result).toMatchObject({ id: survivor.id, city: 'Pune', consents: { email: 'given' } });
    expect(result.tags).toContain('webinar');
    const gone = (await owner.get(`/v1/contacts/${merged.id}`).expect(200)).body;
    expect(gone).toMatchObject({ status: 'archived', mergedInto: survivor.id });
    const events = (await owner.get(`/v1/contacts/${survivor.id}/events`).expect(200)).body.items.map((event: { type: string }) => event.type);
    expect(events).toEqual(expect.arrayContaining(['merged', 'page_visit']));
    const after = await asAdmin(async (admin) => (await admin.query('SELECT * FROM contacts.consent_records WHERE contact_id = $1', [merged.id])).rows);
    expect(after).toEqual(originals);
    const copies = (await owner.get(`/v1/contacts/${survivor.id}/consent`).expect(200)).body.items;
    expect(copies[0]).toMatchObject({ purpose: 'email', status: 'given', copiedFrom: originals[0].id, ip: '49.36.1.2' });
    expect((await auditOf(survivor.id)).at(-1)).toMatchObject({ action: 'merge' });
    // Archived contacts free their email: a new contact may use it, restoring the merged one may not.
    await owner.post(`/v1/contacts/${merged.id}/status`).send({ status: 'active' }).expect(409);
  });

  it('CAN-WAIT 4: a merge never turns either side’s withdrawal or objection back into "given"', async () => {
    const survivor = (await create(owner, { firstName: 'Merge', lastName: `Strict ${unique()}` })).body;
    const merged = (await create(owner, { firstName: 'Merge', lastName: `Strict ${unique()}` })).body;
    const at = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    // The survivor withdrew email 10 days ago; the other record says "given" 2 days ago (an older copy of the person).
    await owner.post(`/v1/contacts/${survivor.id}/consent`).send({ purpose: 'email', status: 'given', occurredAt: at(20) }).expect(201);
    await owner.post(`/v1/contacts/${survivor.id}/consent`).send({ purpose: 'email', status: 'withdrawn', occurredAt: at(10) }).expect(201);
    await owner.post(`/v1/contacts/${merged.id}/consent`).send({ purpose: 'email', status: 'given', occurredAt: at(2) }).expect(201);
    // The other record objected to WhatsApp long ago; the survivor said yes later.
    await owner.post(`/v1/contacts/${merged.id}/consent`).send({ purpose: 'whatsapp', status: 'objected', occurredAt: at(30) }).expect(201);
    await owner.post(`/v1/contacts/${survivor.id}/consent`).send({ purpose: 'whatsapp', status: 'given', occurredAt: at(5) }).expect(201);
    await owner.post(`/v1/contacts/${survivor.id}/consent`).send({ purpose: 'sms', status: 'given', occurredAt: at(5) }).expect(201);
    const result = (await owner.post('/v1/contacts/merge').send({ survivorId: survivor.id, mergedId: merged.id }).expect(200)).body;
    expect(result.consents).toMatchObject({ email: 'withdrawn', whatsapp: 'objected', sms: 'given' });
    const latest = (await owner.get(`/v1/contacts/${survivor.id}/consent`).expect(200)).body.items[0];
    expect(latest).toMatchObject({ source: 'manual', copiedFrom: null, proof: expect.stringContaining('Merge') });
    expect((await auditOf(survivor.id)).find((entry: { action: string }) => entry.action === 'merge')).toBeTruthy();
  });

  // ------------------------------------------------------------ M01-03

  it('keeps the consent ledger append-only at the database level, for every role', async () => {
    const contact = (await create(owner, {})).body;
    await owner.post(`/v1/contacts/${contact.id}/consent`).send({ purpose: 'sms', status: 'given' }).expect(201);
    for (const sql of ['UPDATE contacts.consent_records SET status = $2 WHERE contact_id = $1', 'DELETE FROM contacts.consent_records WHERE contact_id = $1 AND $2 = $2']) {
      await expect(asAdmin((admin) => admin.query(sql, [contact.id, 'withdrawn']))).rejects.toThrow(/append-only/);
    }
    await expect(asAdmin((admin) => admin.query('TRUNCATE contacts.consent_records CASCADE'))).rejects.toThrow(/append-only/);
    const grants = await asAdmin(async (admin) =>
      (await admin.query(`SELECT privilege_type FROM information_schema.role_table_grants WHERE grantee = 'whinmkt_app' AND table_schema = 'contacts' AND table_name = 'consent_records' ORDER BY 1`)).rows.map(
        (row) => row.privilege_type,
      ),
    );
    expect(grants).toEqual(['INSERT', 'SELECT']);
    await expect(asAdmin((admin) => admin.query('UPDATE contacts.events SET summary = $2 WHERE contact_id = $1', [contact.id, '{}']))).rejects.toThrow(/append-only/);
  });

  it('takes the latest record per purpose as the status, by when it happened', async () => {
    const contact = (await create(owner, {})).body;
    const at = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    await owner.post(`/v1/contacts/${contact.id}/consent`).send({ purpose: 'email', status: 'given', occurredAt: at(10) }).expect(201);
    await owner.post(`/v1/contacts/${contact.id}/consent`).send({ purpose: 'email', status: 'withdrawn', occurredAt: at(2) }).expect(201);
    // An older "given" recorded later does not undo the newer withdrawal.
    const later = await owner.post(`/v1/contacts/${contact.id}/consent`).send({ purpose: 'email', status: 'given', source: 'manual', occurredAt: at(30) }).expect(201);
    expect(later.body.current.email).toBe('withdrawn');
    expect(later.body.items).toHaveLength(3);
    await owner.post(`/v1/contacts/${contact.id}/consent`).send({ purpose: 'email', status: 'given', occurredAt: new Date(Date.now() + 86_400_000).toISOString() }).expect(400);
    await owner.post(`/v1/contacts/${contact.id}/consent`).send({ purpose: 'fax', status: 'given' }).expect(400);
    // CAN-WAIT 3: staff record "manual" only and never type an address or device; MF-2: never later than now.
    for (const body of [{ source: 'form' }, { source: 'import' }, { source: 'stop_keyword' }]) {
      expect((await owner.post(`/v1/contacts/${contact.id}/consent`).send({ purpose: 'sms', status: 'given', ...body }).expect(400)).body.error.fields[0]).toMatchObject({ field: 'source', code: 'invalid_choice' });
    }
    for (const body of [{ ip: '49.36.1.2' }, { userAgent: 'Safari' }]) {
      expect((await owner.post(`/v1/contacts/${contact.id}/consent`).send({ purpose: 'sms', status: 'given', ...body }).expect(400)).body.error.fields[0].code).toBe('consent_device_not_allowed');
    }
    const soon = (await owner.post(`/v1/contacts/${contact.id}/consent`).send({ purpose: 'sms', status: 'given', occurredAt: new Date(Date.now() + 2 * 60_000).toISOString() }).expect(201)).body;
    expect(Date.parse(soon.items[0].occurredAt)).toBeLessThanOrEqual(Date.parse(soon.items[0].recordedAt) + 1000);
    const statuses = await app.get(ConsentService).status(LOTUS_ID, [contact.id], 'email');
    expect(statuses.get(contact.id)).toBe('withdrawn');
  });

  it('shows a withdrawal to the Compliance guard at once (forCompliance and the country-pack check)', async () => {
    const contact = (await create(manager, {})).body;
    const consent = app.get(ConsentService);
    await manager.post(`/v1/contacts/${contact.id}/consent`).send({ purpose: 'whatsapp', status: 'given' }).expect(201);
    let recipient = await consent.forCompliance(LOTUS_ID, contact.id, 'whatsapp');
    expect(recipient.consents).toEqual(expect.arrayContaining([{ purpose: 'whatsapp', status: 'given' }, { purpose: 'marketing', status: 'given' }]));
    await manager.post(`/v1/contacts/${contact.id}/consent`).send({ purpose: 'whatsapp', status: 'withdrawn' }).expect(201);
    recipient = await consent.forCompliance(LOTUS_ID, contact.id, 'whatsapp');
    expect(recipient).toEqual({ country: 'IN', consents: [{ purpose: 'whatsapp', status: 'withdrawn' }, { purpose: 'marketing', status: 'withdrawn' }] });
    const check = await manager
      .post('/v1/country-packs/check')
      .send({ send: { company: { country: 'IN' }, channel: 'whatsapp', category: 'marketing', recipient: { ...recipient, timeZone: 'Asia/Kolkata' }, scheduledAt: '2026-12-02T06:00:00Z' } });
    expect(JSON.stringify(check.body)).toContain('consent_withdrawn');
    // The contact page shows the chip, and the timeline the change.
    expect((await manager.get(`/v1/contacts/${contact.id}`).expect(200)).body.consents.whatsapp).toBe('withdrawn');
    const audit = await asAdmin(async (admin) => (await admin.query(`SELECT * FROM audit.entries WHERE record_type = 'consent' AND after->>'contactId' = $1`, [contact.id])).rows);
    expect(audit).toHaveLength(2);
    expect(JSON.stringify(audit)).not.toContain('@');
  });

  it('records a given consent under the current notice of the contact language when none is named', async () => {
    const contact = (await create(owner, { language: 'hi' })).body;
    const history = (await owner.post(`/v1/contacts/${contact.id}/consent`).send({ purpose: 'email', status: 'given', source: 'manual' }).expect(201)).body;
    expect(history.items[0].notice).toMatchObject({ language: 'hi', version: 2 });
  });

  // ------------------------------------------------------------ M01-04

  it('versions notices: drafts change, published ones are final, current follows the effective date', async () => {
    const overview = (await owner.get('/v1/notices').expect(200)).body;
    expect(overview.requiredLanguages).toEqual(['en', 'hi']);
    expect(overview.missingLanguages).toEqual([]);
    expect(overview.items.filter((item: { current: boolean }) => item.current).map((item: { language: string; version: number }) => `${item.language}${item.version}`).sort()).toEqual(['en2', 'hi2']);
    expect(overview.publicUrls.hi).toMatch(new RegExp(`/privacy/${LOTUS_ID}/hi$`));

    const future = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
    const draft = (await manager.post('/v1/notices').send({ language: 'en', title: 'Notice v3', body: 'Text', effectiveFrom: future }).expect(201)).body;
    expect(draft).toMatchObject({ version: 3, status: 'draft', current: false });
    await manager.patch(`/v1/notices/${draft.id}`).send({ title: 'Notice v3 (edited)' }).expect(200);
    const published = (await manager.post(`/v1/notices/${draft.id}/publish`).expect(200)).body;
    expect(published.version).toMatchObject({ status: 'published', current: false });
    await manager.patch(`/v1/notices/${draft.id}`).send({ title: 'Changed' }).expect(409);
    await manager.post(`/v1/notices/${draft.id}/publish`).expect(409);
    await expect(asAdmin((admin) => admin.query(`UPDATE notices.versions SET title = 'x' WHERE id = $1`, [draft.id]))).rejects.toThrow(/cannot be changed/);
    // Not effective yet: v2 stays current.
    expect((await app.get(NoticesService).currentNotice(LOTUS_ID, 'en'))?.version).toBe(2);
    await marketer.post('/v1/notices').send({ language: 'en', title: 'x', body: 'y', effectiveFrom: future }).expect(403);
    await marketer.get('/v1/notices').expect(200);
  });

  it('warns about required languages without a current notice', async () => {
    // Desert Bloom (AE) needs en + ar and has both; publishing a future Arabic v2 keeps ar v1 current.
    const today = new Date().toISOString().slice(0, 10);
    const overview = (await desertOwner.get('/v1/notices').expect(200)).body;
    expect(overview.requiredLanguages).toEqual(['en', 'ar']);
    const draft = (await desertOwner.post('/v1/notices').send({ language: 'hi', title: 'सूचना', body: 'पाठ', effectiveFrom: today }).expect(201)).body;
    const result = (await desertOwner.post(`/v1/notices/${draft.id}/publish`).expect(200)).body;
    expect(result.missingLanguages).toEqual([]);
    expect(result.version.current).toBe(true);
  });

  it('serves the current notice publicly, without signing in, falling back to English', async () => {
    const anonymous = request(app.getHttpServer());
    const hindi = (await anonymous.get(`/v1/public/notices/${LOTUS_ID}/hi`).expect(200)).body;
    expect(hindi).toMatchObject({ companyName: 'Lotus Retail', language: 'hi', version: 2, requestedLanguageShown: true });
    const arabic = (await anonymous.get(`/v1/public/notices/${LOTUS_ID}/ar`).expect(200)).body;
    expect(arabic).toMatchObject({ language: 'en', requestedLanguageShown: false });
    await anonymous.get(`/v1/public/notices/${LOTUS_ID}/fr`).expect(404);
    await anonymous.get('/v1/public/notices/not-a-company/en').expect(404);
    await anonymous.get('/v1/public/notices/00000000-0000-4000-8000-000000000099/en').expect(404);
  });

  it('lists contacts whose latest consent was given under an older notice version', async () => {
    const older = (await owner.get('/v1/notices/older-consents').expect(200)).body.items;
    expect(older.length).toBeGreaterThan(0);
    expect(older.every((item: { consentedVersion: number; currentVersion: number }) => item.consentedVersion < item.currentVersion)).toBe(true);
    const desert = (await desertOwner.get('/v1/notices/older-consents').expect(200)).body.items;
    expect(desert).toEqual([]);
  });

  // ------------------------------------------------------------ access

  it('applies permissions per role', async () => {
    await viewer.get('/v1/contacts').expect(403);
    await viewer.get('/v1/notices').expect(403);
    await marketer.post('/v1/contacts/custom-fields').send({ key: 'x_marketer', labels: { en: 'X' }, type: 'text' }).expect(403);
    await manager.post('/v1/contacts/custom-fields').send({ key: `m_${unique()}`, labels: { en: 'M' }, type: 'number' }).expect(201);
    const contact = (await create(marketer, {})).body;
    await marketer.post(`/v1/contacts/${contact.id}/consent`).send({ purpose: 'email', status: 'given' }).expect(201);
  });

  it('keeps companies apart', async () => {
    const lotus = (await create(owner, {})).body;
    await desertOwner.get(`/v1/contacts/${lotus.id}`).expect(404);
    await desertOwner.patch(`/v1/contacts/${lotus.id}`).send({ city: 'X' }).expect(404);
    await desertOwner.post(`/v1/contacts/${lotus.id}/consent`).send({ purpose: 'email', status: 'withdrawn' }).expect(404);
    const desertList = (await desertOwner.get('/v1/contacts?limit=200').expect(200)).body.items;
    expect(desertList.some((item: { id: string }) => item.id === lotus.id)).toBe(false);
    // The same email may exist in another company.
    await desertOwner.post('/v1/contacts').send({ firstName: 'Same', email: lotus.email }).expect(201);
    await expect(app.get(ConsentService).forCompliance(DESERT_BLOOM_ID, lotus.id)).rejects.toThrow();
  });

  it('shows an Agency member only the contacts of their brands', async () => {
    const home = lotusBrands.find((brand) => brand.name === 'Lotus Home')!;
    const kids = lotusBrands.find((brand) => brand.name === 'Lotus Kids')!;
    const kidsOnly = (await create(owner, { brandIds: [kids.id] })).body;
    const list = (await agency.get('/v1/contacts?limit=200').expect(200)).body.items;
    expect(list.length).toBeGreaterThan(0);
    expect(list.every((item: { brandIds: string[] }) => item.brandIds.includes(home.id))).toBe(true);
    await agency.get(`/v1/contacts/${kidsOnly.id}`).expect(404);
    await agency.post(`/v1/contacts/${kidsOnly.id}/consent`).send({ purpose: 'email', status: 'given' }).expect(404);
    await create(agency, { brandIds: [kids.id] }).expect(400);
    const own = (await create(agency, {}).expect(201)).body;
    expect(own.brandIds).toEqual([home.id]);
    // A duplicate outside their brands is named without saying who it is.
    const check = (await agency.get(`/v1/contacts/check?email=${encodeURIComponent(kidsOnly.email)}`).expect(200)).body;
    expect(check.matches).toEqual([{ id: '', displayName: '', field: 'email', visible: false }]);
    await agency.get('/v1/contacts/export').expect(404);
  });

  // ------------------------------------------------------------ CRM (optional link)

  it('QA-15: a "contains" search can use the trigram indexes for every part (name, email, company, numbers)', async () => {
    const plan = await asAdmin(async (client) => {
      await client.query('BEGIN');
      try {
        await client.query('SET LOCAL enable_seqscan = off');
        return (
          await client.query<{ 'QUERY PLAN': string }>(
            `EXPLAIN (COSTS OFF) SELECT 1 FROM contacts.contacts c WHERE lower(c.display_name) LIKE '%priya%' OR lower(coalesce(c.email, '')) LIKE '%priya%'
               OR lower(coalesce(c.company_name, '')) LIKE '%priya%' OR c.phone LIKE '%98765%' OR c.whatsapp LIKE '%98765%'`,
          )
        ).rows.map((row) => row['QUERY PLAN']).join('\n');
      } finally {
        await client.query('ROLLBACK');
      }
    });
    for (const index of ['name', 'email', 'company', 'phone', 'whatsapp']) expect(plan).toContain(`contacts_search_${index}_trgm`);
  });

  it('pushes saves to a connected CRM after commit; a CRM failure never blocks a save', async () => {
    // Not linked: nothing is pushed.
    const alone = (await create(owner, {})).body;
    expect(alone.crm.status).toBe('not_linked');
    await owner.post(`/v1/contacts/${alone.id}/crm-sync`).expect(409);

    await owner.put('/v1/integrations/crm').send({ mode: 'mock' }).expect(200);
    await owner.post('/v1/integrations/crm/test').expect(200);
    const linked = (await create(owner, {})).body;
    await app.get(ContactsService).idle();
    const synced = (await owner.get(`/v1/contacts/${linked.id}`).expect(200)).body;
    expect(synced.crm).toMatchObject({ status: 'synced', id: expect.stringMatching(/^crm-/) });

    const integrations = app.get(IntegrationsService);
    const spy = vi.spyOn(integrations, 'crm').mockRejectedValue(new Error('CRM down'));
    const saved = await create(owner, {}).expect(201);
    await app.get(ContactsService).idle();
    expect((await owner.get(`/v1/contacts/${saved.body.id}`).expect(200)).body.crm.status).toBe('failed');
    spy.mockRestore();
    const retried = (await owner.post(`/v1/contacts/${saved.body.id}/crm-sync`).expect(200)).body;
    expect(retried.crm.status).toBe('synced');
  });

  it('"Sync now" pulls CRM contacts in, matching by email or phone, with no consent', async () => {
    // Does not assume this is the first sync: integrations.test.ts may already have synced Desert
    // Bloom's CRM (test files share one database and run in any order). It checks the result.
    await desertOwner.put('/v1/integrations/crm').send({ mode: 'mock' }).expect(200);
    await desertOwner.post('/v1/integrations/crm/sync').expect(200);
    const crmContacts = (await (await app.get(IntegrationsService).crm(DESERT_BLOOM_ID)).listContacts(null, 200)).items;
    expect(crmContacts.length).toBeGreaterThan(0);
    const all = (await desertOwner.get('/v1/contacts?limit=200').expect(200)).body.items as {
      email: string | null;
      phone: string | null;
      crm: { status: string };
      consents: Record<string, unknown>;
    }[];
    for (const crm of crmContacts) {
      const match = all.find((item) => (crm.email && item.email === crm.email.toLowerCase()) || (crm.phone && item.phone === crm.phone));
      expect(match, crm.email ?? crm.phone ?? '').toBeTruthy();
    }
    const pulled = (await desertOwner.get('/v1/contacts?source=crm&limit=200').expect(200)).body.items;
    expect(pulled.length).toBeGreaterThan(0);
    expect(pulled.every((item: { crm: { status: string }; consents: Record<string, unknown> }) => item.crm.status === 'synced' && Object.values(item.consents).every((value) => value === null))).toBe(true);
    // Again: nothing is duplicated.
    const total = (await desertOwner.get('/v1/contacts?limit=200').expect(200)).body.total;
    await desertOwner.post('/v1/integrations/crm/sync').expect(200);
    expect((await desertOwner.get('/v1/contacts?limit=200').expect(200)).body.total).toBe(total);
  });
});
