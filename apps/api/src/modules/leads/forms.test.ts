// M08-01: forms through the API — the builder (draft, publish creates a version, the link keeps the
// published version), the public form (fields, consent boxes worded by the country pack, the notice
// link), answers through the lead intake (contact found by email or phone, never overwritten; one
// open lead updated; UTM tags and the WHIN campaign; consent only for ticked boxes, double opt-in),
// spam protection (honeypot, start token, too fast, proof of work, duplicates, limits), the answers
// list and CSV (masked without contacts:view / contacts:export), roles and company isolation.
// Works on Lotus Kids (the samples use Lotus Home) except the campaign check; every row this file
// makes is removed or archived afterwards.
import { createHmac, randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AGENCY, DESERT_OWNER, LOTUS_ID, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, ORIGIN, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { solveProofOfWork } from './form-spam.js';
import { FormsPublicService } from './forms-public.service.js';

const unique = () => Math.random().toString(36).slice(2, 8);

describe('Forms (M08-01)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  let desert: request.Agent;
  let kids: string;
  let home: string;
  const forms: string[] = [];
  const contacts: string[] = [];
  const emails: string[] = [];
  let addedSalt = false;

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    desert = await signedIn(app, mailer, DESERT_OWNER);
    const brands = (await owner.get('/v1/brands').expect(200)).body.items as { id: string; name: string }[];
    kids = brands.find((brand) => brand.name === 'Lotus Kids')!.id;
    home = brands.find((brand) => brand.name === 'Lotus Home')!.id;
  });

  beforeEach(async () => {
    await asAdmin((client) => client.query(`DELETE FROM identity.rate_limits WHERE key LIKE 'v1:form-%'`));
  });

  afterAll(async () => {
    await asAdmin(async (client) => {
      const made = (await client.query<{ id: string }>(`SELECT id FROM contacts.contacts WHERE tenant_id = $1 AND (email = ANY($2::text[]) OR id = ANY($3::uuid[]))`, [LOTUS_ID, emails, contacts])).rows.map((row) => row.id);
      await client.query('DELETE FROM forms.submissions WHERE form_id = ANY($1::uuid[])', [forms]);
      await client.query('DELETE FROM pipeline.records WHERE form_id = ANY($1::uuid[]) OR contact_id = ANY($2::uuid[])', [forms, made]);
      await client.query('DELETE FROM scoring.history WHERE contact_id = ANY($1::uuid[])', [made]);
      await client.query('DELETE FROM scoring.scores WHERE contact_id = ANY($1::uuid[])', [made]);
      await client.query('DELETE FROM contacts.tombstones WHERE contact_id = ANY($1::uuid[])', [made]);
      if (addedSalt) await client.query('DELETE FROM contacts.privacy_salts WHERE tenant_id = $1', [LOTUS_ID]);
      await client.query('DELETE FROM forms.versions WHERE form_id = ANY($1::uuid[])', [forms]);
      await client.query('DELETE FROM forms.forms WHERE id = ANY($1::uuid[])', [forms]);
      // The consent ledger and timeline cannot be deleted: the contacts this file made are archived.
      await client.query(`UPDATE contacts.contacts SET status = 'archived' WHERE id = ANY($1::uuid[])`, [made]);
      await client.query(`DELETE FROM identity.rate_limits WHERE key LIKE 'v1:form-%'`);
    });
    await app.close();
  });

  const publicApi = () => request(app.getHttpServer());

  /** A Lotus Kids form (or another brand's) with the given definition changes, published. */
  async function publishedForm(change: (definition: Record<string, unknown>) => void = () => {}, brandId = kids) {
    const made = (await owner.post('/v1/forms').send({ brandId, name: `Test form ${unique()}` }).expect(201)).body;
    forms.push(made.id);
    const definition = structuredClone(made.draft);
    definition.spam.minSeconds = 0;
    change(definition);
    await owner.put(`/v1/forms/${made.id}`).send({ definition }).expect(200);
    return (await owner.post(`/v1/forms/${made.id}/publish`).expect(200)).body as { id: string; publicKey: string; publishedVersion: number; draft: Record<string, unknown> };
  }

  /** Loads the form (for its start token) and sends the answers; `.expect(status)` checks the answer. */
  function submit(key: string, answers: Record<string, unknown>, extra: Record<string, unknown> = {}) {
    for (const value of Object.values(answers)) if (typeof value === 'string' && value.includes('@')) emails.push(value.toLowerCase());
    const sent = (async () => {
      const page = (await publicApi().get(`/v1/public/forms/${key}`).expect(200)).body;
      return publicApi()
        .post(`/v1/public/forms/${key}/submit`)
        .set('Origin', ORIGIN)
        .send({ token: page.token, language: 'en', answers, ...extra });
    })();
    return Object.assign(sent, {
      expect: async (status: number) => {
        const response = await sent;
        expect(response.status, JSON.stringify(response.body)).toBe(status);
        return response;
      },
    });
  }

  const contactByEmail = async (email: string) =>
    (await asAdmin((client) => client.query<{ id: string; display_name: string; phone: string | null; country: string | null; source: string; brand_ids: string[] }>(`SELECT id, display_name, phone, country, source, brand_ids FROM contacts.contacts WHERE tenant_id = $1 AND email = $2 AND status = 'active'`, [LOTUS_ID, email]))).rows[0];
  const leadsOf = async (contactId: string) =>
    (await asAdmin((client) => client.query<{ id: string; source: string; utm: Record<string, string>; campaign_id: string | null; consent_basis: string; status: string; form_id: string | null }>(`SELECT id, source, utm, campaign_id, consent_basis, status, form_id FROM pipeline.records WHERE contact_id = $1 AND kind = 'lead' ORDER BY created_at`, [contactId]))).rows;
  const ledgerOf = async (contactId: string) =>
    (await asAdmin((client) => client.query<{ purpose: string; status: string; source: string; proof: string; notice_version_id: string | null }>(`SELECT purpose, status, source, proof, notice_version_id FROM contacts.consent_records WHERE contact_id = $1 ORDER BY recorded_at, purpose`, [contactId]))).rows;

  it('the builder: a draft with starter fields; roles; publishing makes a version and the public link keeps it until the next publish', async () => {
    await viewer.post('/v1/forms').send({ brandId: kids, name: 'No' }).expect(403);
    await owner.post('/v1/forms').send({ brandId: 'nope', name: '' }).expect(400);
    const made = (await marketer.post('/v1/forms').send({ brandId: kids, name: 'Kids party enquiry' }).expect(201)).body;
    forms.push(made.id);
    // Lotus Kids writes in Hindi first; the India pack adds English. Email consent, confirmed by email (WD-63).
    expect(made).toMatchObject({ status: 'draft', publishedVersion: null, brand: { id: kids, name: 'Lotus Kids' }, draft: { languages: ['hi', 'en'], defaultLanguage: 'hi', consents: ['email'], doubleOptIn: true } });
    expect(made.hostedUrl).toBe(`${ORIGIN}/f/${made.publicKey}`);
    expect(made.embed.iframe).toContain(`/f/${made.publicKey}?embed=1`);
    expect(made.embed.script).toContain(`data-whin-form="${made.publicKey}"`);
    expect(made.consentPreview.en.whatsapp).toContain('Lotus Kids');
    expect(made.consentPreview.en.whatsapp).toContain('WhatsApp');
    expect(made.noticeLink.en.url).toBe(`${ORIGIN}/privacy/${LOTUS_ID}/en`);
    // A draft is not public.
    await publicApi().get(`/v1/public/forms/${made.publicKey}`).expect(404);
    // Viewer reads; Agency (Lotus Home only) and another company do not see it.
    expect((await viewer.get('/v1/forms').expect(200)).body.items.some((form: { id: string }) => form.id === made.id)).toBe(true);
    await agency.get(`/v1/forms/${made.id}`).expect(404);
    expect((await agency.get('/v1/forms').expect(200)).body.items.some((form: { id: string }) => form.id === made.id)).toBe(false);
    await desert.get(`/v1/forms/${made.id}`).expect(404);

    // An http redirect and a missing Arabic-free text are refused at the right moment.
    const definition = structuredClone(made.draft);
    definition.thankYou = { kind: 'redirect', url: 'http://lotuskids.example/thanks' };
    const refused = await marketer.put(`/v1/forms/${made.id}`).send({ definition }).expect(400);
    expect(refused.body.error.fields).toContainEqual({ field: 'definition.thankYou.url', code: 'form_redirect_not_https', message: expect.any(String) });
    definition.thankYou = { kind: 'redirect', url: 'https://lotuskids.example/thanks' };
    definition.title = { hi: 'पार्टी पूछताछ' };
    await marketer.put(`/v1/forms/${made.id}`).send({ definition }).expect(200);
    const missing = await marketer.post(`/v1/forms/${made.id}/publish`).expect(400);
    expect(missing.body.error.fields).toContainEqual({ field: 'definition.title.en', code: 'form_text_missing', message: expect.any(String) });
    definition.title = { hi: 'पार्टी पूछताछ', en: 'Party enquiry' };
    definition.spam.captcha = 'turnstile';
    await marketer.put(`/v1/forms/${made.id}`).send({ definition }).expect(200);
    expect((await marketer.post(`/v1/forms/${made.id}/publish`).expect(400)).body.error.fields[0].code).toBe('form_captcha_not_live');
    definition.spam.captcha = 'none';
    await marketer.put(`/v1/forms/${made.id}`).send({ definition }).expect(200);
    const published = (await marketer.post(`/v1/forms/${made.id}/publish`).expect(200)).body;
    expect(published).toMatchObject({ status: 'live', publishedVersion: 1, draftChanged: false });
    // Editing changes the draft only: the public link keeps version 1.
    definition.title = { hi: 'नई पार्टी पूछताछ', en: 'New party enquiry' };
    expect((await marketer.put(`/v1/forms/${made.id}`).send({ definition }).expect(200)).body.draftChanged).toBe(true);
    expect((await publicApi().get(`/v1/public/forms/${made.publicKey}?lang=en`).expect(200)).body.title).toBe('Party enquiry');
    expect((await marketer.post(`/v1/forms/${made.id}/publish`).expect(200)).body.publishedVersion).toBe(2);
    expect((await publicApi().get(`/v1/public/forms/${made.publicKey}?lang=en`).expect(200)).body.title).toBe('New party enquiry');
    const log = (await owner.get(`/v1/audit?recordType=form&recordId=${made.id}`).expect(200)).body.items as { action: string }[];
    expect(log.map((entry) => entry.action)).toEqual(expect.arrayContaining(['create', 'update', 'publish']));
  });

  it('the public form: fields without hidden ones, one unticked consent box per purpose in the pack\'s words, the notice link, a start token', async () => {
    const form = await publishedForm((definition) => {
      definition.consents = ['email', 'whatsapp'];
      (definition.fields as Record<string, unknown>[]).push({ key: 'campaign_tag', type: 'hidden', label: {}, required: false, value: 'kids-party' });
    });
    await publicApi().get('/v1/public/forms/fm_doesnotexist0000000').expect(404);
    await publicApi().get('/v1/public/forms/not-a-key').expect(404);
    const page = (await publicApi().get(`/v1/public/forms/${form.publicKey}?lang=en`).expect(200)).body;
    expect(page).toMatchObject({ brand: 'Lotus Kids', language: 'en', direction: 'ltr', closed: false, notice: { text: 'Read our privacy notice', url: `${ORIGIN}/privacy/${LOTUS_ID}/en` }, challenge: { kind: 'none', bits: 0 } });
    expect(page.fields.map((field: { key: string }) => field.key)).toEqual(['name', 'email', 'phone', 'message']);
    expect(page.fields.find((field: { key: string }) => field.key === 'phone').defaultCountry).toBe('IN');
    expect(page.consents.map((consent: { purpose: string }) => consent.purpose)).toEqual(['email', 'whatsapp']);
    expect(page.consents[1].text).toBe('Yes, Lotus Kids may use my contact details to send me offers and news by WhatsApp, as described in the privacy notice. I can withdraw this consent at any time, as easily as I gave it.');
    expect(page.token).toMatch(/^[a-z0-9]+\.[A-Za-z0-9_-]{12}\.[A-Za-z0-9_-]{32}$/);
    // Arabic is not one of this form's languages: the form's own first language is shown.
    expect((await publicApi().get(`/v1/public/forms/${form.publicKey}?lang=ar`).expect(200)).body.language).toBe('hi');
    expect((await publicApi().get(`/v1/public/forms/${form.publicKey}?lang=hi`).expect(200)).body.consents[0].text).toContain('Lotus Kids');
  });

  it('an answer without consent: checked fields, a new contact (phone in E.164, source form) and a new lead with UTM tags; no consent recorded', async () => {
    const form = await publishedForm();
    const email = `asha.${unique()}@example.in`;
    const bad = await submit(form.publicKey, { name: '', email: 'nope', phone: '12' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.fields.map((field: { field: string; code: string }) => `${field.field}:${field.code}`)).toEqual(['answers.name:field_required', 'answers.email:invalid_email', 'answers.phone:phone_invalid']);
    const sent = await submit(form.publicKey, { name: 'Asha Kulkarni', email, phone: '098765 1' + String(Math.floor(Math.random() * 9000) + 1000) }, { tracking: { utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'kids-party', page: 'https://lotuskids.example/party', referrer: 'https://www.google.example/' } });
    expect(sent.status).toBe(201);
    // M11-01: a linked answer gets a signed receipt for the brand's site script.
    expect(sent.body).toEqual({ received: true, thankYou: { kind: 'message', message: expect.any(String) }, confirmByEmail: false, receipt: expect.stringMatching(/^fr1\./) });
    const contact = (await contactByEmail(email))!;
    expect(contact).toMatchObject({ display_name: 'Asha Kulkarni', source: 'form', country: 'IN', brand_ids: [kids] });
    expect(contact.phone).toMatch(/^\+9198765/);
    const leads = await leadsOf(contact.id);
    expect(leads).toEqual([expect.objectContaining({ source: 'form', status: 'new', consent_basis: 'service_reply_only', form_id: form.id, campaign_id: null, utm: { utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'kids-party' } })]);
    expect(await ledgerOf(contact.id)).toEqual([]);
    const timeline = (await owner.get(`/v1/contacts/${contact.id}/events`).expect(200)).body.items as { type: string }[];
    expect(timeline.map((event) => event.type)).toEqual(expect.arrayContaining(['form_submitted', 'created']));
  });

  it('double opt-in: ticked boxes wait for the emailed link; confirming records each purpose with the exact words and the form version', async () => {
    const form = await publishedForm((definition) => (definition.consents = ['email', 'whatsapp']));
    const email = `meera.${unique()}@example.in`;
    await submit(form.publicKey, { name: 'Meera', email }, { consents: ['sms'] }).expect(400);
    const sent = (await submit(form.publicKey, { name: 'Meera', email, phone: `+9199${String(Date.now()).slice(-8)}` }, { consents: ['email', 'whatsapp'], tracking: { page: 'https://lotuskids.example/party' } }).expect(201)).body;
    expect(sent.confirmByEmail).toBe(true);
    const contact = (await contactByEmail(email))!;
    expect(await ledgerOf(contact.id)).toEqual([]);
    expect((await leadsOf(contact.id))[0]!.consent_basis).toBe('consent_pending');
    const message = mailer.lastTo(email)!;
    expect(message.subject).toBe('Confirm that Lotus Kids may send you offers');
    // WD-89: only the email address can be confirmed: the link asks for email only.
    expect(message.text).toContain('by email.');
    expect(message.text).not.toContain('WhatsApp');
    const token = /\/f\/confirm\/([A-Za-z0-9_.-]+)/.exec(message.text)![1]!;
    await publicApi().post('/v1/public/form-confirm/AAAA.BBBB.CCCC').set('Origin', ORIGIN).expect(404);
    expect((await publicApi().post(`/v1/public/form-confirm/${token}`).set('Origin', ORIGIN).expect(200)).body).toMatchObject({ confirmed: true, brand: 'Lotus Kids' });
    const ledger = await ledgerOf(contact.id);
    // WhatsApp consent ticked next to a typed phone is kept on the answer, not recorded (WD-89).
    expect(ledger.map((record) => `${record.purpose}:${record.status}:${record.source}`)).toEqual(['email:given:form_double_opt_in']);
    expect(ledger[0]!.proof).toContain(`(${form.id}) version 1 on https://lotuskids.example/party`);
    expect(ledger[0]!.proof).toContain('send me offers and news by email');
    expect(ledger[0]!.proof).toContain('Confirmed by the link emailed to this address.');
    expect(ledger[0]!.notice_version_id).not.toBeNull();
    const answer = (await owner.get(`/v1/forms/${form.id}/submissions`).expect(200)).body.items[0];
    expect(answer).toMatchObject({ consents: ['email', 'whatsapp'], consentsNotRecorded: ['whatsapp'], consentStatus: 'confirmed', linkStatus: 'linked' });
    expect((await leadsOf(contact.id))[0]!.consent_basis).toBe('consent');
    // The link works once.
    await publicApi().post(`/v1/public/form-confirm/${token}`).set('Origin', ORIGIN).expect(404);
  });

  it('a link past its 7 days does not confirm anything', async () => {
    const form = await publishedForm();
    const email = `late.${unique()}@example.in`;
    await submit(form.publicKey, { name: 'Late', email }, { consents: ['email'] }).expect(201);
    const token = /\/f\/confirm\/([A-Za-z0-9_.-]+)/.exec(mailer.lastTo(email)!.text)![1]!;
    const service = app.get(FormsPublicService);
    await expect(service.confirm(token, { ip: null, userAgent: null }, new Date(Date.now() + 8 * 86_400_000))).rejects.toMatchObject({ code: 'form_confirm_invalid' });
    expect(await ledgerOf((await contactByEmail(email))!.id)).toEqual([]);
  });

  it('without double opt-in a ticked box is recorded at once (source form); an unticked box never changes consent', async () => {
    const form = await publishedForm((definition) => {
      definition.doubleOptIn = false;
      definition.consents = ['email', 'whatsapp'];
    });
    const email = `kabir.${unique()}@example.in`;
    await submit(form.publicKey, { name: 'Kabir', email, phone: `+9197${String(Date.now()).slice(-8)}` }, { consents: ['email'] }).expect(201);
    const contact = (await contactByEmail(email))!;
    expect((await ledgerOf(contact.id)).map((record) => `${record.purpose}:${record.status}:${record.source}`)).toEqual(['email:given:form']);
    expect((await leadsOf(contact.id))[0]!.consent_basis).toBe('consent');
    // He withdraws email in the preference centre…; a later answer without ticking leaves it withdrawn.
    await owner.post(`/v1/contacts/${contact.id}/consent`).send({ purpose: 'email', status: 'withdrawn', source: 'manual', proof: 'Asked by phone' }).expect(201);
    await submit(form.publicKey, { name: 'Kabir again', email, message: 'Second question' }).expect(201);
    const current = (await owner.get(`/v1/contacts/${contact.id}/consent`).expect(200)).body.current;
    expect(current.email).toBe('withdrawn');
  });

  it('a known person (WD-89): the answer waits for the emailed link; confirmed, it is matched by the confirmed email only, the brand added (audited)', async () => {
    const form = await publishedForm((definition) => (definition.doubleOptIn = false));
    // Someone already known in Lotus Home (made here, not a sample contact).
    const email = `ira.${unique()}@example.in`;
    const phone = `+9196${String(Date.now()).slice(-8)}`;
    emails.push(email);
    const existing = (await owner.post('/v1/contacts').send({ firstName: 'Ira', lastName: 'Sen', email, phone, brandIds: [home] }).expect(201)).body;
    contacts.push(existing.id);
    const sent = (await submit(form.publicKey, { name: 'Somebody Else', email: email.toUpperCase() }).expect(201)).body;
    expect(sent.confirmByEmail).toBe(true);
    // Nothing of hers changes yet: no brand, no lead, no timeline entry, no reply.
    expect((await contactByEmail(email))!.brand_ids).toEqual([home]);
    expect(await leadsOf(existing.id)).toEqual([]);
    let answers = (await owner.get(`/v1/forms/${form.id}/submissions`).expect(200)).body.items;
    expect(answers[0]).toMatchObject({ linkStatus: 'awaiting_confirmation', contact: null, lead: null });
    const message = mailer.lastTo(email)!;
    expect(message.subject).toBe('Confirm your enquiry to Lotus Kids');
    const token = /\/f\/confirm\/([A-Za-z0-9_.-]+)/.exec(message.text)![1]!;
    await publicApi().post(`/v1/public/form-confirm/${token}`).set('Origin', ORIGIN).expect(200);
    const after = (await contactByEmail(email))!;
    expect(after.id).toBe(existing.id);
    // The name is not changed by a public answer; Lotus Kids is added (audited).
    expect(after.display_name).toBe('Ira Sen');
    expect(after.brand_ids.sort()).toEqual([home, kids].sort());
    const log = (await owner.get(`/v1/audit?recordType=contact&recordId=${existing.id}`).expect(200)).body.items as { action: string; after: Record<string, string> }[];
    expect(log.some((entry) => entry.action === 'update' && entry.after.reason?.startsWith('form:'))).toBe(true);
    const leads = await leadsOf(existing.id);
    expect(leads).toEqual([expect.objectContaining({ source: 'form', status: 'new', form_id: form.id })]);
    answers = (await owner.get(`/v1/forms/${form.id}/submissions`).expect(200)).body.items;
    expect(answers[0]).toMatchObject({ linkStatus: 'linked', contact: { id: existing.id }, lead: { id: leads[0]!.id } });
    await publicApi().post(`/v1/public/form-confirm/${token}`).set('Origin', ORIGIN).expect(404);

    // Her phone with another email: held too; confirmed, it is that email's person (a new contact),
    // not Ira, and her phone is not copied to it.
    const other = `ira.work.${unique()}@example.in`;
    await submit(form.publicKey, { name: 'Ira', email: other, phone: phone.replace('+91', '0') }).expect(201);
    expect(await contactByEmail(other)).toBeUndefined();
    const second = /\/f\/confirm\/([A-Za-z0-9_.-]+)/.exec(mailer.lastTo(other)!.text)![1]!;
    await publicApi().post(`/v1/public/form-confirm/${second}`).set('Origin', ORIGIN).expect(200);
    const work = (await contactByEmail(other))!;
    expect(work).toMatchObject({ phone: null, brand_ids: [kids], source: 'form' });
    expect(await leadsOf(existing.id)).toHaveLength(1);
    expect(await leadsOf(work.id)).toHaveLength(1);
  });

  it("MF-1 repro: a typed phone of another brand's contact reaches nobody; the attacker's own confirmation records email consent on the attacker only", async () => {
    const form = await publishedForm((definition) => (definition.consents = ['email', 'whatsapp']), home);
    // The victim: a Lotus Kids-only contact (made here), invisible to the Agency (Lotus Home only).
    const victimEmail = `victim.${unique()}@example.in`;
    const victimPhone = `+9195${String(Date.now()).slice(-8)}`;
    emails.push(victimEmail);
    const victim = (await owner.post('/v1/contacts').send({ firstName: 'Kavya', lastName: 'Victim', email: victimEmail, phone: victimPhone, brandIds: [kids] }).expect(201)).body;
    contacts.push(victim.id);
    const attacker = `mallory.${unique()}@attacker.example`;
    const sent = (await submit(form.publicKey, { name: 'Mallory Attacker', email: attacker, phone: victimPhone }, { consents: ['email', 'whatsapp'] }).expect(201)).body;
    expect(sent.confirmByEmail).toBe(true);
    const untouched = async () => {
      const row = (await contactByEmail(victimEmail))!;
      expect(row.brand_ids).toEqual([kids]);
      expect(await leadsOf(victim.id)).toEqual([]);
      expect(await ledgerOf(victim.id)).toEqual([]);
      await agency.get(`/v1/contacts/${victim.id}`).expect(404);
    };
    await untouched();
    // No "thanks for your enquiry" (nor anything else) goes to the victim's address.
    expect(mailer.lastTo(victimEmail)).toBeUndefined();
    expect(await contactByEmail(attacker)).toBeUndefined();
    const message = mailer.lastTo(attacker)!;
    expect(message.subject).toBe('Confirm that Lotus Home may send you offers');
    expect(message.text).not.toContain('WhatsApp');
    const token = /\/f\/confirm\/([A-Za-z0-9_.-]+)/.exec(message.text)![1]!;
    await publicApi().post(`/v1/public/form-confirm/${token}`).set('Origin', ORIGIN).expect(200);
    await untouched();
    const mallory = (await contactByEmail(attacker))!;
    expect(mallory).toMatchObject({ phone: null, brand_ids: [home] });
    expect((await ledgerOf(mallory.id)).map((record) => `${record.purpose}:${record.status}:${record.source}`)).toEqual(['email:given:form_double_opt_in']);
    expect((await leadsOf(mallory.id))[0]).toMatchObject({ consent_basis: 'consent' });

    // Email-only variant: the victim's own email typed by someone else, no consent: still nothing changes.
    await submit(form.publicKey, { name: 'Anyone', email: victimEmail }).expect(201);
    await untouched();
    const answers = (await owner.get(`/v1/forms/${form.id}/submissions`).expect(200)).body.items;
    expect(answers[0]).toMatchObject({ linkStatus: 'awaiting_confirmation', contact: null, lead: null, consentStatus: 'none' });
    // The only email the victim gets is the link to confirm (or ignore) the enquiry.
    expect(mailer.lastTo(victimEmail)!.subject).toBe('Confirm your enquiry to Lotus Home');

    // A known phone and no email at all: not linked, nothing to confirm.
    const noEmail = await publishedForm((definition) => {
      definition.doubleOptIn = false;
      (definition.fields as { key: string; required: boolean }[]).find((field) => field.key === 'email')!.required = false;
    }, home);
    expect((await submit(noEmail.publicKey, { name: 'Phone Only', phone: victimPhone }).expect(201)).body.confirmByEmail).toBe(false);
    await untouched();
    expect((await owner.get(`/v1/forms/${noEmail.id}/submissions`).expect(200)).body.items[0]).toMatchObject({ linkStatus: 'not_linked', contact: null, lead: null });
  });

  it('CW-2: two first answers at the same moment with the same new email: both kept, one contact, no error', async () => {
    const form = await publishedForm((definition) => (definition.doubleOptIn = false));
    const email = `race.twin.${unique()}@example.in`;
    const [a, b] = await Promise.all([submit(form.publicKey, { name: 'Race Twin', email, message: 'First' }), submit(form.publicKey, { name: 'Race Twin', email, message: 'Second' })]);
    expect([a.status, b.status]).toEqual([201, 201]);
    const answers = (await owner.get(`/v1/forms/${form.id}/submissions`).expect(200)).body.items as { linkStatus: string }[];
    expect(answers).toHaveLength(2);
    // The first made the contact; the second found a known address and waits for the link (WD-89).
    expect(answers.map((item) => item.linkStatus).sort()).toEqual(['awaiting_confirmation', 'linked']);
    const count = await asAdmin((client) => client.query(`SELECT count(*)::int AS n FROM contacts.contacts WHERE tenant_id = $1 AND email = $2`, [LOTUS_ID, email]));
    expect(count.rows[0].n).toBe(1);
  });

  it('a UTM campaign that matches a WHIN campaign activity links the lead to that campaign', async () => {
    const form = await publishedForm((definition) => (definition.doubleOptIn = false), home);
    const email = `utm.${unique()}@example.in`;
    await submit(form.publicKey, { name: 'Tara', email }, { tracking: { utm_source: 'facebook', utm_campaign: 'Diwali-Offer' } }).expect(201);
    const contact = (await contactByEmail(email))!;
    const diwali = (await asAdmin((client) => client.query<{ id: string }>(`SELECT id FROM campaigns.campaigns WHERE tenant_id = $1 AND name = 'Diwali offer'`, [LOTUS_ID]))).rows[0]!.id;
    expect((await leadsOf(contact.id))[0]!.campaign_id).toBe(diwali);
    const answers = (await owner.get(`/v1/forms/${form.id}/submissions`).expect(200)).body.items;
    expect(answers[0].campaign).toEqual({ id: diwali, name: 'Diwali offer' });
  });

  it('an email of an erased person is held: no contact, no lead, no consent', async () => {
    const form = await publishedForm((definition) => (definition.doubleOptIn = false));
    const email = `erased.${unique()}@example.in`;
    const anchor = (await owner.post('/v1/contacts').send({ firstName: 'Anchor', email: `anchor.${unique()}@example.in`, brandIds: [kids] }).expect(201)).body;
    contacts.push(anchor.id);
    await asAdmin(async (client) => {
      let salt = (await client.query<{ salt: string }>('SELECT salt FROM contacts.privacy_salts WHERE tenant_id = $1', [LOTUS_ID])).rows[0]?.salt;
      if (!salt) {
        salt = randomBytes(32).toString('hex');
        await client.query('INSERT INTO contacts.privacy_salts (tenant_id, salt) VALUES ($1, $2)', [LOTUS_ID, salt]);
        addedSalt = true;
      }
      await client.query('INSERT INTO contacts.tombstones (tenant_id, kind, hash, contact_id) VALUES ($1, $2, $3, $4)', [LOTUS_ID, 'email', createHmac('sha256', salt).update(`email:${email}`).digest('hex'), anchor.id]);
    });
    await submit(form.publicKey, { name: 'Gone', email }, { consents: ['email'] }).expect(201);
    expect(await contactByEmail(email)).toBeUndefined();
    const answers = (await owner.get(`/v1/forms/${form.id}/submissions`).expect(200)).body.items;
    expect(answers[0]).toMatchObject({ status: 'held_erased', contact: null, lead: null });
  });

  it('spam protection: honeypot (quietly dropped), forged or old token, too fast, proof of work, duplicates, per-address limit', async () => {
    const slow = await publishedForm((definition) => (definition.spam = { minSeconds: 30, challenge: 'none', captcha: 'none' }));
    const email = `spam.${unique()}@example.in`;
    // The honeypot: the bot is told all went well; nothing is made.
    const trap = await submit(slow.publicKey, { name: 'Bot', email }, { website: 'https://spam.example' }).expect(201);
    expect(trap.body.received).toBe(true);
    expect(await contactByEmail(email)).toBeUndefined();
    await publicApi().post(`/v1/public/forms/${slow.publicKey}/submit`).set('Origin', ORIGIN).send({ token: 'abc.def.ghi', answers: { name: 'X', email } }).expect(409);
    expect((await submit(slow.publicKey, { name: 'Quick', email }).expect(429)).body.error.code).toBe('form_too_fast');
    const blocked = (await owner.get(`/v1/forms/${slow.id}/submissions`).expect(200)).body.blocked;
    expect(blocked.spam).toBe(3);

    const pow = await publishedForm((definition) => (definition.spam = { minSeconds: 0, challenge: 'proof_of_work', captcha: 'none' }));
    const page = (await publicApi().get(`/v1/public/forms/${pow.publicKey}`).expect(200)).body;
    expect(page.challenge).toEqual({ kind: 'proof_of_work', bits: 14 });
    const powEmail = `pow.${unique()}@example.in`;
    emails.push(powEmail);
    const body = { token: page.token, answers: { name: 'Worker', email: powEmail }, language: 'en' };
    expect((await publicApi().post(`/v1/public/forms/${pow.publicKey}/submit`).set('Origin', ORIGIN).send({ ...body, nonce: '1' }).expect(400)).body.error.code).toBe('form_challenge_failed');
    const nonce = solveProofOfWork(page.token, 14);
    await publicApi().post(`/v1/public/forms/${pow.publicKey}/submit`).set('Origin', ORIGIN).send({ ...body, nonce }).expect(201);
    // The same answers again within 10 minutes: answered as received, counted once.
    await publicApi().post(`/v1/public/forms/${pow.publicKey}/submit`).set('Origin', ORIGIN).send({ ...body, nonce }).expect(201);
    const list = (await owner.get(`/v1/forms/${pow.id}/submissions`).expect(200)).body;
    expect(list.items).toHaveLength(1);
    expect(list.blocked.duplicate).toBe(1);

    // Twenty answers from one address in 10 minutes: the next is refused.
    const keys = (await asAdmin((client) => client.query<{ key: string }>(`SELECT key FROM identity.rate_limits WHERE key LIKE 'v1:form-submit:ip:%'`))).rows;
    await asAdmin((client) => client.query(`UPDATE identity.rate_limits SET count = 20 WHERE key = ANY($1::text[])`, [keys.map((row) => row.key)]));
    expect((await submit(pow.publicKey, { name: 'Flood', email: `flood.${unique()}@example.in` }).expect(429)).body.error.code).toBe('too_many_requests');
  });

  it('a paused form says it is closed and takes no answers; an archived one is gone', async () => {
    const form = await publishedForm();
    await viewer.post(`/v1/forms/${form.id}/status`).send({ status: 'paused' }).expect(403);
    await owner.post(`/v1/forms/${form.id}/status`).send({ status: 'paused' }).expect(200);
    expect((await publicApi().get(`/v1/public/forms/${form.publicKey}`).expect(200)).body.closed).toBe(true);
    expect((await submit(form.publicKey, { name: 'Late', email: `closed.${unique()}@example.in` }).expect(409)).body.error.code).toBe('form_closed');
    await owner.post(`/v1/forms/${form.id}/status`).send({ status: 'archived' }).expect(200);
    await publicApi().get(`/v1/public/forms/${form.publicKey}`).expect(404);
    await owner.put(`/v1/forms/${form.id}`).send({ name: 'Again' }).expect(409);
  });

  it('answers list and CSV: full for the Owner, masked for the Viewer, masked CSV without contacts:export, cells safe from formulas', async () => {
    const form = await publishedForm((definition) => (definition.doubleOptIn = false));
    const email = `csv.${unique()}@example.in`;
    await submit(form.publicKey, { name: 'Zoya Khan', email, message: '=HYPERLINK("https://evil.example","x")' }, { tracking: { utm_source: 'newsletter' } }).expect(201);
    const full = (await owner.get(`/v1/forms/${form.id}/submissions`).expect(200)).body;
    expect(full.masked).toBe(false);
    expect(full.items[0]).toMatchObject({ answers: { name: 'Zoya Khan', email }, utm: { utm_source: 'newsletter' }, contact: { name: 'Zoya Khan' }, lead: { status: 'new' } });
    const masked = (await viewer.get(`/v1/forms/${form.id}/submissions`).expect(200)).body;
    expect(masked.masked).toBe(true);
    expect(masked.items[0].answers.name).toBe('•••');
    expect(masked.items[0].answers.email).toBe(`c***@example.in`);
    expect(masked.items[0].contact).toBeNull();
    const csv = (await owner.get(`/v1/forms/${form.id}/submissions.csv`).expect(200)).text;
    expect(csv).toContain(email);
    expect(csv).toContain(`"'=HYPERLINK(""https://evil.example"",""x"")"`);
    const marketerCsv = (await marketer.get(`/v1/forms/${form.id}/submissions.csv`).expect(200)).text;
    expect(marketerCsv).not.toContain(email);
    expect(marketerCsv).toContain('c***@example.in');
    await agency.get(`/v1/forms/${form.id}/submissions`).expect(404);
    await desert.get(`/v1/forms/${form.id}/submissions.csv`).expect(404);
  });
});
