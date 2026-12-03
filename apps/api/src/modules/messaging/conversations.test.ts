// M07-04: the shared inbox for WhatsApp and SMS replies ("Conversations") through the API — a reply
// opens a conversation (and reopens a closed one), the list filters (unassigned / mine / all, open /
// closed, brand, channel, tag), assign, internal notes, tags, close and reopen with audit entries,
// the 24-hour WhatsApp window with an injected clock (free-form inside, template only outside), SMS
// through the guard, the AI draft (fake provider, masked thread, never sent), leads and tasks
// (built-in, then WHIN-CRM's mock when linked), personal data (Viewer masked and read-only, Agency
// only its brands, other companies kept out) and erasure with the contact. Every row this file makes
// is removed afterwards; the CRM link is put back as it was.
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AGENCY, DESERT_OWNER, LOTUS_ID, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { setUpApp } from '../../app-setup.js';
import { AppModule } from '../../app.module.js';
import { AiGateway } from '../ai/ai-gateway.js';
import { MAILER } from '../identity/mailer.js';
import { permissionsOf } from '../identity/permissions.js';
import type { CompanyContext } from '../identity/session-context.js';
import { ConversationsService } from './conversations.service.js';
import { MessagingSendService } from './messaging-send.service.js';

const unique = () => Math.random().toString(36).slice(2, 8);
const indianMobile = () => `+9197${String(Math.floor(10_000_000 + Math.random() * 89_999_999))}`;
const HOUR = 3_600_000;

describe('Conversations: the shared inbox for WhatsApp and SMS replies (M07-04)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  let desert: request.Agent;
  let home: string;
  let kids: string;
  let ownerId: string;
  let marketerId: string;
  let crmBefore: boolean;
  const phones: string[] = [];
  const contacts: string[] = [];

  beforeAll(async () => {
    await resetSignInLimits();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(MAILER).useValue(mailer).compile();
    app = setUpApp(moduleRef.createNestApplication({ logger: false, bodyParser: false }));
    await app.init();
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    desert = await signedIn(app, mailer, DESERT_OWNER);
    const brands = (await owner.get('/v1/brands').expect(200)).body.items as { id: string; name: string }[];
    home = brands.find((brand) => brand.name === 'Lotus Home')!.id;
    kids = brands.find((brand) => brand.name === 'Lotus Kids')!.id;
    const users = (await asAdmin((client) => client.query<{ id: string; email: string }>(`SELECT id, email FROM identity.users WHERE email = ANY($1)`, [[LOTUS_OWNER, LOTUS_MARKETER]]))).rows;
    ownerId = users.find((user) => user.email === LOTUS_OWNER)!.id;
    marketerId = users.find((user) => user.email === LOTUS_MARKETER)!.id;
    crmBefore = Boolean((await asAdmin((client) => client.query(`SELECT 1 FROM integrations.connections WHERE tenant_id = $1 AND system = 'crm'`, [LOTUS_ID]))).rowCount);
  });

  afterAll(async () => {
    await asAdmin(async (client) => {
      await client.query('DELETE FROM pipeline.records WHERE conversation_id IN (SELECT id FROM messaging.conversations WHERE phone = ANY($1))', [phones]);
      await client.query('DELETE FROM messaging.messages WHERE to_phone = ANY($1)', [phones]);
      await client.query('DELETE FROM messaging.conversations WHERE phone = ANY($1)', [phones]);
      await client.query('DELETE FROM messaging.inbound_messages WHERE from_phone = ANY($1)', [phones]);
      await client.query('DELETE FROM messaging.provider_events WHERE phone = ANY($1)', [phones]);
      await client.query('DELETE FROM pipeline.records WHERE contact_id = ANY($1::uuid[])', [contacts]);
      if (!crmBefore) {
        await client.query(`DELETE FROM integrations.inbox_events WHERE connection_id IN (SELECT id FROM integrations.connections WHERE tenant_id = $1 AND system = 'crm')`, [LOTUS_ID]);
        await client.query(`DELETE FROM integrations.mock_records WHERE tenant_id = $1 AND system = 'crm'`, [LOTUS_ID]);
        await client.query(`DELETE FROM integrations.connections WHERE tenant_id = $1 AND system = 'crm'`, [LOTUS_ID]);
      }
    });
    await app.close();
  });

  const lotusOwner = (): CompanyContext => ({ tenantId: LOTUS_ID, role: 'owner', userId: ownerId, userName: 'Owner', permissions: permissionsOf('owner'), brandIds: null });

  /** A Lotus person with WhatsApp (and SMS) consent and a fresh fake number. */
  async function person(brandIds: string[] = [home]) {
    const phone = indianMobile();
    phones.push(phone);
    const created = (await owner.post('/v1/contacts').send({ firstName: `Meera${unique()}`, lastName: 'Kulkarni', email: `conv-${unique()}@example.test`, phone, whatsapp: phone, brandIds, language: 'en' }).expect(201)).body;
    contacts.push(created.id);
    await owner.post(`/v1/contacts/${created.id}/consent`).send({ purpose: 'whatsapp', status: 'given' }).expect(201);
    await owner.post(`/v1/contacts/${created.id}/consent`).send({ purpose: 'sms', status: 'given' }).expect(201);
    return { id: created.id as string, name: created.displayName as string, firstName: created.firstName as string, phone };
  }

  /** A reply from `phone` (the mock provider's signed webhook) and the conversation it lands in. */
  async function replyFrom(phone: string, text: string, options: { brandId?: string; channel?: 'whatsapp' | 'sms' } = {}) {
    const brandId = options.brandId ?? home;
    const channel = options.channel ?? 'whatsapp';
    if (!phones.includes(phone)) phones.push(phone);
    await owner.post(`/v1/messaging/channels/${brandId}/${channel}/simulate`).send({ type: 'reply', phone, text }).expect(200);
    const list = (await owner.get('/v1/messaging/conversations').query({ brandId, channel, status: 'all' }).expect(200)).body;
    const found = (list.items as { id: string; phone: string }[]).find((item) => item.phone === phone);
    expect(found).toBeDefined();
    return found!.id;
  }

  it('a reply opens a conversation; the list filters by view, status, brand, channel and tag; counts and unread', async () => {
    const meera = await person();
    const id = await replyFrom(meera.phone, 'Do you have the brass lamp in stock?');
    const listed = (await owner.get('/v1/messaging/conversations').query({ brandId: home }).expect(200)).body;
    const item = listed.items.find((entry: { id: string }) => entry.id === id);
    expect(item).toMatchObject({ channel: 'whatsapp', status: 'open', unread: 1, assignedTo: null, contact: { id: meera.id }, preview: { direction: 'in', text: 'Do you have the brass lamp in stock?' } });
    expect(item.window).toMatchObject({ open: true });
    expect(listed.counts).toMatchObject({ open: expect.any(Number), unassigned: expect.any(Number), unread: expect.any(Number) });
    // A second reply: the same conversation, two unread.
    expect(await replyFrom(meera.phone, 'And the matching tray?')).toBe(id);
    expect((await owner.get('/v1/messaging/conversations').query({ brandId: home }).expect(200)).body.items.find((entry: { id: string }) => entry.id === id).unread).toBe(2);

    // Filters.
    const ids = async (query: Record<string, string>) => ((await owner.get('/v1/messaging/conversations').query(query).expect(200)).body.items as { id: string }[]).map((entry) => entry.id);
    expect(await ids({ view: 'unassigned' })).toContain(id);
    expect(await ids({ view: 'mine' })).not.toContain(id);
    expect(await ids({ channel: 'sms' })).not.toContain(id);
    expect(await ids({ brandId: kids })).not.toContain(id);
    expect(await ids({ status: 'closed' })).not.toContain(id);
    const tag = `t${unique()}`;
    await marketer.put(`/v1/messaging/conversations/${id}/tags`).send({ tags: [tag.toUpperCase(), 'stock'] }).expect(200);
    expect(await ids({ tag })).toEqual([id]);
    await owner.post(`/v1/messaging/conversations/${id}/assign`).send({ userId: ownerId }).expect(200);
    expect(await ids({ view: 'mine' })).toContain(id);
    expect(await ids({ view: 'unassigned' })).not.toContain(id);

    // Opening it (someone who may read and edit) marks it read; the thread shows both replies.
    const opened = (await marketer.get(`/v1/messaging/conversations/${id}`).expect(200)).body;
    expect(opened.unread).toBe(0);
    expect(opened.items.filter((entry: { type: string }) => entry.type === 'in').map((entry: { text: string }) => entry.text)).toEqual(['Do you have the brass lamp in stock?', 'And the matching tray?']);
    expect(opened.can).toMatchObject({ manage: true, reply: true, draft: true, createRecords: true, seeText: true });
  }, 60_000);

  it('assign, notes, tags, close and reopen are audited; a new reply reopens a closed one', async () => {
    const meera = await person();
    const id = await replyFrom(meera.phone, 'Hello');
    const assigned = (await owner.post(`/v1/messaging/conversations/${id}/assign`).send({ userId: marketerId }).expect(200)).body;
    expect(assigned.assignedTo).toMatchObject({ id: marketerId });
    await owner.post(`/v1/messaging/conversations/${id}/assign`).send({ userId: '00000000-0000-4000-8000-000000000000' }).expect(400);
    const noted = (await marketer.post(`/v1/messaging/conversations/${id}/notes`).send({ text: 'Called back, wants a quote.' }).expect(201)).body;
    expect(noted.items.find((entry: { type: string }) => entry.type === 'note')).toMatchObject({ text: 'Called back, wants a quote.' });
    await marketer.post(`/v1/messaging/conversations/${id}/notes`).send({ text: '  ' }).expect(400);
    await marketer.put(`/v1/messaging/conversations/${id}/tags`).send({ tags: ['quote', 'Quote', 'vip'] }).expect(200);
    expect((await marketer.get(`/v1/messaging/conversations/${id}`).expect(200)).body.tags).toEqual(['quote', 'vip']);
    await marketer.put(`/v1/messaging/conversations/${id}/tags`).send({ tags: Array.from({ length: 11 }, (_, index) => `tag${index}`) }).expect(400);
    const closed = (await marketer.post(`/v1/messaging/conversations/${id}/close`).expect(200)).body;
    expect(closed).toMatchObject({ status: 'closed', closedBy: expect.any(String) });
    expect((await owner.post(`/v1/messaging/conversations/${id}/reopen`).expect(200)).body.status).toBe('open');
    await marketer.post(`/v1/messaging/conversations/${id}/close`).expect(200);
    await replyFrom(meera.phone, 'One more question');
    expect((await owner.get(`/v1/messaging/conversations/${id}`).expect(200)).body.status).toBe('open');

    const audit = await asAdmin(async (client) => (await client.query<{ action: string; after: Record<string, unknown> }>(`SELECT action, after FROM audit.entries WHERE record_type = 'conversation' AND record_id = $1 ORDER BY occurred_at, seq`, [id])).rows);
    expect(audit.map((entry) => entry.action)).toEqual(['assign', 'create', 'update', 'close', 'reopen', 'close']);
    // The note's words are not in the log.
    expect(JSON.stringify(audit)).not.toContain('wants a quote');
  }, 60_000);

  it('WhatsApp replies: free-form inside the 24-hour window, only an approved template outside it (injected clock)', async () => {
    const meera = await person();
    const id = await replyFrom(meera.phone, 'Is delivery free?');
    const service = app.get(ConversationsService);
    const detail = (await owner.get(`/v1/messaging/conversations/${id}`).expect(200)).body;
    const lastInbound = new Date(detail.lastInboundAt).getTime();

    // Inside: 23 hours later, the window shows the time left and a free-form reply goes out.
    const inside = new Date(lastInbound + 23 * HOUR);
    const view = await service.get(lotusOwner(), id, inside);
    expect(view.window).toMatchObject({ open: true, minutesLeft: 60 });
    const sent = await service.reply(lotusOwner(), id, { text: 'Yes, delivery is free in Mumbai.' }, 'en', inside);
    expect(sent.result).toMatchObject({ status: 'sent', decision: expect.stringMatching(/allow|warn/) });
    const out = sent.conversation.items.find((entry) => entry.type === 'out');
    expect(out).toMatchObject({ type: 'out', kind: 'reply', text: 'Yes, delivery is free in Mumbai.' });
    const stored = (await asAdmin((client) => client.query(`SELECT kind, category, body, conversation_id FROM messaging.messages WHERE id = $1`, [sent.result.messageId]))).rows[0];
    expect(stored).toMatchObject({ kind: 'reply', category: 'service', body: 'Yes, delivery is free in Mumbai.', conversation_id: id });

    // Outside: 25 hours later, free-form is refused; the reply options list approved templates.
    const outside = new Date(lastInbound + 25 * HOUR);
    expect((await service.get(lotusOwner(), id, outside)).window).toMatchObject({ open: false, minutesLeft: 0 });
    await expect(service.reply(lotusOwner(), id, { text: 'Hello again' }, 'en', outside)).rejects.toMatchObject({ code: 'conversation_window_closed' });
    const options = await service.replyOptions(lotusOwner(), id, outside);
    expect(options.window).toMatchObject({ open: false });
    expect(options.templates.length).toBeGreaterThan(0);
    await expect(service.reply(lotusOwner(), id, { template: 'not_a_template', language: 'en' }, 'en', outside)).rejects.toMatchObject({ code: 'conversation_template_not_approved' });
    // CW-4: the Diwali template needs offer values a reply cannot fill: refused, nothing sent with blanks.
    expect(options.templates.map((item) => item.name)).toContain('diwali_whatsapp_greeting_en');
    await expect(service.reply(lotusOwner(), id, { template: 'diwali_whatsapp_greeting_en', language: 'en' }, 'en', outside)).rejects.toMatchObject({ code: 'conversation_template_values_missing' });

    // Over HTTP the same rules hold; a Viewer cannot reply.
    await viewer.post(`/v1/messaging/conversations/${id}/reply`).send({ text: 'x' }).expect(403);
    await owner.post(`/v1/messaging/conversations/${id}/reply`).send({}).expect(400);
  }, 60_000);

  it('SMS replies go through the Compliance guard (India: a DLT template is required)', async () => {
    const meera = await person();
    const id = await replyFrom(meera.phone, 'Is the code valid on cushions?', { channel: 'sms' });
    const detail = (await owner.get(`/v1/messaging/conversations/${id}`).expect(200)).body;
    expect(detail).toMatchObject({ channel: 'sms', window: null });
    const options = (await owner.get(`/v1/messaging/conversations/${id}/reply-options`).expect(200)).body;
    expect(options).toMatchObject({ channel: 'sms', dltRequired: true });
    const answer = (await owner.post(`/v1/messaging/conversations/${id}/reply`).send({ text: 'Yes, it is.' }).expect(200)).body;
    // Without a DLT template the guard blocks it in India; the message row records why.
    expect(answer.result.status).toBe('blocked');
    expect(answer.result.reasons.length).toBeGreaterThan(0);
    expect(answer.conversation.items.some((entry: { type: string }) => entry.type === 'out')).toBe(true);
  }, 60_000);

  it('MF-1: an SMS reply on a promotional DLT template is blocked (the template\'s category, not the reply\'s)', async () => {
    const meera = await person();
    const id = await replyFrom(meera.phone, 'Any offers?', { channel: 'sms' });
    const promo = (await asAdmin((client) => client.query<{ dlt_template_id: string; dlt_template_text: string }>(`SELECT dlt_template_id, dlt_template_text FROM content.items WHERE brand_id = $1 AND channel = 'sms' AND category = 'promotional' AND dlt_template_id IS NOT NULL LIMIT 1`, [home]))).rows[0]!;
    const answer = (await owner.post(`/v1/messaging/conversations/${id}/reply`).send({ text: promo.dlt_template_text.replaceAll('{#var#}', 'x'), dltTemplateId: promo.dlt_template_id }).expect(200)).body;
    expect(answer.result.status).toBe('blocked');
    expect(answer.result.reasons.map((reason: { code: string }) => reason.code)).toContain('template_category_mismatch');
  }, 60_000);

  it('MF-4: WhatsApp without a template goes only within 24 hours of the number\'s last message, whoever sends it (injected clock)', async () => {
    const sender = app.get(MessagingSendService);
    // A number that never wrote: a free-form WhatsApp is blocked (and a test send may not pick "service").
    const stranger = indianMobile();
    phones.push(stranger);
    const never = await sender.send(LOTUS_ID, { brandId: home, channel: 'whatsapp', category: 'service', kind: 'test', contactId: null, phone: stranger, text: 'Big sale today 50% off', language: 'en', template: null, dltTemplateId: null, campaignId: null }, null, 'en', new Date('2027-03-10T06:30:00Z'));
    expect(never.status).toBe('blocked');
    expect(never.compliance.reasons.map((reason) => reason.code)).toContain('whatsapp_window_closed');
    const refused = (await marketer.post(`/v1/messaging/channels/${home}/whatsapp/test-send`).send({ phone: stranger, category: 'service', text: 'Big sale today 50% off' }).expect(400)).body;
    expect(refused.error.fields).toContainEqual(expect.objectContaining({ field: 'category', code: 'invalid_choice' }));
    const marketing = (await marketer.post(`/v1/messaging/channels/${home}/whatsapp/test-send`).send({ phone: stranger, category: 'marketing', text: 'Big sale today 50% off' }).expect(200)).body;
    expect(marketing.status).toBe('blocked');
    expect(marketing.attempts).toEqual([]);
    // A number that wrote: inside 24 hours it may go; after 24 hours it is blocked.
    const meera = await person();
    const id = await replyFrom(meera.phone, 'Hello?');
    const last = new Date((await owner.get(`/v1/messaging/conversations/${id}`).expect(200)).body.lastInboundAt).getTime();
    const request_ = { brandId: home, channel: 'whatsapp' as const, category: 'service' as const, kind: 'test' as const, contactId: meera.id, phone: null, text: 'Thanks for writing', language: 'en', template: null, dltTemplateId: null, campaignId: null };
    expect((await sender.send(LOTUS_ID, request_, null, 'en', new Date(last + 2 * HOUR))).status).toBe('sent');
    const late = await sender.send(LOTUS_ID, request_, null, 'en', new Date(last + 25 * HOUR));
    expect(late).toMatchObject({ status: 'blocked', attempts: [] });
    expect(late.compliance.reasons.map((reason) => reason.code)).toContain('whatsapp_window_closed');
  }, 60_000);

  it('the AI draft: the Content agent drafts from the masked thread in the brand voice; nothing is sent', async () => {
    const meera = await person();
    const id = await replyFrom(meera.phone, `Hi, this is ${meera.firstName}. Can I return a cushion?`);
    const gateway = app.get(AiGateway);
    const spy = vi.spyOn(gateway, 'complete');
    const before = (await asAdmin((client) => client.query(`SELECT count(*)::int AS count FROM messaging.messages WHERE to_phone = $1`, [meera.phone]))).rows[0].count;
    // Earlier test files may leave AI settings or a low budget behind: start from the defaults.
    await asAdmin(async (client) => {
      await client.query(`DELETE FROM ai.company_settings WHERE tenant_id = $1`, [LOTUS_ID]);
      await client.query(`DELETE FROM ai.agent_settings WHERE tenant_id = $1`, [LOTUS_ID]);
    });
    const res = await marketer.post(`/v1/messaging/conversations/${id}/draft`).send({ language: 'en' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const draft = res.body;
    expect(draft).toMatchObject({ text: expect.stringContaining('Let me check'), language: 'en', confidence: '0.78', agentName: 'Content agent', callId: expect.any(String) });
    expect(draft.reasons).toEqual(expect.arrayContaining(['answers_question', 'brand_voice', 'window_open']));
    // The model saw a placeholder, never the person's name.
    const call = spy.mock.calls.at(-1)![0];
    expect(JSON.stringify(call.data)).not.toContain(meera.firstName);
    expect(call.purpose).toBe('suggest.conversation_reply');
    spy.mockRestore();
    const after = (await asAdmin((client) => client.query(`SELECT count(*)::int AS count FROM messaging.messages WHERE to_phone = $1`, [meera.phone]))).rows[0].count;
    expect(after).toBe(before);
    // Arabic; a Viewer may not ask.
    expect((await marketer.post(`/v1/messaging/conversations/${id}/draft`).send({ language: 'ar' }).expect(200)).body.text).toMatch(/[؀-ۿ]/);
    await viewer.post(`/v1/messaging/conversations/${id}/draft`).send({}).expect(403);
  }, 60_000);

  it('leads and tasks: built in without a CRM; in the WHIN-CRM mock when linked', async () => {
    const meera = await person();
    const id = await replyFrom(meera.phone, 'I want 12 chairs for my cafe');
    const lead = (await marketer.post(`/v1/messaging/conversations/${id}/records`).send({ kind: 'lead', title: 'Cafe chairs x12', note: 'Wants a bulk quote', dueOn: '2027-01-15' }).expect(201)).body;
    if (!crmBefore) expect(lead.records[0]).toMatchObject({ kind: 'lead', status: 'new', system: 'built_in', crmId: null, title: 'Cafe chairs x12', dueOn: '2027-01-15' });
    await marketer.post(`/v1/messaging/conversations/${id}/records`).send({ kind: 'deal', title: 'x' }).expect(400);
    await marketer.post(`/v1/messaging/conversations/${id}/records`).send({ kind: 'task', title: '' }).expect(400);
    await viewer.post(`/v1/messaging/conversations/${id}/records`).send({ kind: 'task', title: 'x' }).expect(403);

    await owner.put('/v1/integrations/crm').send({ mode: 'mock' }).expect(200);
    await owner.post('/v1/integrations/crm/test').expect(200);
    const task = (await marketer.post(`/v1/messaging/conversations/${id}/records`).send({ kind: 'task', title: 'Send the bulk quote' }).expect(201)).body;
    expect(task.records.find((record: { kind: string }) => record.kind === 'task')).toMatchObject({ status: 'open', system: 'crm', crmId: expect.any(String) });
    const audit = await asAdmin(async (client) => (await client.query(`SELECT after FROM audit.entries WHERE record_type = 'pipeline_record' AND record_id = ANY($1::text[])`, [task.records.map((record: { id: string }) => record.id)])).rows);
    expect(audit.length).toBe(2);
    expect(JSON.stringify(audit)).not.toContain('bulk quote');
  }, 60_000);

  it('personal data: the Viewer sees masked numbers and no words, read-only; Agency only its brands; other companies kept out', async () => {
    const meera = await person();
    const id = await replyFrom(meera.phone, 'Private words');
    const seen = (await viewer.get(`/v1/messaging/conversations/${id}`).expect(200)).body;
    expect(seen.phone).not.toBe(meera.phone);
    expect(seen.contact).toBeNull();
    // CW-3: a known contact is "hidden for your role", not an unknown number.
    expect(seen.contactHidden).toBe(true);
    expect(seen.items.every((entry: { text: string | null }) => entry.text === null)).toBe(true);
    expect(seen.can).toMatchObject({ manage: false, reply: false, draft: false, seeText: false });
    expect(seen.unread).toBe(1);
    await viewer.post(`/v1/messaging/conversations/${id}/assign`).send({ userId: null }).expect(403);
    await viewer.post(`/v1/messaging/conversations/${id}/notes`).send({ text: 'x' }).expect(403);
    await viewer.post(`/v1/messaging/conversations/${id}/close`).expect(403);
    await viewer.put(`/v1/messaging/conversations/${id}/tags`).send({ tags: [] }).expect(403);

    // Agency: Lotus Home yes, Lotus Kids no; may only assign themselves.
    expect((await agency.get(`/v1/messaging/conversations/${id}`).expect(200)).body.phone).toBe(meera.phone);
    await agency.post(`/v1/messaging/conversations/${id}/assign`).send({ userId: ownerId }).expect(400);
    // Lotus Kids has no WhatsApp provider in the samples: its conversation is made directly.
    const kidsPhone = indianMobile();
    phones.push(kidsPhone);
    const kidsId = (
      await asAdmin((client) => client.query<{ id: string }>(`INSERT INTO messaging.conversations (tenant_id, brand_id, channel, phone, last_inbound_at, unread) VALUES ($1, $2, 'whatsapp', $3, now(), 1) RETURNING id`, [LOTUS_ID, kids, kidsPhone]))
    ).rows[0]!.id;
    expect((await owner.get(`/v1/messaging/conversations/${kidsId}`).expect(200)).body.brand.id).toBe(kids);
    await agency.get(`/v1/messaging/conversations/${kidsId}`).expect(404);
    expect(((await agency.get('/v1/messaging/conversations').query({ status: 'all' }).expect(200)).body.items as { id: string }[]).map((entry) => entry.id)).not.toContain(kidsId);
    expect((await agency.get('/v1/messaging/conversations/team').expect(200)).body.items).toHaveLength(1);

    // Another company: not found, not listed.
    await desert.get(`/v1/messaging/conversations/${id}`).expect(404);
    await desert.post(`/v1/messaging/conversations/${id}/close`).expect(404);
    expect(((await desert.get('/v1/messaging/conversations').query({ status: 'all' }).expect(200)).body.items as { id: string }[]).map((entry) => entry.id)).not.toContain(id);
  }, 60_000);

  it('erasure: the conversation, its notes and replies go; sent words are blanked; leads keep only that they existed', async () => {
    const meera = await person();
    const id = await replyFrom(meera.phone, 'Please call me on my other number');
    await marketer.post(`/v1/messaging/conversations/${id}/notes`).send({ text: 'Her other number is in the note' }).expect(201);
    await marketer.post(`/v1/messaging/conversations/${id}/records`).send({ kind: 'lead', title: `Lead for ${meera.name}` }).expect(201);
    await owner.post(`/v1/messaging/conversations/${id}/reply`).send({ text: 'We will call you today.' }).expect(200);
    const created = (await owner.post('/v1/privacy/requests').send({ contactId: meera.id, type: 'erasure', receivedVia: 'email' }).expect(201)).body;
    await owner.post(`/v1/privacy/requests/${created.id}/erase`).send({ confirm: 'ERASE' }).expect(200);
    await owner.get(`/v1/messaging/conversations/${id}`).expect(404);
    const left = await asAdmin(async (client) => ({
      notes: (await client.query(`SELECT count(*)::int AS count FROM messaging.conversation_notes WHERE conversation_id = $1`, [id])).rows[0].count,
      replies: (await client.query(`SELECT count(*)::int AS count FROM messaging.inbound_messages WHERE from_phone = $1`, [meera.phone])).rows[0].count,
      bodies: (await client.query(`SELECT count(*)::int AS count FROM messaging.messages WHERE contact_id = $1 AND body IS NOT NULL`, [meera.id])).rows[0].count,
      records: (await client.query(`SELECT title, note FROM pipeline.records WHERE contact_id = $1`, [meera.id])).rows,
    }));
    expect(left).toMatchObject({ notes: 0, replies: 0, bodies: 0 });
    expect(left.records).toEqual([{ title: 'erased', note: null }]);
  }, 60_000);
});
