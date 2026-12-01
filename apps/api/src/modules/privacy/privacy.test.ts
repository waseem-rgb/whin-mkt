// M01-02 (imports), M01-08 (preference centre, unsubscribe, STOP keywords), M01-05 (rights requests).
import type { INestApplication } from '@nestjs/common';
import ExcelJS from 'exceljs';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AGENCY, DESERT_BLOOM_ID, DESERT_OWNER, LOTUS_ID, LOTUS_MANAGER, LOTUS_MARKETER, LOTUS_OWNER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { suggestMapping } from '../contacts/imports.service.js';
import { CountryPacksService } from '../country-packs/country-packs.service.js';
import { InboundKeywordsService, keywordOf } from './inbound-keywords.service.js';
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
      expect(ledger[0]).toMatchObject({ purpose: 'email', status: 'given', source: 'import', occurredAt: '2026-10-20T12:00:00.000Z' });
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
      await owner.post(`/v1/contacts/${contact.id}/consent`).send({ purpose: 'email', status: 'given', ip: '203.0.113.9' }).expect(201);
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

    it('objection and withdrawal record a status for every purpose; preference-page requests are verified by the link', async () => {
      const contact = await newContact();
      const objection = (await owner.post('/v1/privacy/requests').send({ contactId: contact.id, type: 'objection', receivedVia: 'letter' }).expect(201)).body;
      expect((await owner.post(`/v1/privacy/requests/${objection.id}/erase`).send({ confirm: 'ERASE' }).expect(409)).body.error.code).toBe('privacy_wrong_type');
      await owner.post(`/v1/privacy/requests/${objection.id}/apply-consent`).expect(200);
      expect((await owner.get(`/v1/contacts/${contact.id}`).expect(200)).body.consents).toEqual({ email: 'objected', whatsapp: 'objected', sms: 'objected', calls: 'objected', profiling: 'objected' });
      const token = (await owner.get(`/v1/contacts/${contact.id}/preference-link`).expect(200)).body.preferencesUrl.split('/preferences/')[1];
      await owner.post(`/v1/public/preferences/${token}/requests`).send({ type: 'erasure' }).expect(201);
      const list = (await owner.get(`/v1/privacy/requests?contactId=${contact.id}`).expect(200)).body.items;
      expect(list.find((item: { receivedVia: string }) => item.receivedVia === 'preference_page')).toMatchObject({ type: 'erasure', status: 'new' });
      await owner.post('/v1/public/preferences/bad.token.x/requests').send({ type: 'erasure' }).expect(404);
    });
  });
});
