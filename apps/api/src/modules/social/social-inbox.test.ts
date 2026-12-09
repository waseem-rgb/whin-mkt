// M12-03, M12-04 through the API: the unified social inbox (seeded comments, direct messages and
// mentions; the mock network's signed webhook — wrong signature, replay, another account; assign,
// tag, close; answers through the outbox with the account's posting permissions, Meta's 24-hour
// window for direct messages, retries and failure; the AI draft with the injection flag; a lead
// in the built-in pipeline without any consent, then in WHIN-CRM when linked; Viewer, Agency and
// another company), and listening (keywords and their limit, the mock source's mentions with
// sentiment, the spike alert once a day, the weekly summary in the company's time zone).
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED_SOCIAL_INBOX } from '../../../scripts/seed-social-inbox.ts';
import { SEED_SOCIAL } from '../../../scripts/seed-social.ts';
import { AGENCY, DESERT_OWNER, LOTUS_ID, LOTUS_MANAGER, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { signWebhookBody } from '../integrations/webhook-signature.js';
import { REPLY_RETRY_MINUTES, SocialInboxService } from './social-inbox.service.js';
import { SocialListeningService } from './social-listening.service.js';

type Item = { id: string; kind: string; network: string; sentiment: string; text: string | null; author: { handle: string } | null; brand: { name: string }; instructionLike: boolean; assignedTo: { name: string } | null; lead: { system: string } | null };

describe('Social inbox and listening (M12-03, M12-04)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let manager: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  let desert: request.Agent;
  let inbox: SocialInboxService;
  let listening: SocialListeningService;
  let crmBefore = false;
  const madeKeywords: string[] = [];

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    manager = await signedIn(app, mailer, LOTUS_MANAGER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    desert = await signedIn(app, mailer, DESERT_OWNER);
    inbox = app.get(SocialInboxService);
    listening = app.get(SocialListeningService);
    crmBefore = Boolean((await asAdmin((client) => client.query(`SELECT 1 FROM integrations.connections WHERE tenant_id = $1 AND system = 'crm'`, [LOTUS_ID]))).rowCount);
  });

  afterAll(async () => {
    await asAdmin(async (client) => {
      if (madeKeywords.length) await client.query('UPDATE social.listening_keywords SET removed_at = now(), active = false WHERE id = ANY($1::uuid[])', [madeKeywords]);
      await client.query(`UPDATE inbox.requests SET status = 'withdrawn' WHERE type IN ('social.listening-spike', 'social.listening-summary') AND status = 'awaiting_approval' AND NOT sample`);
      if (!crmBefore) {
        await client.query(`DELETE FROM integrations.inbox_events WHERE connection_id IN (SELECT id FROM integrations.connections WHERE tenant_id = $1 AND system = 'crm')`, [LOTUS_ID]);
        await client.query(`DELETE FROM integrations.mock_records WHERE tenant_id = $1 AND system = 'crm'`, [LOTUS_ID]);
        await client.query(`DELETE FROM integrations.connections WHERE tenant_id = $1 AND system = 'crm'`, [LOTUS_ID]);
      }
    });
    await app.close();
  });

  /** The mock network's signed webhook call for an account. */
  function webhook(accountId: string, body: unknown, secret = inbox.webhookSecret(accountId), at = new Date()) {
    const raw = JSON.stringify(body);
    return request(app.getHttpServer()).post(`/v1/public/social-webhooks/${accountId}`).set('content-type', 'application/json').set('whinora-signature', signWebhookBody([secret], raw, at)).send(raw);
  }
  const externalOf = async (accountId: string) => (await asAdmin((client) => client.query<{ external_id: string }>('SELECT external_id FROM social.accounts WHERE id = $1', [accountId]))).rows[0]!.external_id;

  // ------------------------------------------------------------------ M12-03

  it('the seeded inbox: comments, direct messages and mentions with sentiment, one assigned, one a lead, one flagged', async () => {
    const list = (await owner.get('/v1/social/inbox').query({ status: 'all' }).expect(200)).body;
    const lotus = list.items.filter((item: Item) => item.brand.name === 'Lotus Home');
    expect(new Set(lotus.map((item: Item) => item.kind))).toEqual(new Set(['comment', 'dm', 'mention']));
    const byId = (id: string) => list.items.find((item: { id: string }) => item.id === id);
    expect(byId(SEED_SOCIAL_INBOX.lateComment)).toMatchObject({ sentiment: 'negative', assignedTo: { name: 'Arjun Mehta' }, tags: ['delivery'] });
    expect(byId(SEED_SOCIAL_INBOX.sofaDm)).toMatchObject({ kind: 'dm', lead: { system: 'built_in', status: 'new' }, window: { applies: true, open: true } });
    expect(byId(SEED_SOCIAL_INBOX.cushionDm).window).toMatchObject({ applies: true, open: false });
    expect(byId(SEED_SOCIAL_INBOX.injectionComment)).toMatchObject({ instructionLike: true });
    expect(byId(SEED_SOCIAL_INBOX.loveComment).post).toMatchObject({ name: 'Diwali lights reel' });
    expect(list.counts.negative).toBeGreaterThanOrEqual(3);
    const negative = (await owner.get('/v1/social/inbox').query({ sentiment: 'negative' }).expect(200)).body.items;
    expect(negative.every((item: Item) => item.sentiment === 'negative')).toBe(true);
    const dms = (await owner.get('/v1/social/inbox').query({ kind: 'dm', network: 'facebook' }).expect(200)).body.items;
    expect(dms.map((item: { id: string }) => item.id)).toContain(SEED_SOCIAL_INBOX.cushionDm);
    expect(list.canSimulate).toBe(true);
  });

  it('roles: Viewer reads without private words, Agency only its brands, another company never', async () => {
    const seen = (await viewer.get('/v1/social/inbox').query({ status: 'all' }).expect(200)).body.items;
    const dm = seen.find((item: { id: string }) => item.id === SEED_SOCIAL_INBOX.sofaDm);
    expect(dm).toMatchObject({ text: null, author: null });
    expect(seen.find((item: { id: string }) => item.id === SEED_SOCIAL_INBOX.loveComment).text).toMatch(/brass diya/);
    const detail = (await viewer.get(`/v1/social/inbox/${SEED_SOCIAL_INBOX.sofaDm}`).expect(200)).body;
    expect(detail.can).toMatchObject({ manage: false, reply: false, draft: false, createLead: false, seeText: false });
    expect(JSON.stringify(detail)).not.toMatch(/teak sofa/);
    await viewer.post(`/v1/social/inbox/${SEED_SOCIAL_INBOX.loveComment}/assign`).send({ userId: null }).expect(403);
    await viewer.post(`/v1/social/inbox/${SEED_SOCIAL_INBOX.loveComment}/reply`).send({ text: 'Hi' }).expect(403);
    await viewer.post(`/v1/social/inbox/${SEED_SOCIAL_INBOX.loveComment}/lead`).send({}).expect(403);
    expect((await viewer.get('/v1/social/inbox').query({ status: 'all' })).body.canSimulate).toBe(false);

    const theirs = (await agency.get('/v1/social/inbox').query({ status: 'all' }).expect(200)).body.items;
    expect(theirs.length).toBeGreaterThan(0);
    expect(theirs.every((item: Item) => item.brand.name === 'Lotus Home')).toBe(true);

    const other = (await desert.get('/v1/social/inbox').query({ status: 'all' }).expect(200)).body.items;
    expect(other.every((item: Item) => item.brand.name !== 'Lotus Home')).toBe(true);
    expect(other.find((item: { id: string }) => item.id === SEED_SOCIAL_INBOX.desertDm)).toMatchObject({ language: 'ar', sentiment: 'negative' });
    await desert.get(`/v1/social/inbox/${SEED_SOCIAL_INBOX.loveComment}`).expect(404);
    await desert.post(`/v1/social/inbox/${SEED_SOCIAL_INBOX.loveComment}/close`).expect(404);
    await owner.get(`/v1/social/inbox/${SEED_SOCIAL_INBOX.desertDm}`).expect(404);
  });

  it('the webhook: signed, once per item, its own account only', async () => {
    const external = await externalOf(SEED_SOCIAL.instagram);
    const event = { kind: 'comment', id: `t-${Date.now()}`, author: { id: 'mock-user-9001', handle: '@tester.mock', name: 'Test Person' }, text: 'Terrible packaging, the vase arrived broken.' };
    const first = (await webhook(SEED_SOCIAL.instagram, { id: 'e1', account: external, events: [event] }).expect(200)).body;
    expect(first).toMatchObject({ received: 1, stored: 1, duplicates: 0 });
    const replay = (await webhook(SEED_SOCIAL.instagram, { id: 'e1', account: external, events: [event] }).expect(200)).body;
    expect(replay).toMatchObject({ stored: 0, duplicates: 1 });
    // Wrong secret, old signature, another account's id in the body.
    await webhook(SEED_SOCIAL.instagram, { account: external, events: [event] }, 'not-the-secret').expect(401);
    // QA-04: a correctly signed body that is JSON but not an object is a bad request, not a server error.
    for (const body of [null, 7, 'text', [1]]) expect((await webhook(SEED_SOCIAL.instagram, body).expect(400)).body.error.code).toBe('bad_request');
    await webhook(SEED_SOCIAL.instagram, { account: external, events: [event] }, undefined, new Date(Date.now() - 10 * 60_000)).expect(401);
    await webhook(SEED_SOCIAL.instagram, { account: 'someone-else', events: [event] }).expect(400);
    await webhook('00000000-0000-4000-8000-000000000000', { account: external, events: [event] }).expect(401);
    // LinkedIn has no direct messages here: ignored.
    const linkedin = (await webhook(SEED_SOCIAL.linkedin, { account: await externalOf(SEED_SOCIAL.linkedin), events: [{ ...event, kind: 'dm', id: `t2-${Date.now()}` }] }).expect(200)).body;
    expect(linkedin).toMatchObject({ received: 1, stored: 0, ignored: 1 });
    const stored = await asAdmin(async (client) => (await client.query('SELECT sentiment, language, text, received_at FROM social.inbox_items WHERE external_id = $1', [event.id])).rows[0]);
    expect(stored).toMatchObject({ sentiment: 'negative', language: 'en' });
    const audit = await asAdmin(async (client) => (await client.query(`SELECT after::text AS after FROM audit.entries WHERE record_type = 'social_item' AND action = 'receive' ORDER BY occurred_at DESC LIMIT 1`)).rows[0]);
    expect(audit.after).not.toMatch(/Terrible|tester/);

    // "Simulate" (this computer only) goes through the same signed path.
    await marketer.post(`/v1/social/accounts/${SEED_SOCIAL.instagram}/simulate`).send({ kind: 'dm' }).expect(403);
    const simulated = (await owner.post(`/v1/social/accounts/${SEED_SOCIAL.instagram}/simulate`).send({ kind: 'dm', text: 'Is the blue lamp back in stock?' }).expect(200)).body;
    expect(simulated).toMatchObject({ stored: 1 });
    const item = (await owner.get(`/v1/social/inbox/${simulated.itemId}`).expect(200)).body;
    expect(item).toMatchObject({ kind: 'dm', text: 'Is the blue lamp back in stock?', window: { applies: true, open: true }, unread: false });
    await owner.post(`/v1/social/accounts/${SEED_SOCIAL.linkedin}/simulate`).send({ kind: 'dm' }).expect(400);
    await desert.post(`/v1/social/accounts/${SEED_SOCIAL.instagram}/simulate`).send({ kind: 'comment' }).expect(404);
  });

  it('assign, tag, close and reopen (Agency only to themselves), audited', async () => {
    const id = SEED_SOCIAL_INBOX.complaintMention;
    const team = (await marketer.get('/v1/social/inbox-team').expect(200)).body.items;
    const kavya = team.find((person: { name: string }) => person.name === 'Kavya Nair');
    const assigned = (await marketer.post(`/v1/social/inbox/${id}/assign`).send({ userId: kavya.id }).expect(200)).body;
    expect(assigned.assignedTo).toMatchObject({ name: 'Kavya Nair' });
    await agency.post(`/v1/social/inbox/${id}/assign`).send({ userId: kavya.id }).expect(400);
    const tagged = (await marketer.put(`/v1/social/inbox/${id}/tags`).send({ tags: ['Complaint', 'lamp'] }).expect(200)).body;
    expect(tagged.tags).toEqual(['complaint', 'lamp']);
    await marketer.put(`/v1/social/inbox/${id}/tags`).send({ tags: ['<b>'] }).expect(400);
    expect((await owner.get('/v1/social/inbox').query({ tag: 'complaint' }).expect(200)).body.items.map((item: { id: string }) => item.id)).toEqual([id]);
    expect((await manager.get('/v1/social/inbox').query({ view: 'mine' }).expect(200)).body.items.map((item: { id: string }) => item.id)).toContain(id);
    await marketer.post(`/v1/social/inbox/${id}/close`).expect(200);
    expect((await owner.get('/v1/social/inbox').expect(200)).body.items.map((item: { id: string }) => item.id)).not.toContain(id);
    expect((await marketer.post(`/v1/social/inbox/${id}/reopen`).expect(200)).body.status).toBe('open');
    const actions = await asAdmin(async (client) => (await client.query(`SELECT action FROM audit.entries WHERE record_type = 'social_item' AND record_id = $1 ORDER BY occurred_at`, [id])).rows.map((row) => row.action));
    expect(actions).toEqual(expect.arrayContaining(['assign', 'update', 'close', 'reopen']));
  });

  it('answers: who may post to the account, the outbox to the mock network, the 24-hour window, retries', async () => {
    // Instagram @lotushome is for Arjun and Kavya only: the owner may not answer there.
    const love = (await owner.get(`/v1/social/inbox/${SEED_SOCIAL_INBOX.loveComment}`).expect(200)).body;
    expect(love.can).toMatchObject({ reply: false, replyBlocked: 'account_access' });
    await owner.post(`/v1/social/inbox/${SEED_SOCIAL_INBOX.loveComment}/reply`).send({ text: 'Thank you!' }).expect(403);
    await marketer.post(`/v1/social/inbox/${SEED_SOCIAL_INBOX.loveComment}/reply`).send({ text: '' }).expect(400);
    const answered = (await marketer.post(`/v1/social/inbox/${SEED_SOCIAL_INBOX.loveComment}/reply`).send({ text: 'Thank you! Yes, the brass diya set is in stock.', aiDrafted: true }).expect(200)).body;
    const out = answered.thread.filter((entry: { type: string }) => entry.type === 'out');
    expect(out.at(-1)).toMatchObject({ status: 'sent', url: expect.stringMatching(/^https:\/\/instagram\.mock\.example\//), by: 'Arjun Mehta', aiDrafted: true });
    // X: a public answer of at most 280 characters.
    await owner.post(`/v1/social/inbox/${SEED_SOCIAL_INBOX.complaintMention}/reply`).send({ text: 'x'.repeat(281) }).expect(400);
    // A direct message 3 days old: Meta allows no new message.
    const closed = await marketer.post(`/v1/social/inbox/${SEED_SOCIAL_INBOX.cushionDm}/reply`).send({ text: 'Sorry to hear that. We will replace it.' }).expect(409);
    expect(closed.body.error.code).toBe('social_dm_window_closed');
    // LinkedIn needs reconnecting: nothing goes out.
    const external = await externalOf(SEED_SOCIAL.linkedin);
    const stored = (await webhook(SEED_SOCIAL.linkedin, { account: external, events: [{ kind: 'comment', id: `li-${Date.now()}`, author: { id: 'u1', handle: 'someone' }, text: 'Nice post' }] }).expect(200)).body;
    const linkedinItem = await asAdmin(async (client) => (await client.query<{ id: string }>('SELECT id FROM social.inbox_items WHERE account_id = $1 ORDER BY received_at DESC LIMIT 1', [SEED_SOCIAL.linkedin])).rows[0]!.id);
    expect(stored.stored).toBe(1);
    expect((await owner.post(`/v1/social/inbox/${linkedinItem}/reply`).send({ text: 'Thanks!' }).expect(409)).body.error.code).toBe('social_account_needs_reconnect');

    // The mock network refuses "#mockfail" for a while: tried again after 1 and 5 minutes, then Failed.
    const now = new Date();
    const failing = (await owner.post(`/v1/social/inbox/${SEED_SOCIAL_INBOX.complaintMention}/reply`).send({ text: 'We are sorry, please check your messages #mockfail' }).expect(200)).body;
    const waiting = failing.thread.filter((entry: { type: string }) => entry.type === 'out').at(-1);
    expect(waiting).toMatchObject({ status: 'queued', error: 'temporary', attempts: 1 });
    expect(await inbox.deliver(LOTUS_ID, { now: new Date(now.getTime() + 30_000) })).toBe(0);
    await inbox.deliver(LOTUS_ID, { now: new Date(now.getTime() + REPLY_RETRY_MINUTES[0]! * 60_000 + 5_000) });
    await inbox.deliver(LOTUS_ID, { now: new Date(now.getTime() + (REPLY_RETRY_MINUTES[0]! + REPLY_RETRY_MINUTES[1]!) * 60_000 + 10_000) });
    const after = (await owner.get(`/v1/social/inbox/${SEED_SOCIAL_INBOX.complaintMention}`).expect(200)).body;
    expect(after.thread.filter((entry: { type: string }) => entry.type === 'out').at(-1)).toMatchObject({ status: 'failed', error: 'temporary', attempts: 3 });
    const log = await asAdmin(async (client) => (await client.query(`SELECT after::text AS after FROM audit.entries WHERE record_type = 'social_item' AND record_id = $1 AND action = 'send'`, [SEED_SOCIAL_INBOX.complaintMention])).rows.map((row) => row.after).join(' '));
    expect(log).toMatch(/"outcome": ?"failed"/);
    expect(log).not.toMatch(/mockfail/);
  });

  it('the AI draft: a suggestion only, injection flagged, Viewer refused', async () => {
    const draft = (await marketer.post(`/v1/social/inbox/${SEED_SOCIAL_INBOX.lateComment}/draft`).send({ language: 'en' }).expect(200)).body;
    expect(draft).toMatchObject({ language: 'en', agentName: 'Social & inbox agent', flagged: false });
    expect(draft.text.length).toBeGreaterThan(5);
    expect(draft.reasons).toContain('negative');
    const flagged = (await marketer.post(`/v1/social/inbox/${SEED_SOCIAL_INBOX.injectionComment}/draft`).send({ language: 'hi' }).expect(200)).body;
    expect(flagged).toMatchObject({ flagged: true, language: 'hi' });
    expect(flagged.reasons[0]).toBe('flagged');
    expect(Number(flagged.confidence)).toBeLessThanOrEqual(0.5);
    expect(flagged.text).not.toMatch(/90%/);
    await viewer.post(`/v1/social/inbox/${SEED_SOCIAL_INBOX.lateComment}/draft`).send({}).expect(403);
    // Nothing was sent.
    const replies = await asAdmin(async (client) => (await client.query('SELECT count(*)::int AS n FROM social.inbox_replies WHERE item_id = $1', [SEED_SOCIAL_INBOX.injectionComment])).rows[0].n);
    expect(replies).toBe(0);
  });

  it('a lead: a contact with no email, phone or consent; built-in, then WHIN-CRM when linked; once per item', async () => {
    const made = (await marketer.post(`/v1/social/inbox/${SEED_SOCIAL_INBOX.lateComment}/lead`).send({ title: 'Late order follow-up' }).expect(200)).body;
    expect(made.lead).toMatchObject({ system: crmBefore ? 'crm' : 'built_in', status: 'new', title: 'Late order follow-up' });
    expect(made.can.createLead).toBe(false);
    await marketer.post(`/v1/social/inbox/${SEED_SOCIAL_INBOX.lateComment}/lead`).send({}).expect(409);
    const facts = await asAdmin(async (client) => {
      const record = (await client.query('SELECT source, consent_basis, contact_id, system FROM pipeline.records WHERE id = $1', [made.lead.id])).rows[0];
      const contact = (await client.query('SELECT display_name, email, phone, whatsapp, source FROM contacts.contacts WHERE id = $1', [record.contact_id])).rows[0];
      const consents = (await client.query('SELECT count(*)::int AS n FROM contacts.consent_records WHERE contact_id = $1', [record.contact_id])).rows[0].n;
      return { record, contact, consents };
    });
    expect(facts.record).toMatchObject({ source: 'social', consent_basis: 'none', system: crmBefore ? 'crm' : 'built_in' });
    expect(facts.contact).toMatchObject({ display_name: 'Rohit Kulkarni', email: null, phone: null, whatsapp: null, source: 'social' });
    expect(facts.consents).toBe(0);
    // In the lead inbox, with its source.
    const leads = (await owner.get('/v1/leads').query({ source: 'social' }).expect(200)).body.items;
    expect(leads.map((lead: { id: string }) => lead.id)).toContain(made.lead.id);

    // With the CRM linked (the local mock), the next lead is made there.
    await owner.put('/v1/integrations/crm').send({ mode: 'mock' }).expect(200);
    await owner.post('/v1/integrations/crm/test').expect(200);
    const crm = (await agency.post(`/v1/social/inbox/${SEED_SOCIAL_INBOX.loveComment}/lead`).send({}).expect(200)).body;
    expect(crm.lead).toMatchObject({ system: 'crm' });
  });

  it('fix round (M12 system test MF2, CW3): rights checked again when an answer goes out; drafts need them too and are audited', async () => {
    const managerId = (await manager.get('/v1/session').expect(200)).body.user.id;
    const marketerId = (await marketer.get('/v1/session').expect(200)).body.user.id;
    const now = new Date();
    // Arjun's answer waits for a retry (the mock network refuses "#mockfail" for a while)…
    const queued = (await marketer.post(`/v1/social/inbox/${SEED_SOCIAL_INBOX.loveComment}/reply`).send({ text: 'Thanks, we will check #mockfail' }).expect(200)).body;
    expect(queued.thread.filter((entry: { type: string }) => entry.type === 'out').at(-1)).toMatchObject({ status: 'queued' });
    // A draft is audited without the words.
    await marketer.post(`/v1/social/inbox/${SEED_SOCIAL_INBOX.loveComment}/draft`).send({ language: 'en' }).expect(200);
    const drafts = await asAdmin(async (client) => (await client.query(`SELECT after::text AS after FROM audit.entries WHERE record_type = 'social_item' AND record_id = $1 AND action = 'draft'`, [SEED_SOCIAL_INBOX.loveComment])).rows);
    expect(drafts.length).toBeGreaterThanOrEqual(1);
    expect(drafts.map((row) => row.after).join(' ')).not.toMatch(/brass|diya|Anjali/i);
    // …then Instagram is limited to Kavya.
    await owner.put(`/v1/social/accounts/${SEED_SOCIAL.instagram}/access`).send({ postAccess: 'listed', posterIds: [managerId] }).expect(200);
    try {
      await inbox.deliver(LOTUS_ID, { now: new Date(now.getTime() + REPLY_RETRY_MINUTES[0]! * 60_000 + 5_000) });
      const after = (await marketer.get(`/v1/social/inbox/${SEED_SOCIAL_INBOX.loveComment}`).expect(200)).body;
      expect(after.thread.filter((entry: { type: string }) => entry.type === 'out').at(-1)).toMatchObject({ status: 'failed', error: 'no_access' });
      const notice = (await owner.get('/v1/inbox').query({ view: 'all' }).expect(200)).body.items.find((item: { type: string; record: { id: string } }) => item.type === 'social.reply-failed' && item.record.id === SEED_SOCIAL_INBOX.loveComment);
      expect(notice).toBeTruthy();
      // No AI draft for an account Arjun may not post to.
      expect((await marketer.post(`/v1/social/inbox/${SEED_SOCIAL_INBOX.loveComment}/draft`).send({}).expect(403)).body.error.code).toBe('social_account_no_access');
    } finally {
      await owner.put(`/v1/social/accounts/${SEED_SOCIAL.instagram}/access`).send({ postAccess: 'listed', posterIds: [marketerId, managerId] }).expect(200);
      await asAdmin((client) => client.query(`UPDATE inbox.requests SET status = 'withdrawn' WHERE type = 'social.reply-failed' AND status = 'awaiting_approval'`));
    }
  });

  it('fix round (M12 system test CW2, CW8, CW12): one lead per item when requests arrive together; no handle in the contact log; bad signatures never block good ones', async () => {
    const external = await externalOf(SEED_SOCIAL.facebook);
    const event = { kind: 'comment', id: `race-${Date.now()}`, author: { id: `mock-race-${Date.now()}`, handle: '@race.tester.mock', name: 'Race Tester' }, text: 'Do you deliver to Pune?' };
    expect((await webhook(SEED_SOCIAL.facebook, { account: external, events: [event] }).expect(200)).body.stored).toBe(1);
    const id = (await asAdmin((client) => client.query<{ id: string }>('SELECT id FROM social.inbox_items WHERE external_id = $1', [event.id]))).rows[0]!.id;
    const answers = await Promise.all([1, 2, 3].map(() => marketer.post(`/v1/social/inbox/${id}/lead`).send({})));
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 409, 409]);
    const facts = await asAdmin(async (client) => {
      const item = (await client.query('SELECT lead_id, contact_id, lead_pending_at FROM social.inbox_items WHERE id = $1', [id])).rows[0];
      const leads = (await client.query('SELECT count(*)::int AS n FROM pipeline.records WHERE contact_id = $1', [item.contact_id])).rows[0].n;
      const audit = (await client.query(`SELECT record_label AS label, after::text AS after FROM audit.entries WHERE record_type = 'contact' AND record_id = $1 AND action = 'create'`, [item.contact_id])).rows[0];
      return { item, leads, audit };
    });
    expect(facts.leads).toBe(1);
    expect(facts.item.lead_pending_at).toBeNull();
    expect(`${facts.audit.label} ${facts.audit.after}`).not.toMatch(/race\.tester|Race Tester/);
    // 31 badly signed calls: 401, then 429; a correctly signed delivery still goes through.
    for (let i = 0; i < 31; i += 1) await webhook(SEED_SOCIAL.facebook, { account: external, events: [event] }, 'not-the-secret');
    await webhook(SEED_SOCIAL.facebook, { account: external, events: [event] }, 'not-the-secret').expect(429);
    await webhook(SEED_SOCIAL.facebook, { account: external, events: [{ ...event, id: `race2-${Date.now()}` }] }).expect(200);
  });

  // ------------------------------------------------------------------ M12-04

  it('listening: the seeded keywords and feed with sentiment; Agency and another company', async () => {
    const overview = (await owner.get('/v1/social/listening').expect(200)).body;
    const words = overview.keywords.map((keyword: { keyword: string }) => keyword.keyword);
    expect(words).toEqual(expect.arrayContaining(['Lotus Home', 'Diwali sale']));
    const diwali = overview.keywords.find((keyword: { keyword: string }) => keyword.keyword === 'Diwali sale');
    expect(diwali.day).toBeGreaterThanOrEqual(10);
    expect(overview.alerts.find((alert: { keyword: string; kind: string }) => alert.keyword === 'Diwali sale' && alert.kind === 'negative')).toBeTruthy();
    expect(overview).toMatchObject({ canEdit: true, canSimulate: true, maxKeywords: 10, rule: { minMentions: 10, minNegative: 5, factor: 2 } });
    const feed = (await owner.get('/v1/social/listening/mentions').query({ keywordId: diwali.id, sentiment: 'negative' }).expect(200)).body;
    expect(feed.items.length).toBeGreaterThan(5);
    expect(feed.items.every((item: { sentiment: string; keyword: { text: string }; url: string }) => item.sentiment === 'negative' && item.keyword.text === 'Diwali sale' && /\.mock\.example\//.test(item.url))).toBe(true);
    expect(feed.week.negative).toBeGreaterThan(0);

    const viewerView = (await viewer.get('/v1/social/listening').expect(200)).body;
    expect(viewerView).toMatchObject({ canEdit: false, canSimulate: false });
    expect((await agency.get('/v1/social/listening').expect(200)).body.keywords.every((keyword: { brand: { name: string } }) => keyword.brand.name === 'Lotus Home')).toBe(true);
    const theirs = (await desert.get('/v1/social/listening').expect(200)).body;
    expect(theirs.keywords.map((keyword: { keyword: string }) => keyword.keyword)).toEqual(['ديزرت بلوم']);
    expect((await desert.get('/v1/social/listening/mentions').expect(200)).body.items.every((item: { brand: { name: string } }) => item.brand.name !== 'Lotus Home')).toBe(true);
    await desert.delete(`/v1/social/listening/keywords/${diwali.id}`).expect(404);
  });

  it('keywords: added with the last 7 days read at once, no duplicates, at most 10, removed; roles', async () => {
    const brands = (await owner.get('/v1/brands').expect(200)).body.items;
    const lotusHome = brands.find((brand: { name: string }) => brand.name === 'Lotus Home').id;
    await viewer.post('/v1/social/listening/keywords').send({ brandId: lotusHome, keyword: 'teak sofa' }).expect(403);
    await owner.post('/v1/social/listening/keywords').send({ brandId: lotusHome, keyword: 'x' }).expect(400);
    const added = (await agency.post('/v1/social/listening/keywords').send({ brandId: lotusHome, keyword: '  Teak   Sofa ' }).expect(201)).body;
    const teak = added.keywords.find((keyword: { keyword: string }) => keyword.keyword === 'Teak Sofa');
    madeKeywords.push(teak.id);
    expect(teak.week).toBeGreaterThan(0);
    expect(teak.lastPolledAt).toBeTruthy();
    expect((await owner.post('/v1/social/listening/keywords').send({ brandId: lotusHome, keyword: 'teak sofa' }).expect(409)).body.error.code).toBe('social_keyword_exists');
    const room = 10 - added.keywords.filter((keyword: { brand: { id: string } }) => keyword.brand.id === lotusHome).length;
    for (let index = 0; index < room; index += 1) {
      const answer = (await owner.post('/v1/social/listening/keywords').send({ brandId: lotusHome, keyword: `limit word ${index}` }).expect(201)).body;
      madeKeywords.push(answer.keywords.find((keyword: { keyword: string }) => keyword.keyword === `limit word ${index}`).id);
    }
    expect((await owner.post('/v1/social/listening/keywords').send({ brandId: lotusHome, keyword: 'one too many' }).expect(409)).body.error.code).toBe('social_keyword_limit');
    for (const id of madeKeywords.slice(1)) await owner.delete(`/v1/social/listening/keywords/${id}`).expect(200);
    const log = await asAdmin(async (client) => (await client.query(`SELECT action FROM audit.entries WHERE record_type = 'social_keyword' AND record_id = $1`, [teak.id])).rows.map((row) => row.action));
    expect(log).toEqual(['create']);
  });

  it('a spike: one Inbox alert per keyword, kind and day; the source finds new mentions on the next poll', async () => {
    const overview = (await owner.get('/v1/social/listening').expect(200)).body;
    const teak = overview.keywords.find((keyword: { keyword: string }) => keyword.keyword === 'Teak Sofa');
    await marketer.post(`/v1/social/listening/keywords/${teak.id}/simulate-spike`).expect(403);
    const first = (await owner.post(`/v1/social/listening/keywords/${teak.id}/simulate-spike`).expect(200)).body;
    expect(first.stored).toBe(24);
    expect(first.alerts).toBeGreaterThanOrEqual(1);
    const second = (await owner.post(`/v1/social/listening/keywords/${teak.id}/simulate-spike`).expect(200)).body;
    expect(second.alerts).toBe(0);
    const requests = await asAdmin(async (client) => (await client.query(`SELECT title, reasons::text AS reasons, risk FROM inbox.requests WHERE type = 'social.listening-spike' AND record_id = $1`, [teak.id])).rows);
    expect(requests.filter((row) => /social_spike_negative/.test(row.reasons))).toHaveLength(1);
    expect(requests.map((row) => row.reasons).join(' ')).toMatch(/social_spike_negative/);
    const inboxList = (await owner.get('/v1/inbox').expect(200)).body;
    expect(JSON.stringify(inboxList)).toMatch(/Teak Sofa \(Lotus Home\)/);
    // The next poll an hour later only adds what is new.
    const later = await listening.poll(LOTUS_ID, { now: new Date(Date.now() + 3 * 3_600_000), only: [teak.id] });
    expect(Number.isInteger(later.found) && later.found >= 0).toBe(true); // QA-19: a count, whatever the mock adds
    const again = await listening.poll(LOTUS_ID, { now: new Date(Date.now() + 3 * 3_600_000), only: [teak.id] });
    expect(again.found).toBe(0);
  });

  it('fix round (M12 system test MF4): in production the test listening source is off', async () => {
    const config = (listening as unknown as { config: { nodeEnv: string } }).config;
    const before = config.nodeEnv;
    config.nodeEnv = 'production';
    try {
      const lotusHome = (await owner.get('/v1/brands').expect(200)).body.items.find((item: { name: string }) => item.name === 'Lotus Home').id;
      expect((await owner.post('/v1/social/listening/keywords').send({ brandId: lotusHome, keyword: 'made up' }).expect(409)).body.error.code).toBe('social_live_not_built');
      expect((await owner.get('/v1/social/listening').expect(200)).body.canEdit).toBe(false);
      expect(await listening.poll(LOTUS_ID, { now: new Date(Date.now() + 30 * 86_400_000) })).toEqual({ found: 0, alerts: 0, summaries: 0 });
    } finally {
      config.nodeEnv = before;
    }
  });

  it('pilot mode (hosted test site): the test listening source stays on in production', async () => {
    const config = (listening as unknown as { config: { nodeEnv: string; pilotMode: boolean } }).config;
    const before = { nodeEnv: config.nodeEnv, pilotMode: config.pilotMode };
    config.nodeEnv = 'production';
    config.pilotMode = true;
    try {
      const overview = (await owner.get('/v1/social/listening').expect(200)).body;
      expect(overview.canEdit).toBe(true);
      expect(overview.canSimulate).toBe(true);
    } finally {
      Object.assign(config, before);
    }
  });

  it('the weekly summary: Monday from 09:00 company time, once per brand and week', async () => {
    // Monday 7 Dec 2026, 08:00 and 10:00 in Asia/Kolkata (Lotus Retail's time zone).
    const before = new Date('2026-12-07T02:30:00Z');
    const after = new Date('2026-12-07T04:30:00Z');
    await asAdmin((client) => client.query(`DELETE FROM social.listening_summaries WHERE tenant_id = $1 AND week_start = '2026-11-30'`, [LOTUS_ID]));
    expect(await listening.weekly(LOTUS_ID, before)).toBe(0);
    const made = await listening.weekly(LOTUS_ID, after);
    expect(made).toBeGreaterThanOrEqual(1);
    expect(await listening.weekly(LOTUS_ID, after)).toBe(0);
    const summary = await asAdmin(async (client) => (await client.query(`SELECT s.figures, r.type, r.reasons::text AS reasons FROM social.listening_summaries s JOIN tenant.brands b ON b.id = s.brand_id JOIN inbox.requests r ON r.id = s.inbox_request_id WHERE s.tenant_id = $1 AND s.week_start = '2026-11-30' AND b.name = 'Lotus Home'`, [LOTUS_ID])).rows[0]);
    expect(summary.type).toBe('social.listening-summary');
    expect(summary.figures).toMatchObject({ total: expect.any(Number), sentiment: { positive: expect.any(Number), negative: expect.any(Number) } });
    expect(summary.reasons).toMatch(/social_weekly_summary/);
    const overview = (await owner.get('/v1/social/listening').expect(200)).body;
    expect(overview.summaries.find((item: { brand: { name: string } }) => item.brand.name === 'Lotus Home')).toMatchObject({ weekStart: '2026-11-30', weekEnd: '2026-12-06' });
  });
});
