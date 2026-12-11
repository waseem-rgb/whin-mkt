// M01-02 (imports), M01-08 (preference centre, unsubscribe, STOP keywords), M01-05 (rights requests).
import type { INestApplication } from '@nestjs/common';
import ExcelJS from 'exceljs';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AGENCY, DESERT_BLOOM_ID, DESERT_OWNER, LOTUS_ID, LOTUS_MANAGER, LOTUS_MARKETER, LOTUS_OWNER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { ContactsService } from '../contacts/contacts.service.js';
import { ImportsService, suggestMapping } from '../contacts/imports.service.js';
import { CountryPacksService } from '../country-packs/country-packs.service.js';
import { InboundKeywordsService, keywordOf } from './inbound-keywords.service.js';
import { EmailEventsService } from '../email/events.service.js';
import { PreferencesService } from './preferences.service.js';
import { RightsRequestsService } from './requests.service.js';

const unique = () => Math.random().toString(36).slice(2, 8);
const indianMobile = () => `98${String(Math.floor(10_000_000 + Math.random() * 89_999_999))}`;
const uaeMobile = () => `50${String(Math.floor(1_000_000 + Math.random() * 8_999_999))}`;
const csv = (rows: string[][]) => Buffer.from(rows.map((row) => row.join(',')).join('\n')).toString('base64');
const OWN_CONSENT = (purposes: Record<string, string>) => ({
  origin: 'own',
  purposes: { email: 'none', whatsapp: 'none', sms: 'none', calls: 'none', profiling: 'none', ...purposes },
  proof: { source: 'Signed up at the Diwali store event', collectedOn: '2026-10-20', reference: 'FORM-7' },
});

const sql = <T = Record<string, unknown>>(text: string, params: unknown[] = []) => asAdmin(async (admin) => (await admin.query(text, params)).rows as T[]);

describe('Imports, preference centre and rights requests (M01-02, M01-08, M01-05)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let manager: request.Agent;
  let marketer: request.Agent;
  let agency: request.Agent;
  let desertOwner: request.Agent;
  let lotusBrands: { id: string; name: string }[];

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    manager = await signedIn(app, mailer, LOTUS_MANAGER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    agency = await signedIn(app, mailer, AGENCY);
    desertOwner = await signedIn(app, mailer, DESERT_OWNER);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    lotusBrands = (await owner.get('/v1/brands').expect(200)).body.items;
  });

  afterAll(async () => {
    await app.close();
  });

  function upload(agent: request.Agent, rows: string[][], fileName = `contacts-${unique()}.csv`) {
    return agent.post('/v1/contacts/imports').send({ fileName, content: csv(rows) });
  }

  // ------------------------------------------------------------ M01-02

  describe('Import (M01-02)', () => {
    it('maps English, Arabic and Hindi headings automatically', () => {
      expect(suggestMapping(['First Name', 'E-mail', 'Mobile Number', 'City', 'Email consent', 'Notes'])).toEqual({
        'First Name': 'firstName',
        'E-mail': 'email',
        'Mobile Number': 'phone',
        City: 'city',
        'Email consent': 'consent.email',
        Notes: 'ignore',
      });
      expect(suggestMapping(['الاسم الأول', 'البريد الإلكتروني', 'رقم الجوال', 'المدينة', 'واتساب'])).toEqual({
        'الاسم الأول': 'firstName',
        'البريد الإلكتروني': 'email',
        'رقم الجوال': 'phone',
        'المدينة': 'city',
        'واتساب': 'whatsapp',
      });
      expect(suggestMapping(['पहला नाम', 'ईमेल', 'मोबाइल', 'शहर', 'भाषा'])).toEqual({ 'पहला नाम': 'firstName', 'ईमेल': 'email', 'मोबाइल': 'phone', 'शहर': 'city', 'भाषा': 'language' });
      // Custom fields by key or label.
      expect(suggestMapping(['Tier'], [{ key: 'tier', labels: { en: 'Tier', ar: null, hi: null } }])).toEqual({ Tier: 'custom.tier' });
    });

    it('imports a CSV with consent from the whole file and proof; logs file name and user; timeline and ledger', async () => {
      const email = `imp.${unique()}@example.in`;
      const draft = (await upload(owner, [['First name', 'Last name', 'Email', 'Mobile', 'City'], ['Asha', `Imp${unique()}`, email, indianMobile(), 'Pune'], ['Ravi', `Imp${unique()}`, `ravi.${unique()}@example.in`, indianMobile(), 'Chennai']]).expect(201)).body;
      expect(draft).toMatchObject({ status: 'draft', rowCount: 2, format: 'csv', suggested: { Email: 'email', Mobile: 'phone' } });
      const settings = { mapping: draft.suggested, consent: OWN_CONSENT({ email: 'file' }), duplicatePolicy: 'skip' };
      const preview = (await owner.post(`/v1/contacts/imports/${draft.id}/preview`).send(settings).expect(200)).body;
      expect(preview).toMatchObject({ errorCount: 0, counts: { create: 2, marketable: 2, consentRecords: 2 } });
      expect(preview.preview[0]).toMatchObject({ row: 2, action: 'create', email, city: 'Pune', consents: [{ purpose: 'email', status: 'given' }] });
      const done = (await owner.post(`/v1/contacts/imports/${draft.id}/commit`).send(settings).expect(200)).body;
      expect(done).toMatchObject({ status: 'completed', counts: { create: 2, consentRecords: 2 }, createdBy: expect.any(String) });
      const [contact] = await sql<{ id: string; source: string; import_id: string }>('SELECT id, source, import_id FROM contacts.contacts WHERE email = $1', [email]);
      expect(contact).toMatchObject({ source: 'import', import_id: draft.id });
      const ledger = (await owner.get(`/v1/contacts/${contact!.id}/consent`).expect(200)).body.items;
      expect(ledger[0]).toMatchObject({ purpose: 'email', status: 'given', source: 'import', occurredAt: '2026-10-19T18:30:00.000Z' }); // 20 Oct, 00:00 in India (MF-2)
      expect(ledger[0].proof).toContain('Diwali store event');
      const events = (await owner.get(`/v1/contacts/${contact!.id}/events`).expect(200)).body.items.map((event: { type: string }) => event.type);
      expect(events).toEqual(expect.arrayContaining(['imported', 'consent_changed']));
      // The file is not kept: the parsed rows are gone once completed.
      const [stored] = await sql<{ rows: unknown }>('SELECT rows FROM contacts.imports WHERE id = $1', [draft.id]);
      expect(stored!.rows).toBeNull();
      const [audit] = await sql<{ actor_name: string; after: Record<string, unknown>; action: string }>(`SELECT actor_name, after, action FROM audit.entries WHERE record_id = $1`, [draft.id]);
      expect(audit).toMatchObject({ action: 'import', after: { fileName: draft.fileName, create: 2, origin: 'own' } });
      expect(JSON.stringify(audit!.after)).not.toContain(email);
      expect((await owner.get('/v1/contacts/imports').expect(200)).body.items.some((item: { id: string }) => item.id === draft.id)).toBe(true);
    });

    it('reads an XLSX file, imports rows without a consent basis as not marketable', async () => {
      const workbook = new ExcelJS.Workbook();
      const sheet = workbook.addWorksheet('Contacts');
      const email = `xl.${unique()}@example.ae`;
      sheet.addRow(['Name', 'Email', 'Phone', 'Country', 'Language']);
      sheet.addRow(['Fatima Al Mansoori', email, `+971${uaeMobile()}`, 'UAE', 'Arabic']);
      const content = Buffer.from(await workbook.xlsx.writeBuffer()).toString('base64');
      const draft = (await owner.post('/v1/contacts/imports').send({ fileName: 'uae.xlsx', content }).expect(201)).body;
      expect(draft.format).toBe('xlsx');
      const settings = { mapping: draft.suggested, consent: { origin: 'own', purposes: {} }, duplicatePolicy: 'skip' };
      const preview = (await owner.post(`/v1/contacts/imports/${draft.id}/preview`).send(settings).expect(200)).body;
      expect(preview.counts).toMatchObject({ create: 1, marketable: 0, notMarketable: 1, consentRecords: 0 });
      expect(preview.preview[0]).toMatchObject({ country: 'AE', language: 'ar' });
      await owner.post(`/v1/contacts/imports/${draft.id}/commit`).send(settings).expect(200);
      const [contact] = await sql<{ id: string }>('SELECT id FROM contacts.contacts WHERE email = $1', [email]);
      expect(await sql('SELECT 1 FROM contacts.consent_records WHERE contact_id = $1', [contact!.id])).toHaveLength(0);
    });

    it('lists every row error (row, column, message in the person’s language) and saves nothing', async () => {
      const good = `good.${unique()}@example.in`;
      const draft = (await upload(owner, [['Email', 'Phone', 'Email consent'], [good, indianMobile(), 'yes'], ['not-an-email', '12', 'maybe'], ['', '', '']].concat([[good, '', 'yes']])).expect(201)).body;
      const settings = { mapping: draft.suggested, consent: OWN_CONSENT({ email: 'column' }) };
      const preview = (await owner.post(`/v1/contacts/imports/${draft.id}/preview`).set('Accept-Language', 'ar').send(settings).expect(200)).body;
      expect(preview.errors).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ row: 3, column: 'Email', code: 'invalid_email' }),
          expect.objectContaining({ row: 3, column: 'Phone', code: 'phone_invalid' }),
          expect.objectContaining({ row: 3, column: 'Email consent', code: 'import_consent_value' }),
          expect.objectContaining({ row: 5, column: 'Email', code: 'import_duplicate_in_file' }),
        ]),
      );
      const failed = await owner.post(`/v1/contacts/imports/${draft.id}/commit`).send(settings).expect(400);
      expect(failed.body.error.code).toBe('import_has_errors');
      expect(await sql('SELECT 1 FROM contacts.contacts WHERE email = $1', [good])).toHaveLength(0);
      // Fix and retry: a new file.
      expect((await owner.get(`/v1/contacts/imports/${draft.id}`).expect(200)).body.status).toBe('draft');
    });

    it('updates duplicates by fields only and never overwrites consent; "skip" leaves them alone', async () => {
      const email = `dup.${unique()}@example.in`;
      const created = (await owner.post('/v1/contacts').send({ firstName: 'Old', email, city: 'Delhi' }).expect(201)).body;
      await owner.post(`/v1/contacts/${created.id}/consent`).send({ purpose: 'email', status: 'withdrawn' }).expect(201);
      const rows = [['Email', 'City', 'Tags'], [email, 'Mumbai', 'vip']];
      const skip = (await upload(owner, rows).expect(201)).body;
      const skipped = (await owner.post(`/v1/contacts/imports/${skip.id}/commit`).send({ mapping: skip.suggested, consent: OWN_CONSENT({ email: 'file' }), duplicatePolicy: 'skip' }).expect(200)).body;
      expect(skipped.counts).toMatchObject({ skip: 1, create: 0 });
      const update = (await upload(owner, rows).expect(201)).body;
      const updated = (await owner.post(`/v1/contacts/imports/${update.id}/commit`).send({ mapping: update.suggested, consent: OWN_CONSENT({ email: 'file', sms: 'file' }), duplicatePolicy: 'update' }).expect(200)).body;
      expect(updated.counts).toMatchObject({ update: 1 });
      const after = (await owner.get(`/v1/contacts/${created.id}`).expect(200)).body;
      expect(after).toMatchObject({ city: 'Mumbai', firstName: 'Old', consents: { email: 'withdrawn', sms: 'given' } });
      expect(after.tags).toContain('vip');
    });

    it('refuses a bought or scraped list as consent for marketing, and needs proof for a declared basis', async () => {
      const draft = (await upload(owner, [['Email'], [`b.${unique()}@example.in`]]).expect(201)).body;
      const bought = await owner.post(`/v1/contacts/imports/${draft.id}/preview`).send({ mapping: draft.suggested, consent: { origin: 'bought', purposes: { email: 'file' } } }).expect(400);
      expect(bought.body.error.code).toBe('import_bought_list');
      const noProof = await owner.post(`/v1/contacts/imports/${draft.id}/preview`).send({ mapping: draft.suggested, consent: { origin: 'own', purposes: { email: 'file' } } }).expect(400);
      expect(noProof.body.error.code).toBe('import_proof_required');
      // Bought, no consent: imported as not marketable.
      const ok = (await owner.post(`/v1/contacts/imports/${draft.id}/commit`).send({ mapping: draft.suggested, consent: { origin: 'bought', purposes: {} } }).expect(200)).body;
      expect(ok.counts).toMatchObject({ create: 1, notMarketable: 1, consentRecords: 0 });
    });

    it('enforces the limits: file type, size, rows, an identifier column', async () => {
      expect((await owner.post('/v1/contacts/imports').send({ fileName: 'x.pdf', content: csv([['Email'], ['a@b.in']]) }).expect(400)).body.error.code).toBe('import_file_type');
      const big = Buffer.alloc(10 * 1024 * 1024 + 10, 'a').toString('base64');
      expect((await owner.post('/v1/contacts/imports').send({ fileName: 'big.csv', content: big }).expect(400)).body.error.code).toBe('import_file_too_large');
      const many = [['Email'], ...Array.from({ length: 50_001 }, (_, i) => [`r${i}@x.in`])];
      expect((await upload(owner, many).expect(400)).body.error.code).toBe('import_too_many_rows');
      const draft = (await upload(owner, [['City'], ['Pune']]).expect(201)).body;
      expect((await owner.post(`/v1/contacts/imports/${draft.id}/preview`).send({ mapping: { City: 'city' } }).expect(400)).body.error.code).toBe('import_no_identifier');
    });

    it('keeps companies apart, needs contacts:edit, and lets Agency import only into their brands', async () => {
      const draft = (await upload(owner, [['Email'], [`iso.${unique()}@example.in`]]).expect(201)).body;
      await desertOwner.get(`/v1/contacts/imports/${draft.id}`).expect(404);
      await agency.get(`/v1/contacts/imports/${draft.id}`).expect(404);
      const lotusKids = lotusBrands.find((brand) => brand.name === 'Lotus Kids')!;
      const mine = (await upload(agency, [['Email', 'Brand'], [`ag.${unique()}@example.in`, 'Lotus Kids']]).expect(201)).body;
      expect((await agency.post(`/v1/contacts/imports/${mine.id}/preview`).send({ mapping: mine.suggested, brandId: lotusKids.id }).expect(400)).body.error.code).toBe('validation_failed');
      const preview = (await agency.post(`/v1/contacts/imports/${mine.id}/preview`).send({ mapping: mine.suggested }).expect(200)).body;
      expect(preview.errors[0]).toMatchObject({ column: 'Brand', code: 'import_brand_unknown' });
    });
  });

  // ------------------------------------------------------------ M01-08

  describe('Preference centre and unsubscribe (M01-08)', () => {
    async function contactWithLink(agent = owner) {
      const contact = (await agent.post('/v1/contacts').send({ firstName: 'Pref', lastName: unique(), email: `pref.${unique()}@example.in`, phone: indianMobile(), language: 'hi' }).expect(201)).body;
      await agent.post(`/v1/contacts/${contact.id}/consent`).send({ purpose: 'email', status: 'given' }).expect(201);
      const link = (await agent.get(`/v1/contacts/${contact.id}/preference-link`).expect(200)).body;
      return { contact, token: link.preferencesUrl.split('/preferences/')[1] as string, link };
    }

    it('shows the page in the contact’s language and records changes with source preference_centre', async () => {
      const { contact, token } = await contactWithLink();
      const page = (await request(app.getHttpServer()).get(`/v1/public/preferences/${token}`).expect(200)).body;
      expect(page).toMatchObject({ language: 'hi', greetingName: 'Pref', brand: { name: expect.any(String) } });
      expect(page.purposes.find((item: { purpose: string }) => item.purpose === 'email').status).toBe('given');
      expect(page.maskedEmail).toMatch(/^p\*\*\*@/);
      const saved = (await owner.post(`/v1/public/preferences/${token}`).set('User-Agent', 'TestBrowser').send({ purposes: { email: false, whatsapp: true }, language: 'en' }).expect(200)).body;
      expect(saved.language).toBe('en');
      const ledger = (await owner.get(`/v1/contacts/${contact.id}/consent`).expect(200)).body.items;
      expect(ledger.slice(0, 2).map((record: { purpose: string; status: string; source: string; userAgent: string }) => [record.purpose, record.status, record.source, record.userAgent]).sort()).toEqual([
        ['email', 'withdrawn', 'preference_centre', 'TestBrowser'],
        ['whatsapp', 'given', 'preference_centre', 'TestBrowser'],
      ]);
      await owner.post(`/v1/public/preferences/${token}`).send({ unsubscribeAll: true }).expect(200);
      expect((await owner.get(`/v1/contacts/${contact.id}`).expect(200)).body.consents).toMatchObject({ email: 'withdrawn', whatsapp: 'withdrawn', sms: 'withdrawn' });
    });

    it('refuses bad, revoked and tampered tokens (no enumeration) and other companies', async () => {
      const { contact, token } = await contactWithLink();
      const anon = request(app.getHttpServer());
      for (const bad of ['nope', `${token}x`, token.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A')), `${token.split('.')[0]}.${token.split('.')[0]}.${token.split('.')[2]}`]) {
        expect((await anon.get(`/v1/public/preferences/${encodeURIComponent(bad)}`).expect(404)).body.error.code).toBe('preference_link_invalid');
      }
      await desertOwner.get(`/v1/contacts/${contact.id}/preference-link`).expect(404);
      await owner.post(`/v1/contacts/${contact.id}/preference-link/revoke`).expect(200);
      await anon.get(`/v1/public/preferences/${token}`).expect(404);
      const fresh = (await owner.get(`/v1/contacts/${contact.id}/preference-link`).expect(200)).body.preferencesUrl.split('/preferences/')[1];
      expect(fresh).not.toBe(token);
      await anon.get(`/v1/public/preferences/${fresh}`).expect(200);
    });

    it('one-click unsubscribe (RFC 8058): POST with no origin and a form body withdraws email; headersFor gives both headers', async () => {
      const { contact } = await contactWithLink();
      const service = app.get(PreferencesService);
      const headers = await service.headersFor(LOTUS_ID, contact.id, contact.brandIds[0]);
      expect(headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
      expect(headers['List-Unsubscribe']).toMatch(/^<http:\/\/localhost:\d+\/u\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+>$/);
      const token = headers['List-Unsubscribe'].slice(1, -1).split('/u/')[1]!;
      await request(app.getHttpServer())
        .post(`/v1/public/unsubscribe/${token}`)
        .set('Content-Type', 'application/x-www-form-urlencoded')
        .send('List-Unsubscribe=One-Click')
        .expect(200, { unsubscribed: true });
      expect((await owner.get(`/v1/contacts/${contact.id}`).expect(200)).body.consents.email).toBe('withdrawn');
      // Other public writes still need the web app's origin.
      await request(app.getHttpServer()).post(`/v1/public/preferences/${token}`).send({ unsubscribeAll: true }).expect(403);
    });

    it('STOP keywords per country and language withdraw that channel and reply; START only re-opts in after a STOP', async () => {
      const packs = app.get(CountryPacksService);
      const IN = packs.get('IN');
      const AE = packs.get('AE');
      expect(keywordOf(IN, '  Stop! ')).toBe('stop');
      expect(keywordOf(IN, 'रोकें')).toBe('stop');
      expect(keywordOf(IN, 'बंद करें')).toBe('stop');
      expect(keywordOf(IN, 'UNSUBSCRIBE')).toBe('stop');
      expect(keywordOf(AE, 'B')).toBe('stop');
      expect(keywordOf(AE, 'b  7726')).toBe('stop');
      expect(keywordOf(AE, 'إلغاء')).toBe('stop');
      expect(keywordOf(IN, 'B')).toBeNull();
      expect(keywordOf(IN, 'please stop calling me tomorrow')).toBeNull();
      expect(keywordOf(AE, 'start')).toBe('start');

      const keywords = app.get(InboundKeywordsService);
      const phone = indianMobile();
      const contact = (await owner.post('/v1/contacts').send({ firstName: 'Stop', email: `stop.${unique()}@example.in`, phone, whatsapp: phone, language: 'hi' }).expect(201)).body;
      // START before any consent: refused.
      expect(await keywords.handle({ tenantId: LOTUS_ID, channel: 'whatsapp', from: phone, text: 'START' })).toMatchObject({ keyword: 'start', result: 'refused', reply: null });
      await owner.post(`/v1/contacts/${contact.id}/consent`).send({ purpose: 'whatsapp', status: 'given' }).expect(201);
      await owner.post(`/v1/contacts/${contact.id}/consent`).send({ purpose: 'sms', status: 'given' }).expect(201);
      const stop = await keywords.handle({ tenantId: LOTUS_ID, channel: 'whatsapp', from: `+91${phone}`, text: 'रोकें' });
      expect(stop).toMatchObject({ keyword: 'stop', result: 'opted_out', contacts: 1 });
      expect(stop.reply).toContain('START');
      const consents = (await owner.get(`/v1/contacts/${contact.id}`).expect(200)).body.consents;
      expect(consents).toMatchObject({ whatsapp: 'withdrawn', sms: 'given' });
      const events = (await owner.get(`/v1/contacts/${contact.id}/events`).expect(200)).body.items;
      expect(events[0]).toMatchObject({ type: 'consent_changed', source: 'stop_keyword' });
      // START on the same channel after a STOP: back in. On SMS (no STOP there): nothing changes.
      expect(await keywords.handle({ tenantId: LOTUS_ID, channel: 'sms', from: phone, text: 'start' })).toMatchObject({ result: 'already' });
      expect(await keywords.handle({ tenantId: LOTUS_ID, channel: 'whatsapp', from: phone, text: 'Start' })).toMatchObject({ result: 'opted_in' });
      // An ordinary message is left alone.
      expect(await keywords.handle({ tenantId: LOTUS_ID, channel: 'sms', from: phone, text: 'Is the sale on?' })).toMatchObject({ keyword: null, result: 'none' });
      // UAE: "B" to 7726, Arabic reply.
      const aePhone = uaeMobile();
      const aeContact = (await desertOwner.post('/v1/contacts').send({ firstName: 'Noor', phone: aePhone, language: 'ar' }).expect(201)).body;
      await desertOwner.post(`/v1/contacts/${aeContact.id}/consent`).send({ purpose: 'sms', status: 'given' }).expect(201);
      const ae = await keywords.handle({ tenantId: DESERT_BLOOM_ID, channel: 'sms', from: `0${aePhone}`, text: 'B' });
      expect(ae).toMatchObject({ result: 'opted_out' });
      expect(ae.reply).toContain('لن تصلك');
      // The owner-only test form.
      await owner.post('/v1/privacy/inbound-test').send({ channel: 'sms', from: phone, text: 'STOP' }).expect(200);
      await marketer.post('/v1/privacy/inbound-test').send({ channel: 'sms', from: phone, text: 'STOP' }).expect(403);
    });
  });

  // ------------------------------------------------------------ M01-05

  describe('Rights requests (M01-05)', () => {
    async function newContact() {
      return (await owner.post('/v1/contacts').send({ firstName: 'Rights', lastName: unique(), email: `rights.${unique()}@example.in`, phone: indianMobile(), city: 'Jaipur' }).expect(201)).body;
    }

    it('logs a request with type, due date from the country pack and status; lifecycle with history and audit', async () => {
      const contact = await newContact();
      const created = (await owner.post('/v1/privacy/requests').send({ contactId: contact.id, type: 'correction', receivedVia: 'email', details: 'Asked to fix the city' }).expect(201)).body;
      const days = app.get(CountryPacksService).get('IN').privacy!.rightsResponseDays;
      expect(days).toBe(30);
      const due = new Date(Date.parse(created.receivedAt) + days * 86_400_000).toISOString().slice(0, 10);
      expect([due, new Date(Date.parse(due) + 86_400_000).toISOString().slice(0, 10)]).toContain(created.dueOn);
      expect(created).toMatchObject({ type: 'correction', status: 'new', due: 'on_time' });
      await owner.post(`/v1/privacy/requests/${created.id}/status`).send({ status: 'rejected' }).expect(400);
      await owner.post(`/v1/privacy/requests/${created.id}/status`).send({ status: 'in_progress' }).expect(200);
      const done = (await owner.post(`/v1/privacy/requests/${created.id}/status`).send({ status: 'completed', outcome: 'City fixed' }).expect(200)).body;
      expect(done.request).toMatchObject({ status: 'completed', outcome: 'City fixed', due: 'closed' });
      expect(done.history.map((item: { event: string }) => item.event)).toEqual(['received', 'started', 'completed']);
      expect((await owner.post(`/v1/privacy/requests/${created.id}/status`).send({ status: 'in_progress' }).expect(409)).body.error.code).toBe('privacy_request_closed');
      // Permission: privacy:manage (Owner, Marketing manager), not Marketer or Agency; companies apart.
      await manager.get(`/v1/privacy/requests/${created.id}`).expect(200);
      await marketer.get('/v1/privacy/requests').expect(403);
      await agency.get('/v1/privacy/requests').expect(403);
      await desertOwner.get(`/v1/privacy/requests/${created.id}`).expect(404);
    });

    it('raises an Inbox item for overdue and due-soon requests; approving acknowledges it', async () => {
      const contact = await newContact();
      const created = (await owner.post('/v1/privacy/requests').send({ contactId: contact.id, type: 'access', receivedVia: 'phone', receivedAt: new Date(Date.now() - 40 * 86_400_000).toISOString() }).expect(201)).body;
      const detail = (await owner.get(`/v1/privacy/requests/${created.id}`).expect(200)).body;
      expect(detail.request).toMatchObject({ due: 'overdue', inboxRequestId: expect.any(String) });
      const inbox = (await manager.get(`/v1/inbox/${detail.request.inboxRequestId}`).expect(200)).body;
      expect(inbox).toMatchObject({ type: 'privacy.request-due', risk: 'high' });
      await manager.post(`/v1/inbox/${detail.request.inboxRequestId}/approve`).send({}).expect(200);
      expect((await owner.get(`/v1/privacy/requests/${created.id}`).expect(200)).body.request.acknowledgedAt).not.toBeNull();
      expect(await app.get(RightsRequestsService).raiseDue(LOTUS_ID)).toBe(0);
    });

    it('exports a person’s data as JSON and PDF, by permission, logged in history and audit', async () => {
      const contact = await newContact();
      const created = (await owner.post('/v1/privacy/requests').send({ contactId: contact.id, type: 'access', receivedVia: 'email' }).expect(201)).body;
      const json = await owner.get(`/v1/privacy/requests/${created.id}/export?format=json`).expect(200);
      expect(json.headers['content-disposition']).toContain(`personal-data-request-${created.number}.json`);
      const data = JSON.parse(json.text);
      expect(data.profile).toMatchObject({ email: contact.email, city: 'Jaipur' });
      expect(data).toHaveProperty('consent');
      expect(data).toHaveProperty('timeline');
      expect(data.rightsRequests[0]).toMatchObject({ type: 'access' });
      const pdf = await owner.get(`/v1/privacy/requests/${created.id}/export?format=pdf`).buffer(true).parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      });
      expect(pdf.status).toBe(200);
      expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
      await marketer.get(`/v1/privacy/requests/${created.id}/export?format=json`).expect(403);
      const audit = await sql<{ action: string; after: { format: string } }>(`SELECT action, after FROM audit.entries WHERE record_id = $1 AND action = 'export' ORDER BY seq`, [created.id]);
      expect(audit.map((entry) => entry.after.format)).toEqual(['json', 'pdf']);
    }, 60_000);

    it('erasure removes personal data, keeps consent records and a tombstone, and blocks re-import and restore', async () => {
      const contact = await newContact();
      await asAdmin((admin) =>
        admin.query(`INSERT INTO contacts.consent_records (tenant_id, contact_id, purpose, status, source, occurred_at, ip) VALUES ($1, $2, 'email', 'given', 'form', now(), '203.0.113.9')`, [LOTUS_ID, contact.id]),
      );
      const created = (await owner.post('/v1/privacy/requests').send({ contactId: contact.id, type: 'erasure', receivedVia: 'email', details: `Please delete ${contact.email}` }).expect(201)).body;
      expect((await owner.post(`/v1/privacy/requests/${created.id}/erase`).send({ confirm: 'erase' }).expect(400)).body.error.code).toBe('privacy_confirm_mismatch');
      const done = (await owner.post(`/v1/privacy/requests/${created.id}/erase`).send({ confirm: 'ERASE' }).expect(200)).body;
      expect(done.request).toMatchObject({ status: 'completed', details: null, contact: { erased: true } });
      const [row] = await sql<Record<string, unknown>>('SELECT * FROM contacts.contacts WHERE id = $1', [contact.id]);
      expect(row).toMatchObject({ first_name: null, last_name: null, email: null, phone: null, city: null, status: 'archived', custom: {} });
      expect(row!.erased_at).not.toBeNull();
      const consent = await sql<{ ip: string }>('SELECT ip FROM contacts.consent_records WHERE contact_id = $1', [contact.id]);
      expect(consent.length).toBeGreaterThan(0);
      expect(consent[0]!.ip).toBe('203.0.113.9');
      const events = await sql<{ summary: Record<string, unknown> }>(`SELECT summary FROM contacts.events WHERE contact_id = $1 AND summary <> '{}'::jsonb`, [contact.id]);
      expect(events.every((event) => JSON.stringify(event.summary) === '{"erased":true}')).toBe(true);
      expect(await sql('SELECT 1 FROM contacts.tombstones WHERE contact_id = $1', [contact.id])).toHaveLength(2);
      // The audit entry never holds the erased values.
      const audit = await sql<{ after: unknown; record_label: string }>(`SELECT after, record_label FROM audit.entries WHERE record_id = $1 AND action = 'erase'`, [contact.id]);
      expect(JSON.stringify(audit)).not.toContain(contact.email);
      expect(JSON.stringify(audit)).not.toContain(contact.lastName);
      // Restore refused; re-import skipped as "erased".
      expect((await owner.post(`/v1/contacts/${contact.id}/status`).send({ status: 'active' }).expect(409)).body.error.code).toBe('contact_erased');
      const draft = (await upload(owner, [['Email', 'Phone'], [contact.email, contact.phone]]).expect(201)).body;
      const preview = (await owner.post(`/v1/contacts/imports/${draft.id}/preview`).send({ mapping: draft.suggested, consent: OWN_CONSENT({ email: 'file' }) }).expect(200)).body;
      expect(preview.counts).toMatchObject({ erased: 1, create: 0, consentRecords: 0 });
      // A STOP from the erased number is confirmed, nothing else.
      expect(await app.get(InboundKeywordsService).handle({ tenantId: LOTUS_ID, channel: 'sms', from: contact.phone, text: 'STOP' })).toMatchObject({ result: 'already', contacts: 0 });
    });

    it('QA-01: erasure leaves no plain email or phone in the send history, journey events, form answers or provider events', async () => {
      const contact = await newContact();
      const [stored] = await sql<{ email: string; phone: string; brand: string }>('SELECT email, phone, brand_ids[1] AS brand FROM contacts.contacts WHERE id = $1', [contact.id]);
      const { email, phone } = stored!;
      const brand = stored!.brand ?? lotusBrands[0]!.id;
      await asAdmin(async (client) => {
        await client.query(`SELECT set_config('app.tenant_id', $1, false)`, [LOTUS_ID]);
        // A copy of the sample email send, with one message to this person.
        const send = (await client.query<{ id: string }>(
          `INSERT INTO email.sends SELECT (jsonb_populate_record(NULL::email.sends, to_jsonb(s) || $2::jsonb)).* FROM email.sends s WHERE s.id = $1 RETURNING id`,
          ['e3a10000-0000-4000-8000-500000000001', JSON.stringify({ id: crypto.randomUUID(), brand_id: brand, campaign_id: null, name: `QA-01 ${unique()}`, sample: false })],
        )).rows[0]!.id;
        await client.query(`INSERT INTO email.send_messages (tenant_id, send_id, brand_id, contact_id, email, status, due_at, sent_at) VALUES ($1, $2, $3, $4, $5, 'sent', now(), now())`, [LOTUS_ID, send, brand, contact.id, email]);
        // An SMS sent to them, a journey event about them, a form answer's confirmation address and a provider event for their number.
        await client.query(`INSERT INTO messaging.messages (tenant_id, brand_id, contact_id, channel, category, status, compliance, to_phone) VALUES ($1, $2, $3, 'sms', 'promotional', 'sent', '{"decision": "allow", "reasons": []}'::jsonb, $4)`, [LOTUS_ID, brand, contact.id, phone]);
        await client.query(`INSERT INTO journeys.events (tenant_id, source, source_id, type, contact_id, email, data) VALUES ($1, 'qa', $2, 'qa_event', $3, $4, $5::jsonb)`, [LOTUS_ID, `qa-${unique()}`, contact.id, email, JSON.stringify({ email, phone })]);
      });
      const request = (await owner.post('/v1/privacy/requests').send({ contactId: contact.id, type: 'erasure', receivedVia: 'email' }).expect(201)).body;
      await owner.post(`/v1/privacy/requests/${request.id}/erase`).send({ confirm: 'ERASE' }).expect(200);
      expect(await sql('SELECT 1 FROM email.send_messages WHERE email = $1', [email])).toHaveLength(0);
      expect(await sql('SELECT 1 FROM email.send_messages WHERE contact_id = $1', [contact.id])).toHaveLength(1); // the delivery row stays for the report
      expect(await sql('SELECT 1 FROM messaging.messages WHERE to_phone = $1', [phone])).toHaveLength(0);
      expect(await sql(`SELECT 1 FROM journeys.events WHERE email = $1 OR data::text LIKE '%' || $1 || '%' OR data::text LIKE '%' || $2 || '%'`, [email, phone])).toHaveLength(0);
      expect(await sql('SELECT 1 FROM forms.submissions WHERE confirm_email = $1', [email])).toHaveLength(0);
      expect(await sql('SELECT 1 FROM messaging.provider_events WHERE phone = $1', [phone])).toHaveLength(0);
    });

    it('QA-02/20/22: erasure also clears provider history, missed calls, qualifying chats, orders, typed form answers and contacts merged into the person', async () => {
      const contact = await newContact();
      const merged = await newContact();
      const [a] = await sql<{ email: string; phone: string }>('SELECT email, phone FROM contacts.contacts WHERE id = $1', [contact.id]);
      const [b] = await sql<{ email: string; phone: string }>('SELECT email, phone FROM contacts.contacts WHERE id = $1', [merged.id]);
      const brand = lotusBrands[0]!.id;
      const formAnswers = await asAdmin(async (client) => {
        await client.query(`SELECT set_config('app.tenant_id', $1, false)`, [LOTUS_ID]);
        // The second contact was merged into the first earlier.
        await client.query(`UPDATE contacts.contacts SET status = 'archived', merged_into = $2, archived_at = now() WHERE id = $1`, [merged.id, contact.id]);
        const send = (await client.query<{ id: string }>(
          `INSERT INTO email.sends SELECT (jsonb_populate_record(NULL::email.sends, to_jsonb(s) || $2::jsonb)).* FROM email.sends s WHERE s.id = $1 RETURNING id`,
          ['e3a10000-0000-4000-8000-500000000001', JSON.stringify({ id: crypto.randomUUID(), brand_id: brand, campaign_id: null, name: `QA-22 ${unique()}`, sample: false })],
        )).rows[0]!.id;
        await client.query(`INSERT INTO email.send_messages (tenant_id, send_id, brand_id, contact_id, email, status, due_at, sent_at) VALUES ($1, $2, $3, $4, $5, 'sent', now(), now())`, [LOTUS_ID, send, brand, merged.id, b!.email]);
        const config = (await client.query<{ id: string }>(`SELECT id FROM email.provider_configs LIMIT 1`)).rows[0]!.id;
        for (const email of [a!.email, b!.email]) {
          await client.query(`INSERT INTO email.provider_events (tenant_id, config_id, provider, event_id, type, email) VALUES ($1, $2, 'mock', $3, 'delivered', $4)`, [LOTUS_ID, config, `qa-${unique()}`, email]);
        }
        const number = (await client.query<{ id: string }>('SELECT id FROM leads.missed_call_numbers LIMIT 1')).rows[0]!.id;
        await client.query(`INSERT INTO leads.missed_calls (tenant_id, number_id, call_id, from_phone, outcome) VALUES ($1, $2, $3, $4, 'repeat')`, [LOTUS_ID, number, `qa-${unique()}`, a!.phone]);
        const lead = (await client.query<{ id: string }>('SELECT id FROM pipeline.records LIMIT 1')).rows[0]!.id;
        await client.query(`INSERT INTO leads.qualifying_runs (tenant_id, brand_id, lead_id, contact_id, phone, questions, state, answers) VALUES ($1, $2, $3, $4, $5, '[]'::jsonb, 'waiting', '{"budget": "50000"}'::jsonb)`, [LOTUS_ID, brand, lead, contact.id, a!.phone]);
        await client.query(`INSERT INTO sales.orders (tenant_id, brand_id, source, external_id, currency, amount, ordered_at, contact_id, email) VALUES ($1, $2, 'manual', $3, 'INR', 100, now(), $4, $5)`, [LOTUS_ID, brand, `qa-${unique()}`, merged.id, b!.email]);
        // A form answer of theirs: every field of the published form filled in.
        const form = (await client.query<{ id: string; version: number; brand_id: string; fields: { key: string; type: string }[] }>(
          `SELECT f.id, v.version, f.brand_id, v.definition -> 'fields' AS fields FROM forms.forms f JOIN forms.versions v ON v.form_id = f.id AND v.version = f.published_version LIMIT 1`,
        )).rows[0]!;
        const answers = Object.fromEntries(form.fields.map((field) => [field.key, field.type === 'email' ? a!.email : field.type === 'phone' ? a!.phone : `typed ${field.key}`]));
        await client.query(
          `INSERT INTO forms.submissions (tenant_id, form_id, version, brand_id, status, answers, contact_id, ip, user_agent) VALUES ($1, $2, $3, $4, 'received', $5::jsonb, $6, '203.0.113.7', 'QA browser')`,
          [LOTUS_ID, form.id, form.version, form.brand_id, JSON.stringify(answers), contact.id],
        );
        // An answer held for their confirmed email (not linked to any contact yet).
        await client.query(
          `INSERT INTO forms.submissions (tenant_id, form_id, version, brand_id, status, answers, confirm_email, link_status, held_intake, ip, user_agent) VALUES ($1, $2, $3, $4, 'received', $5::jsonb, $6, 'awaiting_confirmation', $7::jsonb, '203.0.113.8', 'QA browser')`,
          [LOTUS_ID, form.id, form.version, form.brand_id, JSON.stringify(answers), a!.email, JSON.stringify({ email: a!.email, phone: a!.phone })],
        );
        // An answer held for their number only (no email typed, so never linked).
        await client.query(
          `INSERT INTO forms.submissions (tenant_id, form_id, version, brand_id, status, answers, link_status, held_intake, ip, user_agent) VALUES ($1, $2, $3, $4, 'received', $5::jsonb, 'not_linked', $6::jsonb, '203.0.113.9', 'QA browser')`,
          [LOTUS_ID, form.id, form.version, form.brand_id, JSON.stringify({ ...answers, email: undefined }), JSON.stringify({ person: { email: null, phone: a!.phone, whatsapp: null, name: 'Typed Name' } })],
        );
        // M20 fix round 1: an RCS reply and a voice call of theirs, and their own time zone.
        await client.query(`UPDATE contacts.contacts SET time_zone = 'Asia/Dubai' WHERE id = $1`, [contact.id]);
        await client.query(
          `INSERT INTO channels.messages (tenant_id, brand_id, channel, provider, contact_id, kind, category, status, content, details)
           VALUES ($1, $2, 'rcs', 'practice', $3, 'campaign', 'promotional', 'replied', $4::jsonb, $5::jsonb),
                  ($1, $2, 'voice', 'practice', $3, 'campaign', 'promotional', 'completed', $6::jsonb, $7::jsonb)`,
          [
            LOTUS_ID,
            brand,
            contact.id,
            JSON.stringify({ text: `Hello ${a!.email}`, country: 'IN' }),
            JSON.stringify({ reply: `Call me on ${a!.phone}` }),
            JSON.stringify({ script: `Script for ${a!.phone}`, language: 'en' }),
            JSON.stringify({ keys: '1', country: 'IN', to: a!.phone }),
          ],
        );
        return { fields: form.fields };
      });
      const request = (await owner.post('/v1/privacy/requests').send({ contactId: contact.id, type: 'erasure', receivedVia: 'email' }).expect(201)).body;
      await owner.post(`/v1/privacy/requests/${request.id}/erase`).send({ confirm: 'ERASE' }).expect(200);
      for (const email of [a!.email, b!.email]) {
        expect(await sql('SELECT 1 FROM email.provider_events WHERE email = $1', [email])).toHaveLength(0);
        expect(await sql('SELECT 1 FROM email.send_messages WHERE email = $1', [email])).toHaveLength(0);
        expect(await sql('SELECT 1 FROM sales.orders WHERE email = $1', [email])).toHaveLength(0);
        expect(await sql('SELECT 1 FROM contacts.contacts WHERE email = $1', [email])).toHaveLength(0);
      }
      expect(await sql('SELECT 1 FROM leads.missed_calls WHERE from_phone = $1', [a!.phone])).toHaveLength(0);
      // M20 fix round 1: RCS and voice rows keep only status, times and country; the time zone goes.
      const channelRows = await sql<{ channel: string; status: string; content: Record<string, unknown>; details: Record<string, unknown> }>('SELECT channel, status, content, details FROM channels.messages WHERE contact_id = $1 ORDER BY channel', [contact.id]);
      expect(channelRows).toEqual([
        { channel: 'rcs', status: 'replied', content: { country: 'IN', erased: true }, details: { erased: true } },
        { channel: 'voice', status: 'completed', content: { erased: true }, details: { country: 'IN', erased: true } },
      ]);
      expect(await sql('SELECT time_zone FROM contacts.contacts WHERE id = $1', [contact.id])).toEqual([{ time_zone: null }]);
      const [run] = await sql<{ phone: string | null; answers: unknown; state: string }>('SELECT phone, answers, state FROM leads.qualifying_runs WHERE contact_id = $1', [contact.id]);
      expect(run).toMatchObject({ phone: null, answers: {}, state: 'expired' });
      const [submission] = await sql<{ answers: Record<string, unknown>; ip: string | null; user_agent: string | null }>('SELECT answers, ip, user_agent FROM forms.submissions WHERE contact_id = $1', [contact.id]);
      const kept = formAnswers.fields.filter((field) => ['number', 'select', 'multi_select', 'checkbox'].includes(field.type)).map((field) => field.key);
      expect(Object.keys(submission!.answers).sort()).toEqual(kept.sort());
      expect(submission).toMatchObject({ ip: null, user_agent: null });
      // The answer held for their address (not linked to them yet) loses it too.
      expect(await sql(`SELECT 1 FROM forms.submissions WHERE answers::text LIKE '%' || $1 || '%' OR held_intake::text LIKE '%' || $1 || '%'`, [a!.email])).toHaveLength(0);
      expect(await sql(`SELECT 1 FROM forms.submissions WHERE answers::text LIKE '%' || $1 || '%' OR held_intake::text LIKE '%' || $1 || '%'`, [a!.phone])).toHaveLength(0);
      // The merged contact is erased too (it keeps its merge link), and tombstones keep both people's addresses out.
      const [mergedRow] = await sql<{ merged_into: string; erased_at: Date | null; phone: string | null }>('SELECT merged_into, erased_at, phone FROM contacts.contacts WHERE id = $1', [merged.id]);
      expect(mergedRow).toMatchObject({ merged_into: contact.id, phone: null });
      expect(mergedRow!.erased_at).not.toBeNull();
      expect(await sql('SELECT 1 FROM contacts.tombstones WHERE contact_id = $1', [contact.id])).toHaveLength(4);
    });

    it('QA-21: an open or click that arrives after the erasure is kept without the address, and journeys never see it', async () => {
      const contact = await newContact();
      const [stored] = await sql<{ email: string }>('SELECT email FROM contacts.contacts WHERE id = $1', [contact.id]);
      const request = (await owner.post('/v1/privacy/requests').send({ contactId: contact.id, type: 'erasure', receivedVia: 'email' }).expect(201)).body;
      await owner.post(`/v1/privacy/requests/${request.id}/erase`).send({ confirm: 'ERASE' }).expect(200);
      const [config] = await sql<{ id: string; tenant_id: string; provider: string; mode: string; brand_id: string }>(`SELECT id, tenant_id, provider, mode, brand_id FROM email.provider_configs WHERE tenant_id = $1 LIMIT 1`, [LOTUS_ID]);
      const eventId = `qa-late-${unique()}`;
      await app.get(EmailEventsService).ingest(config! as never, [
        { eventId, type: 'opened', email: stored!.email, bounce: null, messageId: null, occurredAt: null, url: null, reason: null } as never,
      ]);
      const [event] = await sql<{ id: string; email: string }>('SELECT id, email FROM email.provider_events WHERE event_id = $1', [eventId]);
      expect(event!.email).toBe('erased@erased.invalid');
      expect(await sql('SELECT 1 FROM email.provider_events WHERE email = $1', [stored!.email])).toHaveLength(0);
      expect(await sql('SELECT 1 FROM journeys.events WHERE email = $1 OR email LIKE $2', [stored!.email, '%@erased.invalid'])).toHaveLength(0);
    });

    it('objection and withdrawal record a status for every purpose; preference-page requests wait for confirmation', async () => {
      const contact = await newContact();
      const objection = (await owner.post('/v1/privacy/requests').send({ contactId: contact.id, type: 'objection', receivedVia: 'letter' }).expect(201)).body;
      expect((await owner.post(`/v1/privacy/requests/${objection.id}/erase`).send({ confirm: 'ERASE' }).expect(409)).body.error.code).toBe('privacy_wrong_type');
      await owner.post(`/v1/privacy/requests/${objection.id}/apply-consent`).expect(200);
      expect((await owner.get(`/v1/contacts/${contact.id}`).expect(200)).body.consents).toEqual({ email: 'objected', whatsapp: 'objected', sms: 'objected', calls: 'objected', profiling: 'objected' });
      const token = (await owner.get(`/v1/contacts/${contact.id}/preference-link`).expect(200)).body.preferencesUrl.split('/preferences/')[1];
      await owner.post(`/v1/public/preferences/${token}/requests`).send({ type: 'erasure' }).expect(201);
      const list = (await owner.get(`/v1/privacy/requests?contactId=${contact.id}`).expect(200)).body.items;
      expect(list.find((item: { receivedVia: string }) => item.receivedVia === 'preference_page')).toMatchObject({ type: 'erasure', status: 'awaiting_confirmation', dueOn: null, due: 'not_started' });
      await owner.post('/v1/public/preferences/bad.token.x/requests').send({ type: 'erasure' }).expect(404);
    });
  });

  // ------------------------------------------------------------ M01 system test fixes

  describe('M01 system test fixes', () => {
    const anon = () => request(app.getHttpServer());
    async function personWithLink(values: Record<string, unknown> = {}) {
      const contact = (await owner.post('/v1/contacts').send({ firstName: 'Fix', lastName: unique(), email: `fix.${unique()}@example.in`, phone: indianMobile(), ...values }).expect(201)).body;
      const link = (await owner.get(`/v1/contacts/${contact.id}/preference-link`).expect(200)).body;
      return { contact, token: link.preferencesUrl.split('/preferences/')[1] as string };
    }
    const confirmTokenFor = (email: string) => {
      const message = mailer.sent.filter((item) => item.to === email).at(-1);
      return message?.text.match(/\/preferences\/confirm\/([A-Za-z0-9_.-]+)\?lang=/)?.[1];
    };

    it('MF-4: "Delete my data" waits for the emailed confirmation; erase and export refused until then; no repeats', async () => {
      const { contact, token } = await personWithLink({ language: 'hi' });
      const first = (await owner.post(`/v1/public/preferences/${token}/requests`).send({ type: 'erasure' }).expect(201)).body;
      expect(first).toEqual({ received: true, status: 'awaiting_confirmation' });
      const email = mailer.sent.filter((item) => item.to === contact.email).at(-1)!;
      expect(email.subject).toBe('अपना डेटा मिटाने के अनुरोध की पुष्टि करें');
      const link = confirmTokenFor(contact.email)!;
      expect(link).toBeTruthy();
      // Only a keyed hash of the link is stored.
      const [stored] = await sql<{ confirm_hash: string }>(`SELECT confirm_hash FROM privacy.requests WHERE contact_id = $1`, [contact.id]);
      expect(stored!.confirm_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(stored!.confirm_hash).not.toContain(link.split('.')[2]);
      // Clicking again does not make a second request.
      expect((await owner.post(`/v1/public/preferences/${token}/requests`).send({ type: 'erasure' }).expect(201)).body.status).toBe('already_open');
      const items = (await owner.get(`/v1/privacy/requests?contactId=${contact.id}`).expect(200)).body.items;
      expect(items).toHaveLength(1);
      const id = items[0].id;
      expect((await owner.post(`/v1/privacy/requests/${id}/erase`).send({ confirm: 'ERASE' }).expect(409)).body.error.code).toBe('privacy_not_confirmed');
      expect((await owner.get(`/v1/privacy/requests/${id}/export?format=json`).expect(409)).body.error.code).toBe('privacy_not_confirmed');
      await owner.post(`/v1/privacy/requests/${id}/status`).send({ status: 'in_progress' }).expect(409);
      // The repeat sent a fresh link: the first one no longer works; a tampered one never does.
      const fresh = confirmTokenFor(contact.email)!;
      expect(fresh).not.toBe(link);
      await owner.post(`/v1/public/privacy-confirm/${link}`).expect(404);
      await owner.post(`/v1/public/privacy-confirm/${fresh.slice(0, -1)}${fresh.endsWith('A') ? 'B' : 'A'}`).expect(404);
      await anon().post(`/v1/public/privacy-confirm/${fresh}`).expect(403);
      expect((await owner.post(`/v1/public/privacy-confirm/${fresh}`).expect(200)).body).toEqual({ confirmed: true, type: 'erasure' });
      expect((await owner.post(`/v1/public/privacy-confirm/${fresh}`).expect(404)).body.error.code).toBe('privacy_confirm_invalid');
      const detail = (await owner.get(`/v1/privacy/requests/${id}`).expect(200)).body;
      const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
      expect(detail.request).toMatchObject({ status: 'new', due: 'on_time', confirmedAt: expect.any(String) });
      expect(detail.request.dueOn).toBe(new Date(Date.parse(today) + 30 * 86_400_000).toISOString().slice(0, 10));
      expect(detail.history.map((item: { event: string }) => item.event)).toEqual(['received', 'confirmation_sent', 'confirmation_sent', 'confirmed']);
      await owner.post(`/v1/privacy/requests/${id}/erase`).send({ confirm: 'ERASE' }).expect(200);
    });

    it('MF-4: an expired link does not work; no email on file needs an identity check by staff', async () => {
      const { contact, token } = await personWithLink();
      await owner.post(`/v1/public/preferences/${token}/requests`).send({ type: 'access' }).expect(201);
      const link = confirmTokenFor(contact.email)!;
      await sql(`UPDATE privacy.requests SET confirm_expires_at = now() - interval '1 minute' WHERE contact_id = $1`, [contact.id]);
      await owner.post(`/v1/public/privacy-confirm/${link}`).expect(404);

      const phoneOnly = await personWithLink({ email: null });
      expect((await owner.post(`/v1/public/preferences/${phoneOnly.token}/requests`).send({ type: 'erasure' }).expect(201)).body.status).toBe('needs_identity_check');
      const [item] = (await owner.get(`/v1/privacy/requests?contactId=${phoneOnly.contact.id}`).expect(200)).body.items;
      expect(item).toMatchObject({ status: 'needs_identity_check', dueOn: null });
      await owner.post(`/v1/privacy/requests/${item.id}/erase`).send({ confirm: 'ERASE' }).expect(409);
      await owner.post(`/v1/privacy/requests/${item.id}/verify-identity`).send({}).expect(400);
      await marketer.post(`/v1/privacy/requests/${item.id}/verify-identity`).send({ note: 'x' }).expect(403);
      const checked = (await owner.post(`/v1/privacy/requests/${item.id}/verify-identity`).send({ note: 'Called the number on file; they confirmed.' }).expect(200)).body;
      expect(checked.request).toMatchObject({ status: 'new', due: 'on_time' });
      expect(checked.history.at(-1)).toMatchObject({ event: 'identity_checked', note: 'Called the number on file; they confirmed.' });
      await owner.post(`/v1/privacy/requests/${item.id}/verify-identity`).send({ note: 'again' }).expect(409);
    });

    it('MF-4: public preference POSTs are rate-limited per link', async () => {
      await resetSignInLimits();
      const { token } = await personWithLink();
      for (let i = 0; i < 5; i += 1) await owner.post(`/v1/public/preferences/${token}/requests`).send({ type: 'access' }).expect(201);
      expect((await owner.post(`/v1/public/preferences/${token}/requests`).send({ type: 'access' }).expect(429)).body.error.code).toBe('too_many_requests');
      await resetSignInLimits();
    });

    it('MF-2: an import dated today never outranks a withdrawal made later today; the database refuses future consent', async () => {
      const email = `today.${unique()}@example.in`;
      const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
      const draft = (await upload(owner, [['Email'], [email]]).expect(201)).body;
      const consent = { ...OWN_CONSENT({ email: 'file' }), proof: { source: 'Store sign-up sheet', collectedOn: today } };
      await owner.post(`/v1/contacts/imports/${draft.id}/commit`).send({ mapping: draft.suggested, consent }).expect(200);
      const [contact] = await sql<{ id: string }>('SELECT id FROM contacts.contacts WHERE email = $1', [email]);
      const [imported] = await sql<{ ok: boolean; start: boolean }>(
        `SELECT occurred_at <= recorded_at AS ok, occurred_at = LEAST(($2::date)::timestamp AT TIME ZONE 'Asia/Kolkata', recorded_at) AS start FROM contacts.consent_records WHERE contact_id = $1`,
        [contact!.id, today],
      );
      expect(imported).toEqual({ ok: true, start: true });
      const token = (await owner.get(`/v1/contacts/${contact!.id}/preference-link`).expect(200)).body.preferencesUrl.split('/preferences/')[1];
      await owner.post(`/v1/public/preferences/${token}`).send({ purposes: { email: false } }).expect(200);
      expect((await owner.get(`/v1/contacts/${contact!.id}`).expect(200)).body.consents.email).toBe('withdrawn');
      await expect(
        sql(`INSERT INTO contacts.consent_records (tenant_id, contact_id, purpose, status, source, occurred_at) VALUES ($1, $2, 'email', 'given', 'import', now() + interval '2 hours')`, [LOTUS_ID, contact!.id]),
      ).rejects.toThrow(/consent_records_not_in_future/);
    });

    it('MF-3: an erased person is not re-added by hand (unless privacy:manage confirms, audited) or by a CRM pull', async () => {
      const { contact } = await personWithLink();
      const request = (await owner.post('/v1/privacy/requests').send({ contactId: contact.id, type: 'erasure', receivedVia: 'email' }).expect(201)).body;
      await owner.post(`/v1/privacy/requests/${request.id}/erase`).send({ confirm: 'ERASE' }).expect(200);
      // Not an English word: content-draft redaction (later test files) hides contact names in text.
      const again = { firstName: 'Zorvekh', email: contact.email };
      const refused = (await owner.post('/v1/contacts').send(again).expect(409)).body.error;
      expect(refused).toMatchObject({ code: 'contact_previously_erased', fields: [{ field: 'email', code: 'contact_previously_erased' }] });
      // A marketer cannot confirm; nor can a changed phone on an existing contact slip through.
      await marketer.post('/v1/contacts').send({ ...again, confirmErased: true }).expect(409);
      const other = (await owner.post('/v1/contacts').send({ firstName: 'Quillanth', email: `other.${unique()}@example.in` }).expect(201)).body;
      await owner.patch(`/v1/contacts/${other.id}`).send({ phone: contact.phone }).expect(409);
      const back = (await owner.post('/v1/contacts').send({ ...again, confirmErased: true }).expect(201)).body;
      const [entry] = await sql<{ after: Record<string, unknown> }>(`SELECT after FROM audit.entries WHERE record_id = $1 AND action = 'create'`, [back.id]);
      expect(entry!.after.reAddedAfterErasure).toEqual(['email']);

      // CRM "Sync now": the erased phone is skipped and counted.
      const service = app.get(ContactsService);
      const result = await service.pullFromCrm(LOTUS_ID, [
        { id: `crm-${unique()}`, marketingContactId: '', firstName: 'Crm', lastName: 'Erased', email: null, phone: contact.phone, companyId: null, country: 'IN', ownerName: null, updatedAt: new Date().toISOString() },
      ]);
      expect(result).toEqual({ skippedErased: 1 });
      expect(await sql('SELECT 1 FROM contacts.contacts WHERE phone = $1 AND erased_at IS NULL', [contact.phone])).toHaveLength(0);
    });

    it('MF-1: the database refuses another company’s brand; seeded contacts carry their own; replies fall back to the company name', async () => {
      const [desertBrand] = await sql<{ id: string }>('SELECT id FROM tenant.brands WHERE tenant_id = $1 LIMIT 1', [DESERT_BLOOM_ID]);
      await expect(
        sql(`INSERT INTO contacts.contacts (tenant_id, display_name, email, language, brand_ids) VALUES ($1, 'Wrong brand', $2, 'en', ARRAY[$3]::uuid[])`, [LOTUS_ID, `wrong.${unique()}@example.in`, desertBrand!.id]),
      ).rejects.toThrow(/brand of another company/);
      await expect(sql(`INSERT INTO segments.segments (tenant_id, kind, name, brand_id) VALUES ($1, 'list', $2, $3)`, [LOTUS_ID, `Wrong ${unique()}`, desertBrand!.id])).rejects.toThrow(/brand of another company/);
      const [foreign] = await sql<{ n: number }>(
        `SELECT count(*)::int AS n FROM contacts.contacts c, unnest(c.brand_ids) b JOIN tenant.brands tb ON tb.id = b WHERE tb.tenant_id <> c.tenant_id`,
      );
      expect(foreign!.n).toBe(0);
      const stranger = await app.get(InboundKeywordsService).handle({ tenantId: LOTUS_ID, channel: 'sms', from: `+91${indianMobile()}`, text: 'STOP' });
      expect(stranger.reply).toContain('Lotus Retail');
      const { token } = await personWithLink();
      expect((await anon().get(`/v1/public/preferences/${token}`).expect(200)).body.brand.name).toMatch(/^Lotus /);
    });

    it('Copy preference link: contacts:edit, written to the audit log without the link', async () => {
      const { contact } = await personWithLink();
      const copied = (await owner.post(`/v1/contacts/${contact.id}/preference-link/copy`).send({}).expect(200)).body;
      expect(copied.preferencesUrl).toMatch(/\/preferences\//);
      const entries = await sql<{ after: Record<string, unknown> }>(`SELECT after FROM audit.entries WHERE record_id = $1 AND action = 'export'`, [contact.id]);
      expect(entries.some((entry) => entry.after.preferenceLink === 'copied')).toBe(true);
      expect(JSON.stringify(entries)).not.toContain(copied.preferencesUrl.split('/preferences/')[1]);
      await desertOwner.post(`/v1/contacts/${contact.id}/preference-link/copy`).send({}).expect(404);
    });

    it('CAN-WAIT 5: draft imports older than 7 days are discarded and their rows cleared', async () => {
      const draft = (await upload(owner, [['Email'], [`old.${unique()}@example.in`]]).expect(201)).body;
      const recent = (await upload(owner, [['Email'], [`new.${unique()}@example.in`]]).expect(201)).body;
      await sql(`UPDATE contacts.imports SET created_at = now() - interval '8 days' WHERE id = $1`, [draft.id]);
      expect(await app.get(ImportsService).purgeOldDrafts()).toBeGreaterThanOrEqual(1);
      const rows = await sql<{ id: string; status: string; rows: unknown }>('SELECT id, status, rows FROM contacts.imports WHERE id = ANY($1::uuid[])', [[draft.id, recent.id]]);
      expect(rows.find((row) => row.id === draft.id)).toMatchObject({ status: 'discarded', rows: null });
      expect(rows.find((row) => row.id === recent.id)).toMatchObject({ status: 'draft' });
    });
  });
});
