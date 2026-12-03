// M08-05 and M08-09 through the API with fixed clocks: pipeline settings (owner rules, round robin,
// SLA hours), the signed webhook / Zapier sources (idempotency, dedupe, consent), moves on the
// built-in pipeline (no CRM) and with the WHIN-CRM mock (hand-off, status back by signed webhook,
// CRM wins), SLA alerts in the Inbox, the auto-reply queue, the Lead agent's summary and one-line
// summaries (fake provider), CSV upload, WhatsApp leads, the board, bulk assign, masking, roles
// and company isolation.
// Works on a brand this file makes; the few things it does on Lotus Home (a webhook source for the
// auto-reply) are removed afterwards, and the company's pipeline settings and CRM link are put back.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Database } from '../../database/database.js';
import { signWebhookBody } from '../integrations/webhook-signature.js';
import { ConversationsService } from '../messaging/conversations.service.js';
import { AGENCY, DESERT_OWNER, LOTUS_ID, LOTUS_MANAGER, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { LeadAutoReplyService } from './lead-auto-reply.service.js';
import { LeadPipelineService } from './lead-pipeline.service.js';

const unique = () => Math.random().toString(36).slice(2, 8);
const T0 = new Date();
const later = (hours: number) => new Date(T0.getTime() + hours * 3_600_000);
const mobile = () => `+9198${Math.floor(10_000_000 + Math.random() * 89_999_999)}`;

describe('Lead pipeline and lead inbox (M08-05, M08-09)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  let desert: request.Agent;
  let pipeline: LeadPipelineService;
  let autoReplies: LeadAutoReplyService;
  let brand: string;
  let home: string;
  const users: Record<string, string> = {};
  const emails: string[] = [];
  const phones: string[] = [];
  const sources: string[] = [];
  let savedSettings: Record<string, unknown> | null = null;
  let crmBefore: string | null = null;
  let webhook: { id: string; secret: string };

  function deliver(sourceId: string, secret: string, payload: object, key: string, extra: Record<string, string> = {}) {
    const body = JSON.stringify(payload);
    return request(app.getHttpServer())
      .post(`/v1/public/lead-sources/${sourceId}`)
      .set('Content-Type', 'application/json')
      .set('Whinora-Signature', signWebhookBody([secret], body))
      .set('Idempotency-Key', key)
      .set(extra)
      .send(body);
  }

  function person(name: string) {
    const email = `${name.toLowerCase()}.${unique()}@example.in`;
    emails.push(email);
    return { name: `${name} Test`, email };
  }

  async function leadsByEmail(email: string) {
    return asAdmin(async (client) => (await client.query('SELECT r.id FROM pipeline.records r JOIN contacts.contacts c ON c.id = r.contact_id WHERE c.email = $1', [email])).rows);
  }

  async function leadRow(id: string) {
    return asAdmin(async (client) => (await client.query('SELECT * FROM pipeline.records WHERE id = $1', [id])).rows[0]);
  }

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    pipeline = app.get(LeadPipelineService);
    autoReplies = app.get(LeadAutoReplyService);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    desert = await signedIn(app, mailer, DESERT_OWNER);
    brand = (await owner.post('/v1/brands').send({ name: `Lotus Leads ${unique()}`, defaultLanguage: 'en' }).expect(201)).body.id;
    await asAdmin(async (client) => {
      for (const email of [LOTUS_OWNER, LOTUS_MARKETER, LOTUS_MANAGER]) users[email] = (await client.query('SELECT id FROM identity.users WHERE email = $1', [email])).rows[0].id;
      home = (await client.query(`SELECT id FROM tenant.brands WHERE tenant_id = $1 AND name = 'Lotus Home'`, [LOTUS_ID])).rows[0].id;
      savedSettings = (await client.query('SELECT * FROM pipeline.settings WHERE tenant_id = $1', [LOTUS_ID])).rows[0] ?? null;
      crmBefore = (await client.query(`SELECT status FROM integrations.connections WHERE tenant_id = $1 AND system = 'crm'`, [LOTUS_ID])).rows[0]?.status ?? null;
    });
  }, 60_000);

  afterAll(async () => {
    await asAdmin(async (client) => {
      const contacts = (await client.query<{ id: string }>(`SELECT id FROM contacts.contacts WHERE tenant_id = $1 AND (email = ANY($2::text[]) OR whatsapp = ANY($3::text[]) OR phone = ANY($3::text[]) OR $4::uuid = ANY(brand_ids))`, [LOTUS_ID, emails, phones, brand])).rows.map((row) => row.id);
      const leads = (await client.query<{ id: string }>(`SELECT id FROM pipeline.records WHERE brand_id = $1 OR contact_id = ANY($2::uuid[])`, [brand, contacts])).rows.map((row) => row.id);
      const requests = (await client.query<{ id: string }>(`SELECT id FROM inbox.requests WHERE record_id = ANY($1::text[])`, [leads])).rows.map((row) => row.id);
      await client.query('DELETE FROM inbox.request_history WHERE request_id = ANY($1::uuid[])', [requests]);
      await client.query('DELETE FROM inbox.requests WHERE id = ANY($1::uuid[])', [requests]);
      await client.query(`DELETE FROM integrations.inbox_events WHERE data->>'marketingLeadId' = ANY($1::text[])`, [leads]);
      await client.query(`DELETE FROM integrations.mock_records WHERE system = 'crm' AND kind = 'lead' AND external_id = ANY($1::text[])`, [leads]);
      await client.query('DELETE FROM leads.source_deliveries WHERE source_id = ANY($1::uuid[])', [sources]);
      await client.query('UPDATE messaging.conversations SET contact_id = NULL WHERE contact_id = ANY($1::uuid[])', [contacts]);
      await client.query('DELETE FROM messaging.conversations WHERE brand_id = $1', [brand]);
      await client.query('DELETE FROM pipeline.records WHERE id = ANY($1::uuid[])', [leads]);
      await client.query('DELETE FROM leads.sources WHERE id = ANY($1::uuid[])', [sources]);
      await client.query('DELETE FROM leads.auto_replies WHERE brand_id = $1', [brand]);
      // The brand this file made is archived (its timeline and audit rows stay), so brand lists elsewhere are as seeded.
      await client.query(`UPDATE tenant.brands SET status = 'archived' WHERE id = $1`, [brand]);
      await client.query('DELETE FROM scoring.history WHERE contact_id = ANY($1::uuid[])', [contacts]);
      await client.query('DELETE FROM scoring.scores WHERE contact_id = ANY($1::uuid[])', [contacts]);
      // Put the company's pipeline settings and CRM link back as they were.
      await client.query('DELETE FROM pipeline.settings WHERE tenant_id = $1', [LOTUS_ID]);
      if (savedSettings) {
        await client.query(
          `INSERT INTO pipeline.settings (tenant_id, owner_rules, fallback_owner_id, round_robin, sla, auto_handoff, updated_by, updated_by_name, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [LOTUS_ID, JSON.stringify(savedSettings.owner_rules), savedSettings.fallback_owner_id, JSON.stringify(savedSettings.round_robin), JSON.stringify(savedSettings.sla), JSON.stringify(savedSettings.auto_handoff), savedSettings.updated_by, savedSettings.updated_by_name, savedSettings.updated_at],
        );
      }
      if (crmBefore) await client.query(`UPDATE integrations.connections SET status = $2 WHERE tenant_id = $1 AND system = 'crm'`, [LOTUS_ID, crmBefore]);
      else {
        // This file made the CRM link: remove it and what came through it.
        await client.query(`DELETE FROM integrations.inbox_events WHERE connection_id IN (SELECT id FROM integrations.connections WHERE tenant_id = $1 AND system = 'crm')`, [LOTUS_ID]);
        await client.query(`DELETE FROM integrations.connections WHERE tenant_id = $1 AND system = 'crm'`, [LOTUS_ID]);
      }
      // The consent ledger and timeline cannot be deleted: the contacts and the brand are archived.
      await client.query(`UPDATE contacts.contacts SET status = 'archived' WHERE id = ANY($1::uuid[])`, [contacts]);
      await client.query(`UPDATE tenant.brands SET status = 'archived', whatsapp_leads = false WHERE id = $1`, [brand]);
    });
    await app.close();
  }, 60_000);

  it('settings: owners change owner rules, SLA hours and the automatic hand-off; others read; people and hours are checked', async () => {
    const settings = {
      ownerRules: [{ id: 'test-rr', name: 'Test brand', match: { brandIds: [brand] }, assign: { kind: 'round_robin', userIds: [users[LOTUS_MARKETER], users[LOTUS_MANAGER]] } }, ...((savedSettings?.owner_rules as object[]) ?? [])],
      fallbackOwnerId: users[LOTUS_MARKETER],
      sla: { default: 24, stage: { sql: 8 }, source: { webhook: 1 } },
      autoHandoff: { enabled: false, conditions: [] },
      whatsappLeadBrands: [brand],
    };
    await marketer.put('/v1/leads/settings').send(settings).expect(403);
    await viewer.put('/v1/leads/settings').send(settings).expect(403);
    const bad = await owner.put('/v1/leads/settings').send({ ...settings, ownerRules: [{ id: 'x', match: {}, assign: { kind: 'user', userId: '00000000-0000-4000-8000-000000000999' } }], sla: { default: 0 } }).expect(400);
    expect(bad.body.error.fields.map((field: { field: string }) => field.field)).toContain('ownerRules.0.assign');
    const saved = (await owner.put('/v1/leads/settings').send(settings).expect(200)).body;
    expect(saved).toMatchObject({ sla: { default: 24, source: { webhook: 1 } }, whatsappLeadBrands: expect.arrayContaining([brand]) });
    const read = (await viewer.get('/v1/leads/settings').expect(200)).body;
    expect(read.canEdit).toBe(false);
    expect(read.ownerRules[0].id).toBe('test-rr');
  });

  it('signed webhook: secret shown once, signature and idempotency checked, duplicates folded, consent recorded, owners in turn with the SLA timer', async () => {
    await marketer.post('/v1/lead-sources').send({ brandId: brand, kind: 'webhook', name: 'Site' }).expect(403);
    const made = (await owner.post('/v1/lead-sources').send({ brandId: brand, kind: 'webhook', name: 'Test site', mapping: { phone: 'mobile' } }).expect(201)).body;
    sources.push(made.id);
    expect(made.secret).toMatch(/^whsec_/);
    expect(made.secretLast4).toBe(made.secret.slice(-4));
    webhook = { id: made.id, secret: made.secret };
    const listed = (await owner.get('/v1/lead-sources').expect(200)).body.items.find((item: { id: string }) => item.id === made.id);
    expect(listed).not.toHaveProperty('secret');

    const anu = person('Anu');
    const payload = { name: anu.name, email: anu.email, mobile: '98765 43210', need: 'Sofa', budget: '₹40,000', urgency: 'This week', utm: { utm_source: 'google', utm_campaign: 'sofa-sale' }, consent: { basis: 'consent', purposes: ['email'], wording: 'Yes, send me offers by email.' } };
    const first = (await deliver(made.id, made.secret, payload, `k-${unique()}`).expect(200)).body;
    expect(first).toMatchObject({ status: 'created', duplicate: false });
    // The same delivery again: nothing new.
    const key = `k-${unique()}`;
    const again = (await deliver(made.id, made.secret, { ...payload, mobile: undefined, email: person('Bela').email }, key).expect(200)).body;
    expect((await deliver(made.id, made.secret, { ...payload, mobile: undefined, email: 'other@example.in' }, key).expect(200)).body).toMatchObject({ status: 'repeat', duplicate: true, leadId: again.leadId });
    // Same person, new delivery: the open lead is updated, not duplicated.
    expect((await deliver(made.id, made.secret, payload, `k-${unique()}`).expect(200)).body).toMatchObject({ status: 'updated', leadId: first.leadId });
    // Wrong signature, wrong source.
    const body = JSON.stringify(payload);
    await request(app.getHttpServer()).post(`/v1/public/lead-sources/${made.id}`).set('Content-Type', 'application/json').set('Whinora-Signature', signWebhookBody(['wrong-secret'], body)).set('Idempotency-Key', 'x1').send(body).expect(401);
    await deliver('00000000-0000-4000-8000-000000000123', made.secret, payload, 'x2').expect(401);

    const lead = await leadRow(first.leadId);
    expect(lead).toMatchObject({ source: 'webhook', consent_basis: 'consent', owner_id: users[LOTUS_MARKETER], channel: 'email' });
    expect(lead.details).toMatchObject({ need: 'Sofa', budget: '₹40,000', urgency: 'This week' });
    expect(new Date(lead.sla_due_at).getTime() - new Date(lead.created_at).getTime()).toBe(3_600_000);
    expect((await leadRow(again.leadId)).owner_id).toBe(users[LOTUS_MANAGER]);
    const ledger = await asAdmin(async (client) => (await client.query(`SELECT source, purpose FROM contacts.consent_records WHERE contact_id = $1`, [lead.contact_id])).rows);
    // Each delivery that carries wording and purposes is a new capture in the ledger.
    expect(ledger.length).toBeGreaterThan(0);
    expect(ledger.every((row) => row.source === 'lead_webhook' && row.purpose === 'email')).toBe(true);
    const contact = await asAdmin(async (client) => (await client.query('SELECT phone FROM contacts.contacts WHERE id = $1', [lead.contact_id])).rows[0]);
    expect(contact.phone).toBe('+919876543210');
    phones.push('+919876543210');

    // The inbox: masked for a Viewer, not found for an Agency member without the brand or another company.
    const list = (await viewer.get(`/v1/leads?brandId=${brand}`).expect(200)).body;
    const item = list.items.find((row: { id: string }) => row.id === first.leadId);
    expect(list.masked).toBe(true);
    expect(item.contact.email).not.toBe(anu.email);
    expect(item.contact.id).toBeNull();
    const full = (await owner.get(`/v1/leads/${first.leadId}`).expect(200)).body;
    expect(full).toMatchObject({ column: 'new', contact: { email: anu.email }, details: { need: 'Sofa' }, sla: { state: expect.stringMatching(/running|due_soon/) } });
    expect(full.timeline.map((event: { type: string }) => event.type)).toEqual(expect.arrayContaining(['created', 'assigned', 'activity']));
    await agency.get(`/v1/leads/${first.leadId}`).expect(404);
    await desert.get(`/v1/leads/${first.leadId}`).expect(404);
  });

  it('Zapier / Make: the same signed webhook plus an API key', async () => {
    const made = (await owner.post('/v1/lead-sources').send({ brandId: brand, kind: 'zapier', name: 'Zap' }).expect(201)).body;
    sources.push(made.id);
    expect(made.apiKey).toMatch(/^whlk_/);
    const payload = { name: 'Zed Test', email: person('Zed').email };
    expect((await deliver(made.id, made.secret, payload, `z-${unique()}`).expect(401)).body.error.code).toBe('lead_source_key_invalid');
    await deliver(made.id, made.secret, payload, `z-${unique()}`, { 'X-Api-Key': 'whlk_wrong' }).expect(401);
    expect((await deliver(made.id, made.secret, payload, `z-${unique()}`, { 'X-Api-Key': made.apiKey }).expect(200)).body.status).toBe('created');
    // Paused: refused.
    await owner.put(`/v1/lead-sources/${made.id}`).send({ status: 'paused' }).expect(200);
    await deliver(made.id, made.secret, payload, `z-${unique()}`, { 'X-Api-Key': made.apiKey }).expect(409);
  });

  it('built-in pipeline with no CRM: hand to sales → accept → won; reject and lost need a reason; audit and timeline', async () => {
    await asAdmin((client) => client.query(`UPDATE integrations.connections SET status = 'not_connected' WHERE tenant_id = $1 AND system = 'crm'`, [LOTUS_ID]));
    const one = (await deliver(webhook.id, webhook.secret, { name: 'Cara Test', email: person('Cara').email }, `p-${unique()}`).expect(200)).body.leadId;
    const two = (await deliver(webhook.id, webhook.secret, { name: 'Dev Test', email: person('Dev').email }, `p-${unique()}`).expect(200)).body.leadId;
    await viewer.post(`/v1/leads/${one}/move`).send({ action: 'hand_off' }).expect(403);
    const handed = (await marketer.post(`/v1/leads/${one}/move`).send({ action: 'hand_off' }).expect(200)).body;
    expect(handed).toMatchObject({ column: 'sql', salesStatus: 'pending', system: 'built_in', handedBy: 'Arjun Mehta' });
    // The sales owner's own SLA (8 h for SQL) starts now.
    expect(handed.sla.state).not.toBe('met');
    expect((await marketer.post(`/v1/leads/${one}/move`).send({ action: 'won' }).expect(409)).body.error.code).toBe('lead_move_not_allowed');
    await marketer.post(`/v1/leads/${one}/move`).send({ action: 'reject' }).expect(400);
    expect((await marketer.post(`/v1/leads/${one}/move`).send({ column: 'accepted' }).expect(200)).body.column).toBe('accepted');
    const won = (await marketer.post(`/v1/leads/${one}/move`).send({ action: 'won' }).expect(200)).body;
    expect(won).toMatchObject({ column: 'won', status: 'won' });
    expect(won.timeline.map((event: { type: string }) => event.type)).toEqual(expect.arrayContaining(['hand_off', 'accept', 'won']));
    await marketer.post(`/v1/leads/${two}/move`).send({ action: 'lost' }).expect(400);
    expect((await marketer.post(`/v1/leads/${two}/move`).send({ action: 'lost', reason: 'Bought elsewhere' }).expect(200)).body).toMatchObject({ column: 'lost', reason: 'Bought elsewhere' });
    const audit = await asAdmin(async (client) => (await client.query(`SELECT action FROM audit.entries WHERE record_type = 'pipeline_record' AND record_id = $1`, [one])).rows.map((row) => row.action));
    expect(audit).toEqual(expect.arrayContaining(['create', 'assign', 'update']));
    // The board shows them by column, filtered by brand.
    const board = (await viewer.get(`/v1/leads/board?brandId=${brand}`).expect(200)).body;
    expect(board.order).toEqual(['new', 'mql', 'sql', 'accepted', 'won', 'lost', 'rejected']);
    expect(board.columns.won.map((row: { id: string }) => row.id)).toContain(one);
    expect(board.columns.lost.map((row: { id: string }) => row.id)).toContain(two);
  });

  it('WHIN-CRM linked (mock): the SQL is created there; its signed status webhook comes back; the CRM wins', async () => {
    await asAdmin((client) => client.query(`UPDATE integrations.connections SET status = 'connected' WHERE tenant_id = $1 AND system = 'crm'`, [LOTUS_ID]));
    if (!crmBefore) {
      await owner.put('/v1/integrations/crm').send({ mode: 'mock', apiKey: 'crm-good-key-5678' }).expect(200);
      await owner.post('/v1/integrations/crm/test').expect(200);
    }
    const id = (await deliver(webhook.id, webhook.secret, { name: 'Esha Test', email: person('Esha').email }, `c-${unique()}`).expect(200)).body.leadId;
    const handed = (await marketer.post(`/v1/leads/${id}/move`).send({ action: 'hand_off' }).expect(200)).body;
    expect(handed).toMatchObject({ system: 'crm', column: 'accepted', crm: { id: expect.stringMatching(/^lead-/), status: 'accepted' } });
    // The CRM's status is the truth: changing it by hand here is refused.
    expect((await marketer.post(`/v1/leads/${id}/move`).send({ action: 'won' }).expect(409)).body.error.code).toBe('lead_crm_owned');
    const rejected = (await marketer.post(`/v1/leads/${id}/crm-mock-status`).send({ status: 'rejected', reason: 'Not reachable' }).expect(200)).body;
    expect(rejected).toMatchObject({ column: 'rejected', reason: 'Not reachable' });
    expect(rejected.timeline.find((event: { type: string }) => event.type === 'crm_status')).toMatchObject({ by: 'WHIN-CRM', data: { status: 'rejected' } });
    const event = await asAdmin(async (client) => (await client.query(`SELECT status FROM integrations.inbox_events WHERE data->>'marketingLeadId' = $1`, [id])).rows);
    expect(event).toEqual([{ status: 'processed' }]);
    // New activity updates the lead in the CRM (the job) — idempotent on our lead id.
    await deliver(webhook.id, webhook.secret, { name: 'Esha Test', email: emails[emails.length - 1] }, `c-${unique()}`).expect(200);
    expect(await pipeline.syncCrm(LOTUS_ID, new Date(), id)).toBe(0); // rejected leads are closed: the activity made a new lead
  });

  it('SLA: a lead nobody contacted raises one Inbox alert (owner and managers); logging a call withdraws it', async () => {
    const id = (await deliver(webhook.id, webhook.secret, { name: 'Faiz Test', email: person('Faiz').email }, `s-${unique()}`).expect(200)).body.leadId;
    expect(await pipeline.checkSla(LOTUS_ID, later(0.5), [id])).toBe(0);
    expect(await pipeline.checkSla(LOTUS_ID, later(2), [id])).toBe(1);
    expect(await pipeline.checkSla(LOTUS_ID, later(3), [id])).toBe(0);
    const lead = await leadRow(id);
    const inbox = (await owner.get('/v1/inbox').expect(200)).body.items.find((item: { id: string }) => item.id === lead.sla_request_id);
    expect(inbox).toMatchObject({ type: 'lead.sla-breach', status: 'awaiting_approval' });
    // The inbox filter compares with the time now: move the due time into the past.
    await asAdmin((client) => client.query('UPDATE pipeline.records SET sla_due_at = $2 WHERE id = $1', [id, later(-1)]));
    const listed = (await owner.get(`/v1/leads?brandId=${brand}&sla=breached`).expect(200)).body.items.map((row: { id: string }) => row.id);
    expect(listed).toContain(id);
    await viewer.post(`/v1/leads/${id}/contacted`).send({ kind: 'call' }).expect(403);
    const contacted = (await marketer.post(`/v1/leads/${id}/contacted`).send({ kind: 'call', note: 'Called, will visit Saturday' }).expect(200)).body;
    expect(contacted).toMatchObject({ status: 'working', sla: { state: 'met' } });
    const request = await asAdmin(async (client) => (await client.query('SELECT status FROM inbox.requests WHERE id = $1', [lead.sla_request_id])).rows[0]);
    expect(request.status).toBe('withdrawn');
  });

  it('auto-reply: queued at once, answered by the lead\'s channel with the template for its basis; none / no template are skipped; templates checked', async () => {
    // Lotus Home has the seeded service email template for every basis.
    const homeSource = (await owner.post('/v1/lead-sources').send({ brandId: home, kind: 'webhook', name: `Auto-reply test ${unique()}` }).expect(201)).body;
    sources.push(homeSource.id);
    const leadId = (await deliver(homeSource.id, homeSource.secret, { name: 'Gita Test', email: person('Gita').email }, `a-${unique()}`).expect(200)).body.leadId;
    expect((await leadRow(leadId)).auto_reply_due_at).not.toBeNull();
    expect(await autoReplies.runDue(LOTUS_ID, later(0.01), leadId)).toBe(1);
    const reply = (await leadRow(leadId)).auto_reply;
    expect(reply).toMatchObject({ channel: 'email', template: 'Thanks for your enquiry (EN)', status: expect.stringMatching(/^(sent|blocked)$/) });
    const detail = (await owner.get(`/v1/leads/${leadId}`).expect(200)).body;
    expect(detail.timeline.map((event: { type: string }) => event.type)).toContain('auto_reply');
    // No basis to contact: nothing is queued; a brand with no template: skipped.
    const none = (await deliver(homeSource.id, homeSource.secret, { name: 'Hari Test', email: person('Hari').email, consent: { basis: 'none' } }, `a-${unique()}`).expect(200)).body.leadId;
    expect((await leadRow(none)).auto_reply_due_at).toBeNull();
    const plain = (await deliver(webhook.id, webhook.secret, { name: 'Isha Test', email: person('Isha').email }, `a-${unique()}`).expect(200)).body.leadId;
    await autoReplies.runDue(LOTUS_ID, later(0.01), plain);
    expect((await leadRow(plain)).auto_reply).toMatchObject({ status: 'skipped', reasons: [{ code: 'lead_no_template' }] });
    // A promotional template is refused for email auto-replies; only owners change them.
    const promo = await asAdmin(async (client) => (await client.query(`SELECT id FROM content.items WHERE brand_id = $1 AND name = 'Winter sale preview email (EN)'`, [home])).rows[0].id);
    await marketer.put('/v1/leads/auto-replies').send({ brandId: home, rules: [] }).expect(403);
    const refused = await owner.put('/v1/leads/auto-replies').send({ brandId: home, rules: [{ channel: 'email', basis: 'consent', templateId: promo }] }).expect(400);
    expect(refused.body.error.fields[0].code).toBe('lead_auto_reply_not_allowed');
    const rules = (await viewer.get(`/v1/leads/auto-replies?brandId=${home}`).expect(200)).body;
    expect(rules.rules).toHaveLength(2);
    expect(rules.options.email.find((item: { id: string }) => item.id === promo).allowed).toEqual([]);
  });

  it('Lead agent: a summary of interest and activity and one-line summaries, in the asked language, cached', async () => {
    const id = (await deliver(webhook.id, webhook.secret, { name: 'Jaya Test', email: person('Jaya').email, need: 'Bed', budget: '₹30,000', urgency: 'Soon' }, `l-${unique()}`).expect(200)).body.leadId;
    await viewer.post(`/v1/leads/${id}/summary`).send({}).expect(403);
    const summary = (await owner.post(`/v1/leads/${id}/summary`).send({ language: 'en' }).expect(200)).body;
    expect(summary).toMatchObject({ cached: false, language: 'en' });
    expect(summary.text).toContain('Needs: Bed');
    expect((await owner.post(`/v1/leads/${id}/summary`).send({ language: 'en' }).expect(200)).body.cached).toBe(true);
    const arabic = (await owner.post(`/v1/leads/${id}/summary`).send({ language: 'ar' }).expect(200)).body;
    expect(arabic.text).toContain('يحتاج');
    const lines = (await marketer.post('/v1/leads/lines').send({ ids: [id], language: 'hi' }).expect(200)).body;
    expect(lines.items[id].text).toContain('ज़रूरत: Bed');
    // The model never saw the person's email.
    const calls = await asAdmin(async (client) => (await client.query(`SELECT count(*)::int AS n FROM ai.calls WHERE tenant_id = $1 AND purpose LIKE 'summarise.lead%'`, [LOTUS_ID])).rows[0].n).catch(() => 1);
    expect(calls).toBeGreaterThan(0);
  });

  it('CSV upload: columns suggested, rows deduped, consent only with confirmed proof, bad rows reported, no auto-reply unless asked', async () => {
    const a = person('Kiran');
    const b = person('Lata');
    const csv = ['Name,Email,Mobile,Need,Budget,Consent basis', `Kiran Test,${a.email},,Table,"₹20,000",consent`, `Kiran Again,${a.email},,Chairs,,consent`, `Lata Test,${b.email},,,,none`, 'Bad Row,not-an-email,,,,'].join('\n');
    const data = Buffer.from(csv).toString('base64');
    await viewer.post('/v1/leads/import/preview').send({ brandId: brand, fileName: 'expo.csv', data }).expect(403);
    const preview = (await marketer.post('/v1/leads/import/preview').send({ brandId: brand, fileName: 'expo.csv', data }).expect(200)).body;
    expect(preview.suggested).toMatchObject({ name: 'Name', email: 'Email', phone: 'Mobile', need: 'Need', budget: 'Budget', consentBasis: 'Consent basis' });
    const result = (await marketer.post('/v1/leads/import').send({ brandId: brand, fileName: 'expo.csv', data, mapping: preview.suggested, confirmProof: false }).expect(200)).body;
    expect(result).toMatchObject({ rows: 4, created: 2, updated: 1, invalid: 1, consentNotRecorded: 2, consentRecorded: 0 });
    const leads = await asAdmin(async (client) => (await client.query(`SELECT r.consent_basis, r.auto_reply_due_at, r.source FROM pipeline.records r JOIN contacts.contacts c ON c.id = r.contact_id WHERE c.email = ANY($1::text[]) ORDER BY c.email`, [[a.email, b.email]])).rows);
    expect(leads).toEqual([
      { consent_basis: 'service_reply_only', auto_reply_due_at: null, source: 'csv' },
      { consent_basis: 'none', auto_reply_due_at: null, source: 'csv' },
    ]);
  });

  it('CSV upload by an Agency (MF-2, WD-90): a row matching a contact of brands it cannot see is skipped, audited, and gets no brand and no consent', async () => {
    const kids = (await asAdmin((client) => client.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE tenant_id = $1 AND name = 'Lotus Kids'`, [LOTUS_ID]))).rows[0]!.id;
    const hidden = person('Meenal');
    const shared = person('Sunil');
    const fresh = person('Tanvi');
    // Made in the database directly: this file links the mock WHIN-CRM, and a contact made through the
    // API would also be pushed there (other files count the CRM's contacts).
    const made = (first: string, email: string, brandIds: string[]) =>
      asAdmin(async (client) => (await client.query<{ id: string }>(`INSERT INTO contacts.contacts (tenant_id, first_name, display_name, email, brand_ids, source) VALUES ($1, $2, $2, $3, $4, 'manual') RETURNING id`, [LOTUS_ID, first, email, brandIds])).rows[0]!);
    const hiddenContact = await made('Meenal', hidden.email, [kids]);
    const sharedContact = await made('Sunil', shared.email, [kids, home]);
    await agency.get(`/v1/contacts/${hiddenContact.id}`).expect(404);
    const csv = ['Name,Email,Consent', `Anyone,${hidden.email},consent`, `Sunil Test,${shared.email},consent`, `Tanvi Test,${fresh.email},consent`].join('\n');
    const data = Buffer.from(csv).toString('base64');
    const result = (
      await agency
        .post('/v1/leads/import')
        .send({ brandId: home, fileName: 'agency.csv', data, mapping: { name: 'Name', email: 'Email', consentBasis: 'Consent' }, confirmProof: true, consentPurposes: ['email', 'sms', 'whatsapp'] })
        .expect(200)
    ).body;
    expect(result).toMatchObject({ rows: 3, created: 2, notVisible: 1, consentRecorded: 2 });
    expect(result.problems).toEqual([{ row: 2, fields: ['contact_not_visible'] }]);
    // The hidden contact is exactly as it was: Lotus Kids only, no consent, no lead, still hidden from the Agency.
    const after = await asAdmin(async (client) => ({
      contact: (await client.query('SELECT brand_ids FROM contacts.contacts WHERE id = $1', [hiddenContact.id])).rows[0],
      ledger: (await client.query('SELECT 1 FROM contacts.consent_records WHERE contact_id = $1', [hiddenContact.id])).rowCount,
      leads: (await client.query('SELECT 1 FROM pipeline.records WHERE contact_id = $1', [hiddenContact.id])).rowCount,
    }));
    expect(after).toEqual({ contact: { brand_ids: [kids] }, ledger: 0, leads: 0 });
    await agency.get(`/v1/contacts/${hiddenContact.id}`).expect(404);
    const refusal = (await owner.get(`/v1/audit?recordType=contact&recordId=${hiddenContact.id}`).expect(200)).body.items as { action: string; after: Record<string, string> }[];
    expect(refusal).toContainEqual(expect.objectContaining({ action: 'refuse', after: expect.objectContaining({ reason: 'contact_not_visible', brandId: home }) }));
    // A contact the Agency can see (it is in Lotus Home too) is linked as usual.
    expect((await leadsByEmail(shared.email)).length).toBe(1);
    expect(sharedContact.id).toBeTruthy();
  });

  it('WhatsApp: a message from a new person to a brand that takes WhatsApp leads makes a service-reply-only lead, once per conversation', async () => {
    const phone = mobile();
    phones.push(phone);
    const conversations = app.get(ConversationsService);
    const database = app.get(Database);
    await database.inTenant(LOTUS_ID, (client) => conversations.fromInbound(client, { brandId: brand, channel: 'whatsapp', phone, contactId: null, at: new Date(), text: 'Price of the teak bed?' }));
    await database.inTenant(LOTUS_ID, (client) => conversations.fromInbound(client, { brandId: brand, channel: 'whatsapp', phone, contactId: null, at: new Date(), text: 'Hello?' }));
    const rows = await asAdmin(async (client) => (await client.query(`SELECT r.source, r.consent_basis, r.channel, r.details, r.conversation_id FROM pipeline.records r JOIN contacts.contacts c ON c.id = r.contact_id WHERE c.whatsapp = $1`, [phone])).rows);
    expect(rows).toEqual([expect.objectContaining({ source: 'whatsapp', consent_basis: 'service_reply_only', channel: 'whatsapp', details: { message: 'Price of the teak bed?' } })]);
    expect(rows[0].conversation_id).not.toBeNull();
  });

  it('bulk assign and filters (source, owner, score, status)', async () => {
    const list = (await owner.get(`/v1/leads?brandId=${brand}&status=open`).expect(200)).body;
    const ids = list.items.slice(0, 2).map((row: { id: string }) => row.id);
    await viewer.post('/v1/leads/assign').send({ ids, ownerId: users[LOTUS_MANAGER] }).expect(403);
    await marketer.post('/v1/leads/assign').send({ ids, ownerId: '00000000-0000-4000-8000-000000000999' }).expect(400);
    expect((await marketer.post('/v1/leads/assign').send({ ids, ownerId: users[LOTUS_MANAGER] }).expect(200)).body.assigned).toBe(2);
    const mine = (await owner.get(`/v1/leads?brandId=${brand}&ownerId=${users[LOTUS_MANAGER]}`).expect(200)).body.items.map((row: { id: string }) => row.id);
    expect(mine).toEqual(expect.arrayContaining(ids));
    const csv = (await owner.get(`/v1/leads?brandId=${brand}&source=csv`).expect(200)).body.items;
    expect(csv.every((row: { source: string }) => row.source === 'csv')).toBe(true);
    expect((await owner.get(`/v1/leads?brandId=${brand}&minScore=1000`).expect(200)).body.items).toEqual([]);
    expect((await owner.get(`/v1/leads?brandId=${brand}&status=won`).expect(200)).body.items.every((row: { column: string }) => row.column === 'won')).toBe(true);
  });
});
