// M07-01 WhatsApp Business connection and M07-02 WhatsApp templates, through the API: the seeded
// numbers and their health, the mock embedded signup (several numbers per brand, a default, a
// disconnect), "Check now", webhook account updates (quality, display name, template status) once
// per event, replies kept for the inbox and the opt-out button withdrawing WhatsApp consent; M05
// templates submitted to Meta (opt-out button, samples, names, one per language), status synced by
// webhook and "Sync now", the AI category chip, the category lock, and sends taking Meta's status.
// Roles, brand scope and company isolation. Changes are made on Lotus Kids (no seeded numbers) and
// removed afterwards; Lotus Home's and Desert Bloom's seeded rows are only read.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED_MESSAGING, SEED_WABA, SEED_WHATSAPP_TEMPLATES } from '../../../scripts/seed-messaging.ts';
import { AGENCY, DESERT_OWNER, LOTUS_ID, LOTUS_MANAGER, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { resetAiLimits } from '../ai/ai-scope.js';
import { Database } from '../../database/database.js';
import { MessagingChannelsService } from './messaging-channels.service.js';
import { signedAccountUpdate, signedGenericEvent } from './providers/mock.js';

const unique = () => Math.random().toString(36).slice(2, 8);
const fakeMobile = () => `+9198${String(Math.floor(10_000_000 + Math.random() * 89_999_999))}`;

describe('WhatsApp numbers and templates (M07-01, M07-02)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let marketer: request.Agent;
  let manager: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  let desert: request.Agent;
  let home: string;
  let kids: string;
  const started = new Date();

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    manager = await signedIn(app, mailer, LOTUS_MANAGER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    desert = await signedIn(app, mailer, DESERT_OWNER);
    const brands = (await owner.get('/v1/brands').expect(200)).body.items as { id: string; name: string }[];
    home = brands.find((brand) => brand.name === 'Lotus Home')!.id;
    kids = brands.find((brand) => brand.name === 'Lotus Kids')!.id;
  });

  afterAll(async () => {
    // Leave the shared sample data as it was: everything made on Lotus Kids, and the messages this run sent.
    await asAdmin(async (client) => {
      const items = (await client.query<{ id: string }>(`SELECT id FROM content.items WHERE brand_id = $1 AND channel = 'whatsapp' AND created_at >= $2`, [kids, started])).rows.map((row) => row.id);
      await client.query('DELETE FROM messaging.whatsapp_template_submissions WHERE brand_id = $1', [kids]);
      await client.query('UPDATE content.items SET archived_at = now() WHERE id = ANY($1::uuid[])', [items]);
      await client.query('DELETE FROM messaging.inbound_messages WHERE brand_id = $1', [kids]);
      await client.query('DELETE FROM messaging.whatsapp_signups WHERE brand_id = $1', [kids]);
      await client.query('DELETE FROM messaging.whatsapp_numbers WHERE brand_id = $1', [kids]);
      await client.query('DELETE FROM messaging.messages WHERE created_at >= $1 AND tenant_id = $2', [started, LOTUS_ID]);
      await client.query(`DELETE FROM messaging.provider_configs WHERE brand_id = $1 AND channel = 'whatsapp'`, [kids]);
      await client.query(`DELETE FROM messaging.channel_settings WHERE brand_id = $1 AND channel = 'whatsapp'`, [kids]);
    });
    await resetAiLimits(app.get(Database).pool);
    await app.close();
  });

  const audits = (type: string, id: string) =>
    asAdmin(async (client) => (await client.query('SELECT action, actor_type, before, after FROM audit.entries WHERE record_type = $1 AND record_id = $2 ORDER BY occurred_at, seq', [type, id])).rows);

  /** Mock signup for Lotus Kids: start, then the code shown on this computer. */
  const connectKids = async (phone = fakeMobile(), displayName = 'Lotus Kids') => {
    const started = (await owner.post('/v1/messaging/whatsapp/signup').send({ brandId: kids, businessName: 'Lotus Retail Pvt Ltd', phone, displayName }).expect(201)).body;
    expect(started.devCode).toMatch(/^\d{6}$/);
    return (await owner.post(`/v1/messaging/whatsapp/signup/${started.signupId}/verify`).send({ code: started.devCode }).expect(200)).body;
  };

  // ------------------------------------------------------------ M07-01

  it('lists the seeded numbers with display name, quality, tier and health in status words, never a token', async () => {
    const { body } = await viewer.get('/v1/messaging/whatsapp/numbers').expect(200);
    const lotus = body.items.filter((item: { brand: { id: string } }) => item.brand.id === home);
    expect(lotus.map((item: { displayPhone: string }) => item.displayPhone)).toEqual(['+912255550100', '+912255550101']);
    expect(lotus[0]).toMatchObject({ id: SEED_MESSAGING.lotusNumber, displayName: 'Lotus Home', displayNameStatus: 'approved', quality: 'GREEN', messagingLimit: 'TIER_10K', isDefault: true, status: 'connected', wabaId: SEED_WABA.lotus, health: { state: 'healthy', issues: [], token: 'valid' } });
    expect(lotus[1]).toMatchObject({ quality: 'YELLOW', isDefault: false, health: { state: 'attention', issues: ['quality_medium'] } });
    expect(JSON.stringify(body)).not.toMatch(/token_encrypted|mock_seed_token/);
    expect(body.liveSignup).toBe(false);
    // Agency: only Lotus Home; Desert Bloom sees only its own.
    const agencyView = (await agency.get('/v1/messaging/whatsapp/numbers').expect(200)).body.items;
    expect(new Set(agencyView.map((item: { brand: { name: string } }) => item.brand.name))).toEqual(new Set(['Lotus Home']));
    const desertView = (await desert.get('/v1/messaging/whatsapp/numbers').expect(200)).body.items;
    expect(desertView).toEqual([expect.objectContaining({ id: SEED_MESSAGING.desertNumber, displayPhone: '+97145550100', quality: 'GREEN' })]);
  });

  it('connects several numbers to a brand with the mock embedded signup: wrong code, tries, default, sender', async () => {
    const phone = fakeMobile();
    // Viewers and marketers cannot connect; the agency never reaches Lotus Kids.
    await viewer.post('/v1/messaging/whatsapp/signup').send({ brandId: kids, businessName: 'X', phone, displayName: 'X' }).expect(403);
    await marketer.post('/v1/messaging/whatsapp/signup').send({ brandId: kids, businessName: 'X', phone, displayName: 'X' }).expect(403);
    const missing = (await owner.post('/v1/messaging/whatsapp/signup').send({ brandId: kids, phone: '12' }).expect(400)).body.error.fields.map((field: { field: string; code: string }) => `${field.field}:${field.code}`);
    expect(missing).toEqual(expect.arrayContaining(['businessName:field_required', 'displayName:field_required', 'phone:phone_invalid']));
    // A number already connected anywhere in the company is refused.
    await owner.post('/v1/messaging/whatsapp/signup').send({ brandId: kids, businessName: 'Lotus', phone: '+912255550100', displayName: 'Copy' }).expect(409);

    const start = (await owner.post('/v1/messaging/whatsapp/signup').send({ brandId: kids, businessName: 'Lotus Retail Pvt Ltd', phone, displayName: 'Lotus Kids' }).expect(201)).body;
    const wrong = start.devCode === '000000' ? '111111' : '000000';
    const refused = await owner.post(`/v1/messaging/whatsapp/signup/${start.signupId}/verify`).send({ code: wrong }).expect(422);
    expect(refused.body.error.code).toBe('whatsapp_signup_code_invalid');
    // Another person cannot finish someone else's signup (it is not theirs to see).
    await manager.post(`/v1/messaging/whatsapp/signup/${start.signupId}/verify`).send({ code: start.devCode }).expect(404);
    const first = (await owner.post(`/v1/messaging/whatsapp/signup/${start.signupId}/verify`).send({ code: start.devCode }).expect(200)).body;
    expect(first).toMatchObject({ brand: { id: kids }, displayPhone: phone, displayName: 'Lotus Kids', displayNameStatus: 'pending_review', quality: 'GREEN', isDefault: true, mode: 'mock', health: { state: 'attention', token: 'valid' } });
    expect(first.health.issues).toEqual(expect.arrayContaining(['name_in_review', 'no_webhook']));
    expect(first.tokenLast4).toMatch(/^.{4}$/);
    // Used once: the same code again is refused.
    await owner.post(`/v1/messaging/whatsapp/signup/${start.signupId}/verify`).send({ code: start.devCode }).expect(409);
    // The brand got a mock WhatsApp set-up and the number as its sender.
    const channel = (await owner.get(`/v1/messaging/channels/${kids}`).expect(200)).body.whatsapp;
    expect(channel.sender).toEqual({ displayNumber: phone });
    expect(channel.primary).toMatchObject({ provider: 'mock', mode: 'mock' });

    // A second number: not the default until made so.
    const second = await connectKids();
    expect(second.isDefault).toBe(false);
    await viewer.post(`/v1/messaging/whatsapp/numbers/${second.id}/default`).expect(403);
    const made = (await owner.post(`/v1/messaging/whatsapp/numbers/${second.id}/default`).expect(200)).body;
    expect(made.isDefault).toBe(true);
    const list = (await owner.get('/v1/messaging/whatsapp/numbers').expect(200)).body.items.filter((item: { brand: { id: string } }) => item.brand.id === kids);
    expect(list.filter((item: { isDefault: boolean }) => item.isDefault).map((item: { id: string }) => item.id)).toEqual([second.id]);
    expect((await owner.get(`/v1/messaging/channels/${kids}`).expect(200)).body.whatsapp.sender).toEqual({ displayNumber: second.displayPhone });

    // Disconnect the default: the other takes over; the token is forgotten; check now is refused.
    const off = (await owner.post(`/v1/messaging/whatsapp/numbers/${second.id}/disconnect`).expect(200)).body;
    expect(off).toMatchObject({ status: 'disconnected', isDefault: false, health: { state: 'failing', issues: ['disconnected'] } });
    expect((await owner.get(`/v1/messaging/channels/${kids}`).expect(200)).body.whatsapp.sender).toEqual({ displayNumber: phone });
    await owner.post(`/v1/messaging/whatsapp/numbers/${second.id}/check`).expect(409);
    const stored = await asAdmin(async (client) => (await client.query('SELECT token_encrypted FROM messaging.whatsapp_numbers WHERE id = $1', [second.id])).rows[0]);
    expect(stored.token_encrypted).toBeNull();

    expect((await audits('whatsapp_number', first.id))[0]).toMatchObject({ action: 'create', after: { mode: 'mock', displayPhone: phone, default: true } });
    expect((await audits('whatsapp_number', second.id)).map((entry: { action: string }) => entry.action)).toEqual(['create', 'update', 'update']);
  });

  it('the live embedded signup is refused while live calls are off (never called in tests)', async () => {
    const answer = await owner.post('/v1/messaging/whatsapp/signup/live').send({ brandId: kids, code: 'AQB123', wabaId: '1', phoneNumberId: '2' }).expect(409);
    expect(answer.body.error.code).toBe('messaging_live_off');
  });

  it('Check now; quality and display-name webhooks change the health; each event applies once; agency and other companies are kept out', async () => {
    const number = await connectKids();
    const checked = (await owner.post(`/v1/messaging/whatsapp/numbers/${number.id}/check`).expect(200)).body;
    expect(checked.health).toMatchObject({ token: 'valid', lastCheckedAt: expect.any(String) });
    expect((await audits('whatsapp_number', number.id)).at(-1)).toMatchObject({ action: 'check', after: { credentials: 'valid', result: 'ok' } });

    const red = (await owner.post(`/v1/messaging/whatsapp/numbers/${number.id}/simulate`).send({ kind: 'quality', quality: 'RED', limit: 'TIER_1K' }).expect(200)).body;
    expect(red).toMatchObject({ quality: 'RED', messagingLimit: 'TIER_1K', health: { state: 'failing', lastWebhookAt: expect.any(String) } });
    expect(red.health.issues).toContain('quality_low');
    const named = (await owner.post(`/v1/messaging/whatsapp/numbers/${number.id}/simulate`).send({ kind: 'name', nameStatus: 'approved' }).expect(200)).body;
    expect(named.displayNameStatus).toBe('approved');
    const audit = (await audits('whatsapp_number', number.id)).filter((entry: { actor_type: string }) => entry.actor_type === 'system');
    expect(audit[0]).toMatchObject({ before: { quality: 'GREEN' }, after: { quality: 'RED' } });

    // The same signed event twice: stored and applied once.
    const config = (await owner.get(`/v1/messaging/channels/${kids}`).expect(200)).body.whatsapp.primary;
    const row = await asAdmin(async (client) => (await client.query('SELECT * FROM messaging.provider_configs WHERE id = $1', [config.id])).rows[0]);
    const secret = app.get(MessagingChannelsService).keysOf(row).sharedSecret!;
    const replay = signedAccountUpdate(secret, { eventId: `evt_${unique()}`, kind: 'quality', wabaId: number.wabaId, phone: number.displayPhone, phoneNumberId: number.phoneNumberId, quality: 'GREEN', limit: null }, config.webhookUrl);
    const post = () => request(app.getHttpServer()).post(`/v1/messaging/webhooks/${config.id}`).set(replay.headers).send(replay.rawBody);
    expect((await post().expect(200)).body).toMatchObject({ accountUpdates: 1 });
    expect((await post().expect(200)).body.accountUpdates).toBe(0);
    expect((await owner.get('/v1/messaging/whatsapp/numbers').expect(200)).body.items.find((item: { id: string }) => item.id === number.id).quality).toBe('GREEN');
    // A changed body fails the signature.
    await request(app.getHttpServer()).post(`/v1/messaging/webhooks/${config.id}`).set(replay.headers).send(`${replay.rawBody} `).expect(401);

    await agency.post(`/v1/messaging/whatsapp/numbers/${number.id}/check`).expect(403);
    await desert.post(`/v1/messaging/whatsapp/numbers/${number.id}/check`).expect(404);
    await desert.post(`/v1/messaging/whatsapp/numbers/${SEED_MESSAGING.lotusNumber}/default`).expect(404);
  });

  it('replies are kept for the inbox (text, button, media); the opt-out button withdraws WhatsApp consent', async () => {
    const phone = fakeMobile();
    const person = (await owner.post('/v1/contacts').send({ firstName: 'Opt', lastName: unique(), phone, whatsapp: phone, brandIds: [kids], language: 'en' }).expect(201)).body;
    await owner.post(`/v1/contacts/${person.id}/consent`).send({ purpose: 'whatsapp', status: 'given' }).expect(201);
    await owner.post(`/v1/messaging/channels/${kids}/whatsapp/simulate`).send({ type: 'reply', phone, text: 'Is the blue kurta in stock?' }).expect(200);
    await owner.post(`/v1/messaging/channels/${kids}/whatsapp/simulate`).send({ type: 'media', phone }).expect(200);
    const stop = (await owner.post(`/v1/messaging/channels/${kids}/whatsapp/simulate`).send({ type: 'button', phone }).expect(200)).body;
    expect(stop).toMatchObject({ type: 'inbound', stored: 1, optedOut: 1 });
    expect((await owner.get(`/v1/contacts/${person.id}`).expect(200)).body.consents.whatsapp).toBe('withdrawn');

    const replies = (await owner.get(`/v1/messaging/channels/${kids}/whatsapp/replies`).expect(200)).body.items.filter((item: { contactId: string }) => item.contactId === person.id);
    expect(replies.map((item: { kind: string }) => item.kind)).toEqual(['button', 'media', 'text']);
    expect(replies[0]).toMatchObject({ keyword: 'stop', text: 'Stop promotions', from: phone });
    expect(replies[1]).toMatchObject({ mediaType: 'image' });
    expect(replies[2].text).toBe('Is the blue kurta in stock?');
    // Viewers see that replies came, never the words or the number.
    const seen = (await viewer.get(`/v1/messaging/channels/${kids}/whatsapp/replies`).expect(200)).body.items;
    expect(seen.every((item: { text: string | null; from: string }) => item.text === null && item.from.includes('•'))).toBe(true);
  });

  // ------------------------------------------------------------ M07-02

  const kidsTemplate = async (extra: Record<string, unknown> = {}) =>
    (
      await marketer
        .post('/v1/templates')
        .send({
          brandId: kids,
          name: `Kids WhatsApp ${unique()}`,
          channel: 'whatsapp',
          language: 'en',
          whatsappCategory: 'marketing',
          body: { header: 'Hello {{first_name}}', body: 'Our winter kidswear sale is on: 20% off with code {{offer_code}} until {{offer_end_date}}. See you soon!', footer: 'Reply Stop offers to opt out', buttons: [{ type: 'quick_reply', text: 'Stop offers' }] },
          ...extra,
        })
        .expect(201)
    ).body;
  const approve = async (id: string) => {
    await marketer.post(`/v1/templates/${id}/submit`).expect(200);
    const requestId = (await asAdmin((client) => client.query(`SELECT inbox_request_id FROM content.item_versions WHERE item_id = $1 ORDER BY version DESC LIMIT 1`, [id]))).rows[0].inbox_request_id as string;
    await manager.post(`/v1/inbox/${requestId}/approve`).send({}).expect(200);
  };

  it('seeded templates at Meta: approved with the opt-out button, pending, rejected with the reason; Desert Bloom’s Arabic one', async () => {
    const diwali = (await viewer.get(`/v1/templates/${SEED_WHATSAPP_TEMPLATES.lotusDiwali}/whatsapp`).expect(200)).body;
    expect(diwali).toMatchObject({ category: 'marketing', categoryLocked: true, hasOptOutButton: true, number: { displayPhone: '+912255550100' }, can: { submit: false, sync: false } });
    expect(diwali.submissions).toEqual([expect.objectContaining({ metaName: 'diwali_whatsapp_greeting_en', language: 'en', status: 'approved', hasOptOutButton: true })]);
    const reminder = (await marketer.get(`/v1/templates/${SEED_WHATSAPP_TEMPLATES.lotusReminder}/whatsapp`).expect(200)).body;
    expect(reminder.submissions[0]).toMatchObject({ status: 'rejected', reason: expect.stringContaining('INCORRECT_CATEGORY') });
    expect((await marketer.get(`/v1/templates/${SEED_WHATSAPP_TEMPLATES.lotusShipped}/whatsapp`).expect(200)).body.submissions[0]).toMatchObject({ status: 'pending', category: 'utility' });
    const eid = (await desert.get(`/v1/templates/${SEED_WHATSAPP_TEMPLATES.desertEid}/whatsapp`).expect(200)).body;
    expect(eid.submissions[0]).toMatchObject({ language: 'ar', status: 'approved', metaName: 'eid_greeting_ar' });
    await desert.get(`/v1/templates/${SEED_WHATSAPP_TEMPLATES.lotusDiwali}/whatsapp`).expect(404);
    // The template itself carries Meta's category.
    expect((await viewer.get(`/v1/templates/${SEED_WHATSAPP_TEMPLATES.lotusShipped}`).expect(200)).body).toMatchObject({ whatsappCategory: 'utility', category: 'transactional' });
  });

  it('AI suggests the Meta category (an AI chip, nothing saved); the category follows the person and locks once approved', async () => {
    await resetAiLimits(app.get(Database).pool);
    const created = await kidsTemplate({ whatsappCategory: 'utility' });
    expect(created).toMatchObject({ whatsappCategory: 'utility', category: 'transactional' });
    await viewer.post(`/v1/templates/${created.id}/whatsapp/category-suggestion`).expect(403);
    const suggestion = (await marketer.post(`/v1/templates/${created.id}/whatsapp/category-suggestion`).expect(200)).body;
    expect(suggestion).toMatchObject({ category: 'marketing', current: 'utility', agentName: 'Content agent' });
    expect(suggestion.reasons).toEqual(['offer_words', 'opt_out_button']);
    expect(Number(suggestion.confidence)).toBeGreaterThanOrEqual(0.85);
    // Nothing changed until the person accepts it (a normal save, a new Draft version).
    expect((await marketer.get(`/v1/templates/${created.id}`).expect(200)).body.whatsappCategory).toBe('utility');
    const accepted = (await marketer.put(`/v1/templates/${created.id}`).send({ whatsappCategory: 'marketing' }).expect(200)).body;
    expect(accepted).toMatchObject({ whatsappCategory: 'marketing', category: 'promotional', version: 2 });
    await approve(created.id);
    const locked = await marketer.put(`/v1/templates/${created.id}`).send({ whatsappCategory: 'utility' }).expect(409);
    expect(locked.body.error.code).toBe('template_category_locked');
    expect((await marketer.post(`/v1/templates/${created.id}/whatsapp/category-suggestion`).expect(409)).body.error.code).toBe('template_category_locked');
    await marketer.put(`/v1/templates/${created.id}`).send({ whatsappCategory: 'promo' }).expect(400);
  });

  it('submits an approved version to Meta: the opt-out button is required for marketing, samples are required, one per language; status by webhook and Sync now', async () => {
    // No button → refused before anything goes to Meta.
    const noButton = await kidsTemplate({ body: { body: 'Winter sale: 20% off with code {{offer_code}}. See you soon!', buttons: [{ type: 'url', text: 'Shop', url: 'https://lotus-kids.example/shop' }] } });
    await approve(noButton.id);
    expect((await marketer.get(`/v1/templates/${noButton.id}/whatsapp`).expect(200)).body).toMatchObject({ needsOptOutButton: true, can: { submit: false } });
    expect((await marketer.post(`/v1/templates/${noButton.id}/whatsapp/submit`).send({}).expect(409)).body.error.code).toBe('whatsapp_template_opt_out_required');

    const created = await kidsTemplate({
      body: {
        header: 'Hello {{first_name}}',
        body: 'Our winter kidswear sale is on: 20% off with code {{offer_code}} until {{offer_end_date}}. See you soon!',
        buttons: [
          { type: 'url', text: 'Shop now', url: 'https://lotus-kids.example/shop' },
          { type: 'phone', text: 'Call the store', phone: '+912255550199' },
          { type: 'quick_reply', text: 'Stop promotions' },
        ],
      },
    });
    // Not approved yet: refused.
    expect((await marketer.post(`/v1/templates/${created.id}/whatsapp/submit`).send({}).expect(409)).body.error.code).toBe('whatsapp_template_not_approved');
    await approve(created.id);
    const before = (await marketer.get(`/v1/templates/${created.id}/whatsapp`).expect(200)).body;
    expect(before).toMatchObject({ approvedVersion: 1, can: { submit: true }, hasOptOutButton: true });
    expect(before.samples).toEqual([
      { variable: 'first_name', value: 'Sam' },
      { variable: 'offer_code', value: 'FEST20' },
      { variable: 'offer_end_date', value: '15 December' },
    ]);
    await viewer.post(`/v1/templates/${created.id}/whatsapp/submit`).send({}).expect(403);
    // Every variable needs a sample value.
    const empty = await marketer.post(`/v1/templates/${created.id}/whatsapp/submit`).send({ samples: { offer_code: '' } }).expect(400);
    expect(empty.body.error.fields).toEqual([{ field: 'samples.offer_code', code: 'field_required', message: expect.any(String) }]);
    await marketer.post(`/v1/templates/${created.id}/whatsapp/submit`).send({ metaName: 'Not Valid!' }).expect(400);

    const metaName = `kids_winter_${unique()}`;
    const submitted = (await marketer.post(`/v1/templates/${created.id}/whatsapp/submit`).send({ metaName, samples: { first_name: 'Aarav' } }).expect(200)).body;
    const [submission] = submitted.submissions;
    expect(submission).toMatchObject({ metaName, language: 'en', category: 'marketing', status: 'pending', version: 1, mode: 'mock', metaTemplateId: expect.stringMatching(/^mock-tpl-/), hasOptOutButton: true });
    expect(submitted.can.submit).toBe(false);
    const stored = await asAdmin(async (client) => (await client.query('SELECT components FROM messaging.whatsapp_template_submissions WHERE id = $1', [submission.id])).rows[0].components);
    expect(stored).toEqual([
      { type: 'HEADER', format: 'TEXT', text: 'Hello {{1}}', example: { header_text: ['Aarav'] } },
      { type: 'BODY', text: 'Our winter kidswear sale is on: 20% off with code {{1}} until {{2}}. See you soon!', example: { body_text: [['FEST20', '15 December']] } },
      { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'Shop now', url: 'https://lotus-kids.example/shop' }, { type: 'PHONE_NUMBER', text: 'Call the store', phone_number: '+912255550199' }, { type: 'QUICK_REPLY', text: 'Stop promotions' }] },
    ]);
    // Waiting at Meta in this language: a second submission is refused.
    expect((await marketer.post(`/v1/templates/${created.id}/whatsapp/submit`).send({}).expect(409)).body.error.code).toBe('whatsapp_template_in_review');

    // Meta rejects (the mock, by signed webhook): the reason is shown; the agency cannot simulate Lotus Kids.
    await agency.post(`/v1/messaging/whatsapp/templates/${submission.id}/simulate`).send({ decision: 'rejected' }).expect(404);
    const rejected = (await marketer.post(`/v1/messaging/whatsapp/templates/${submission.id}/simulate`).send({ decision: 'rejected', reason: 'INVALID_FORMAT' }).expect(200)).body;
    expect(rejected.submissions[0]).toMatchObject({ status: 'rejected', reason: 'INVALID_FORMAT' });
    expect(rejected.can.submit).toBe(true);
    // Submitted again under the same name (Meta allows a rejected one to be edited), then approved.
    const again = (await marketer.post(`/v1/templates/${created.id}/whatsapp/submit`).send({}).expect(200)).body;
    expect(again.submissions).toHaveLength(1);
    expect(again.submissions[0]).toMatchObject({ id: submission.id, metaName, status: 'pending', reason: null });
    await marketer.post(`/v1/messaging/whatsapp/templates/${submission.id}/simulate`).send({ decision: 'approved' }).expect(200);
    // "Sync now" reads Meta's list (the mock keeps it on this computer): a pause shows up.
    await asAdmin((client) => client.query(`UPDATE messaging.whatsapp_template_submissions SET status = 'approved' WHERE id = $1`, [submission.id]));
    const { MOCK_META_TEMPLATES } = await import('./providers/mock.js');
    MOCK_META_TEMPLATES.get(submitted.submissions[0].metaTemplateId)!.status = 'paused';
    MOCK_META_TEMPLATES.get(submitted.submissions[0].metaTemplateId)!.reason = 'Low quality';
    const synced = (await marketer.post(`/v1/templates/${created.id}/whatsapp/sync`).expect(200)).body;
    expect(synced.changed).toBe(1);
    expect(synced.whatsapp.submissions[0]).toMatchObject({ status: 'paused', reason: 'Low quality', lastSyncedAt: expect.any(String) });
    expect((await marketer.post(`/v1/templates/${created.id}/whatsapp/sync`).expect(200)).body.changed).toBe(0);

    const trail = await audits('whatsapp_template', submission.id);
    expect(trail.map((entry: { action: string; actor_type: string }) => `${entry.action}:${entry.actor_type}`)).toEqual(['submit:user', 'update:system', 'submit:user', 'update:system', 'update:system']);
  });

  it('a media header must be an asset of the brand; a brand without a number cannot submit', async () => {
    const asset = await asAdmin(async (client) => (await client.query<{ id: string }>(`SELECT id FROM content.assets WHERE tenant_id = $1 AND kind = 'image' AND status = 'active' AND brand_id IS NULL LIMIT 1`, [LOTUS_ID])).rows[0]);
    const created = await kidsTemplate({ body: { body: 'New winter collection: 20% off with code {{offer_code}}. See you soon!', headerMedia: { type: 'video', assetId: asset?.id ?? '00000000-0000-4000-8000-000000000001' }, buttons: [{ type: 'quick_reply', text: 'Stop offers' }] } });
    await approve(created.id);
    expect((await marketer.post(`/v1/templates/${created.id}/whatsapp/submit`).send({}).expect(409)).body.error.code).toBe('whatsapp_template_media_invalid');
    // Desert Bloom has a number; a Lotus Home template can't be submitted by Desert Bloom at all.
    await desert.post(`/v1/templates/${created.id}/whatsapp/submit`).send({}).expect(404);
  });

  it('sends take Meta’s status in that language: approved passes the template check; pending, rejected and unknown names are blocked', async () => {
    const send = async (name: string, language = 'en') =>
      (await marketer.post(`/v1/messaging/channels/${home}/whatsapp/test-send`).send({ phone: fakeMobile(), category: 'marketing', template: { name, language, status: 'approved' } }).expect(200)).body;
    const codes = (result: { compliance: { reasons: { code: string }[] } }) => result.compliance.reasons.map((reason) => reason.code);
    expect(codes(await send('diwali_whatsapp_greeting_en'))).not.toContain('template_not_approved');
    expect(codes(await send('diwali_whatsapp_greeting_en', 'hi'))).toContain('template_not_approved');
    expect(codes(await send('order_shipped_en'))).toContain('template_not_approved');
    expect(codes(await send('payment_reminder_en'))).toContain('template_not_approved');
    expect(codes(await send('never_submitted'))).toContain('template_not_approved');
    const picker = (await viewer.get(`/v1/messaging/whatsapp/templates?brandId=${home}`).expect(200)).body.items;
    expect(picker.map((item: { metaName: string }) => item.metaName)).toEqual(expect.arrayContaining(['diwali_whatsapp_greeting_en', 'order_shipped_en', 'payment_reminder_en']));
    await desert.get(`/v1/messaging/whatsapp/templates?brandId=${home}`).expect(404);
  });
});
