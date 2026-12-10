// M18-02 (WD-230, WD-231) working prospects one at a time through the API with the practice finder:
// the detail (business read back, the do-not-call check for Indian mobiles), calls and their
// outcomes, "Do not contact" kept, the invitation link to one form (a submission from it makes a
// business_finder lead and converts the prospect), converting by hand with the consent given
// (channel, how, when) through the lead intake, roles, audit and tenant isolation.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DESERT_OWNER, LOTUS_ID, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, ORIGIN, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';

const unique = () => Math.random().toString(36).slice(2, 8);

describe('Prospect outreach and conversion (M18-02)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let desert: request.Agent;
  let kids: string;
  const forms: string[] = [];
  const emails: string[] = [];

  const cleanProspects = () => asAdmin((client) => client.query('DELETE FROM prospects.places; DELETE FROM prospects.searches;'));

  beforeAll(async () => {
    await resetSignInLimits();
    await cleanProspects();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    desert = await signedIn(app, mailer, DESERT_OWNER);
    const brands = (await owner.get('/v1/brands').expect(200)).body.items as { id: string; name: string }[];
    kids = brands.find((brand) => brand.name === 'Lotus Kids')!.id;
  });
  beforeEach(async () => {
    await cleanProspects();
    await asAdmin((client) => client.query(`DELETE FROM identity.rate_limits WHERE key LIKE 'v1:form-%'`));
  });
  afterAll(async () => {
    await cleanProspects();
    await asAdmin(async (client) => {
      const made = (await client.query<{ id: string }>(`SELECT id FROM contacts.contacts WHERE tenant_id = $1 AND email = ANY($2::text[])`, [LOTUS_ID, emails])).rows.map((row) => row.id);
      await client.query('DELETE FROM forms.submissions WHERE form_id = ANY($1::uuid[])', [forms]);
      await client.query('DELETE FROM pipeline.records WHERE form_id = ANY($1::uuid[]) OR contact_id = ANY($2::uuid[])', [forms, made]);
      await client.query('DELETE FROM scoring.history WHERE contact_id = ANY($1::uuid[])', [made]);
      await client.query('DELETE FROM scoring.scores WHERE contact_id = ANY($1::uuid[])', [made]);
      await client.query('DELETE FROM forms.versions WHERE form_id = ANY($1::uuid[])', [forms]);
      await client.query('DELETE FROM forms.forms WHERE id = ANY($1::uuid[])', [forms]);
      await client.query(`UPDATE contacts.contacts SET status = 'archived' WHERE id = ANY($1::uuid[])`, [made]);
    });
    await app.close();
  });

  /** One saved prospect (Lotus Kids) from the practice finder. */
  async function prospect(what = 'bakeries', where = 'Pune'): Promise<{ id: string; phone: string }> {
    const found = await marketer.post('/v1/prospects/search').send({ what, where }).expect(200);
    const place = found.body.results[0] as { placeId: string; phone: string };
    await marketer.post('/v1/prospects').send({ placeIds: [place.placeId], brandId: kids, searchText: `${what} in ${where}` }).expect(201);
    const list = await marketer.get('/v1/prospects').expect(200);
    return { id: list.body.items.find((item: { placeId: string }) => item.placeId === place.placeId).id, phone: place.phone };
  }

  async function publishedForm(): Promise<{ id: string; publicKey: string }> {
    const made = (await owner.post('/v1/forms').send({ brandId: kids, name: `Invite form ${unique()}` }).expect(201)).body;
    forms.push(made.id);
    const definition = structuredClone(made.draft);
    definition.spam.minSeconds = 0;
    await owner.put(`/v1/forms/${made.id}`).send({ definition }).expect(200);
    return (await owner.post(`/v1/forms/${made.id}/publish`).expect(200)).body;
  }

  it('the detail reads the business back and asks for the do-not-call check on an Indian mobile', async () => {
    const { id, phone } = await prospect();
    const detail = await viewer.get(`/v1/prospects/${id}`).expect(200);
    expect(detail.body).toMatchObject({ id, status: 'new', brand: { name: 'Lotus Kids' }, canEdit: false, calls: [], invites: [] });
    expect(detail.body.place.phone).toBe(phone);
    expect(detail.body.phoneCheck).toBe('mobile');
    expect(detail.body.callCheck).toEqual({ registries: [{ id: expect.any(String), name: 'National Customer Preference Register (DND)' }], mobile: expect.any(Boolean) });
    expect(detail.body.consentWording.email).toContain('Lotus Kids');
    await viewer.post(`/v1/prospects/${id}/calls`).send({ outcome: 'busy', registryChecked: true }).expect(403);
    await desert.get(`/v1/prospects/${id}`).expect(404);
    await marketer.get('/v1/prospects/not-a-uuid').expect(404);
  });

  it('calls are logged with their outcome (after the register check) and move the status; "Do not contact" is kept', async () => {
    const { id } = await prospect();
    const unchecked = await marketer.post(`/v1/prospects/${id}/calls`).send({ outcome: 'no_answer' }).expect(400);
    expect(unchecked.body.error.fields[0]).toMatchObject({ field: 'registryChecked', code: 'prospect_registry_check_required' });
    await marketer.post(`/v1/prospects/${id}/calls`).send({ outcome: 'ringing' }).expect(400);

    expect((await marketer.post(`/v1/prospects/${id}/calls`).send({ outcome: 'no_answer', registryChecked: true }).expect(201)).body.status).toBe('contacted');
    expect((await marketer.post(`/v1/prospects/${id}/calls`).send({ outcome: 'interested', note: 'Call back Monday about the party menu', registryChecked: true }).expect(201)).body.status).toBe('interested');
    const detail = await marketer.get(`/v1/prospects/${id}`).expect(200);
    expect(detail.body.calls.map((call: { outcome: string }) => call.outcome)).toEqual(['interested', 'no_answer']);
    expect(detail.body.phoneCheck).toBe('confirmed');
    expect(detail.body.calls[0]).toMatchObject({ note: 'Call back Monday about the party menu', registryChecked: true });

    // Notes and status by hand; converted cannot be set by hand.
    await marketer.patch(`/v1/prospects/${id}`).send({ status: 'converted' }).expect(400);
    await marketer.patch(`/v1/prospects/${id}`).send({ notes: 'Owner is Mr Joshi' }).expect(200);
    // The person asks not to be contacted: logged without the register check, and kept.
    expect((await marketer.post(`/v1/prospects/${id}/calls`).send({ outcome: 'do_not_contact' }).expect(201)).body.status).toBe('do_not_contact');
    expect((await marketer.patch(`/v1/prospects/${id}`).send({ status: 'new' }).expect(409)).body.error.code).toBe('prospect_do_not_contact');
    await marketer.post(`/v1/prospects/${id}/calls`).send({ outcome: 'busy', registryChecked: true }).expect(409);
    await marketer.post(`/v1/prospects/${id}/convert`).send({ firstName: 'Ravi', email: 'ravi@example.test' }).expect(409);
    // Review R2: it cannot be removed (it would come back as New when saved again).
    expect((await marketer.delete(`/v1/prospects/${id}`).expect(409)).body.error.code).toBe('prospect_do_not_contact');
    const audit = await asAdmin((client) => client.query<{ action: string }>(`SELECT action FROM audit.entries WHERE record_type = 'prospect' AND record_id = $1`, [id]));
    expect(audit.rows.length).toBeGreaterThanOrEqual(5);
  });

  it('converts a prospect by hand: the lead intake makes a business_finder lead with the consent given', async () => {
    const { id } = await prospect('caterers', 'Nagpur');
    const email = `prospect-${unique()}@example.test`;
    emails.push(email);
    const bad = await marketer.post(`/v1/prospects/${id}/convert`).send({ firstName: '', consents: ['email'] }).expect(400);
    expect(bad.body.error.fields.map((field: { field: string }) => field.field).sort()).toEqual(['consentAt', 'consentHow', 'firstName']);
    const noWay = await marketer.post(`/v1/prospects/${id}/convert`).send({ firstName: 'Sunita' }).expect(400);
    expect(noWay.body.error.fields[0]).toMatchObject({ field: 'email', code: 'prospect_contact_required' });

    const at = new Date(Date.now() - 3_600_000).toISOString();
    const done = await marketer.post(`/v1/prospects/${id}/convert`).send({ firstName: 'Sunita', lastName: 'Rao', email, phone: '98765 43210', consents: ['email', 'whatsapp'], consentHow: 'phone_call', consentAt: at }).expect(201);
    const lead = (await asAdmin((client) => client.query<{ source: string; brand_id: string; consent_basis: string; auto_reply_due_at: Date | null }>('SELECT source, brand_id, consent_basis, auto_reply_due_at FROM pipeline.records WHERE id = $1', [done.body.leadId]))).rows[0]!;
    // Review R5: no automatic reply for a conversion staff recorded.
    expect(lead).toMatchObject({ source: 'business_finder', brand_id: kids, auto_reply_due_at: null });
    const ledger = (await asAdmin((client) => client.query<{ purpose: string; status: string; source: string; proof: string }>(`SELECT purpose, status, source, proof FROM contacts.consent_records WHERE contact_id = $1 ORDER BY purpose`, [done.body.contactId]))).rows;
    expect(ledger.map((row) => [row.purpose, row.status, row.source])).toEqual([
      ['email', 'given', 'manual'],
      ['whatsapp', 'given', 'manual'],
    ]);
    expect(ledger[0]!.proof).toContain('phone call');
    expect(ledger[0]!.proof).toContain(at);
    // The words the person agreed to are kept with the proof.
    expect(ledger[0]!.proof).toContain('Lotus Kids');
    const detail = await marketer.get(`/v1/prospects/${id}`).expect(200);
    expect(detail.body).toMatchObject({ status: 'converted', leadId: done.body.leadId });
    expect((await marketer.post(`/v1/prospects/${id}/convert`).send({ firstName: 'Sunita', email }).expect(409)).body.error.code).toBe('prospect_converted');
    await marketer.delete(`/v1/prospects/${id}`).expect(409);
  });

  it('an invitation link to a form converts the prospect when the person fills it in', async () => {
    const { id } = await prospect('florists', 'Pune');
    const form = await publishedForm();
    await viewer.post(`/v1/prospects/${id}/invite`).send({ formId: form.id }).expect(403);
    await marketer.post(`/v1/prospects/${id}/invite`).send({ formId: '00000000-0000-4000-8000-000000000000' }).expect(400);
    const made = await marketer.post(`/v1/prospects/${id}/invite`).send({ formId: form.id });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const url = new URL(made.body.url);
    expect(url.pathname).toBe(`/f/${form.publicKey}`);
    const via = url.searchParams.get('via')!;
    expect(via).toMatch(/^pr_[A-Za-z0-9_-]{32}$/);
    // Only the secret's hash is kept.
    const stored = await asAdmin((client) => client.query<{ token_hash: string }>('SELECT token_hash FROM prospects.invites WHERE prospect_id = $1', [id]));
    expect(stored.rows[0]!.token_hash).not.toContain(via.slice(3));

    const email = `invited-${unique()}@example.test`;
    emails.push(email);
    const publicApi = () => request(app.getHttpServer());
    const page = (await publicApi().get(`/v1/public/forms/${form.publicKey}`).expect(200)).body;
    await publicApi().post(`/v1/public/forms/${form.publicKey}/submit`).set('Origin', ORIGIN).send({ token: page.token, language: 'en', answers: { name: 'Kavita Shah', email }, tracking: { via } }).expect(201);

    const detail = await marketer.get(`/v1/prospects/${id}`).expect(200);
    expect(detail.body.status).toBe('converted');
    expect(detail.body.invites[0]).toMatchObject({ form: { id: form.id }, usedAt: expect.any(String), leadId: detail.body.leadId });
    const lead = (await asAdmin((client) => client.query<{ source: string }>('SELECT source FROM pipeline.records WHERE id = $1', [detail.body.leadId]))).rows[0]!;
    expect(lead.source).toBe('business_finder');

    // Review R7: the link converts once; a second answer through it is an ordinary form answer.
    const second = `second-${unique()}@example.test`;
    emails.push(second);
    const page2 = (await publicApi().get(`/v1/public/forms/${form.publicKey}`).expect(200)).body;
    await publicApi().post(`/v1/public/forms/${form.publicKey}/submit`).set('Origin', ORIGIN).send({ token: page2.token, language: 'en', answers: { name: 'Second', email: second }, tracking: { via } }).expect(201);
    const reused = (await asAdmin((client) => client.query<{ source: string }>(`SELECT r.source FROM pipeline.records r JOIN contacts.contacts c ON c.id = r.contact_id WHERE c.email = $1`, [second]))).rows[0]!;
    expect(reused.source).toBe('form');

    // A made-up invitation is an ordinary form answer.
    const other = `plain-${unique()}@example.test`;
    emails.push(other);
    const again = (await publicApi().get(`/v1/public/forms/${form.publicKey}`).expect(200)).body;
    await publicApi().post(`/v1/public/forms/${form.publicKey}/submit`).set('Origin', ORIGIN).send({ token: again.token, language: 'en', answers: { name: 'Plain', email: other }, tracking: { via: `pr_${'A'.repeat(32)}` } }).expect(201);
    const plain = (await asAdmin((client) => client.query<{ source: string }>(`SELECT r.source FROM pipeline.records r JOIN contacts.contacts c ON c.id = r.contact_id WHERE c.email = $1`, [other]))).rows[0]!;
    expect(plain.source).toBe('form');
  });
});
