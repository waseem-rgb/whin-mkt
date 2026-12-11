// M07-08: the Compliance guard through the API — consent, quiet hours, sender rules (India DLT,
// UAE AD-), template, opt-out text, DND / DNCR scrub; reasons in EN/AR/HI; the schedule-time
// summary; permissions and company isolation. The guard reads only: nothing here changes data.
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AGENCY, DESERT_OWNER, LOTUS_ID, LOTUS_MARKETER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { setUpApp } from '../../app-setup.js';
import { AppModule } from '../../app.module.js';
import { MAILER } from '../identity/mailer.js';
import { ComplianceGuardService, summarise } from './compliance-guard.service.js';
import { ALL_GUARD_MESSAGES } from './guard-messages.js';
import { DND_FRESH_HOURS, dndStatusOf, MockDndRegistry } from './dnd-registry.js';

/** Seeded sample contacts (scripts/seed-contacts.ts): Lotus = company "b", Desert Bloom = "a". */
const contact = (company: 'a' | 'b', n: number) => `c0c00000-0000-4000-8000-${company === 'a' ? '1' : '2'}${String(n).padStart(11, '0')}`;
const LOTUS_SMS_OK = contact('b', 10); // Lotus Home, SMS consent given, not on NCPR
const LOTUS_SMS_DND = contact('b', 22); // Lotus Home, SMS consent given, on the mock NCPR list
const LOTUS_SMS_UNKNOWN = contact('b', 16); // never checked against NCPR
const LOTUS_SMS_WITHDRAWN = contact('b', 1); // SMS consent withdrawn by STOP
const LOTUS_WHATSAPP = contact('b', 3); // Lotus Home, WhatsApp consent given
const DESERT_SMS_OK = contact('a', 4);
const DESERT_SMS_DNCR = contact('a', 10);
const LOTUS_VIP_LIST = '5e900000-0000-4000-8000-100000000010'; // static list, 6 members

const DLT = { smsSenderId: 'LOTUSH', dltEntityId: '1101000000000012345', dltHeaderId: '1105000000000067890', dltTemplateId: '1107000000000011111' };
const IN_DAY = '2027-01-12T11:00:00+05:30';
const IN_NIGHT = '2027-01-12T22:30:00+05:30';
const AE_DAY = '2027-01-12T10:00:00+04:00';
const AE_EVENING = '2027-01-12T19:00:00+04:00';
const UAE_OPT_OUT = 'Spring sale: 20% off at Desert Bloom. To stop, send B to 7726';

describe('Compliance guard (M07-08)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let marketer: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  let desert: request.Agent;

  beforeAll(async () => {
    await resetSignInLimits();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(MAILER).useValue(mailer).compile();
    app = setUpApp(moduleRef.createNestApplication({ logger: false, bodyParser: false }));
    await app.init();
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    desert = await signedIn(app, mailer, DESERT_OWNER);
  });
  afterAll(async () => {
    await app.close();
  });

  const check = (agent: request.Agent, body: Record<string, unknown>) => agent.post('/v1/compliance/check').send(body);
  const codes = (body: { reasons: { code: string; outcome: string }[] }) => body.reasons.map((reason) => `${reason.outcome}:${reason.code}`);

  it('India promotional SMS with DLT ids, consent, a clean NCPR scrub and inside 10:00–21:00 is allowed', async () => {
    const { body } = await check(marketer, { channel: 'sms', category: 'promotional', contactId: LOTUS_SMS_OK, sender: DLT, text: 'Diwali offer: 20% off', scheduledAt: IN_DAY }).expect(200);
    expect(body).toMatchObject({ decision: 'allow', reasons: [], pack: 'IN', stage: 'check', address: '+919820079190', dnd: { registry: 'NCPR', status: 'not_registered' } });
  });

  it('blocks outside the promotional window with the next opening, in English, Arabic and Hindi', async () => {
    const { body } = await check(marketer, { channel: 'sms', category: 'promotional', contactId: LOTUS_SMS_OK, sender: DLT, scheduledAt: IN_NIGHT }).expect(200);
    expect(body.decision).toBe('block');
    const reason = body.reasons.find((item: { code: string }) => item.code === 'outside_promotional_window');
    expect(reason).toMatchObject({ rule: 'in.sms.promo-window', outcome: 'block' });
    expect(reason.params.nextAllowedLocal).toMatch(/10:00$/);
    expect(reason.text.en).toMatch(/10:00/);
    expect(reason.text.ar).toMatch(/[؀-ۿ]/);
    expect(reason.text.hi).toMatch(/[ऀ-ॿ]/);
    expect(reason.message).toBe(reason.text.en);
  });

  it('blocks a number on India’s DND register, and one never checked (pack: unknown blocks)', async () => {
    const dnd = (await check(marketer, { channel: 'sms', category: 'promotional', contactId: LOTUS_SMS_DND, sender: DLT, scheduledAt: IN_DAY }).expect(200)).body;
    expect(codes(dnd)).toEqual(['block:dnd_registered']);
    expect(dnd.dnd).toEqual({ registry: 'NCPR', status: 'registered' });
    const unknown = (await check(marketer, { channel: 'sms', category: 'promotional', contactId: LOTUS_SMS_UNKNOWN, sender: DLT, scheduledAt: IN_DAY }).expect(200)).body;
    expect(codes(unknown)).toContain('block:dnd_status_unknown');
    // Transactional SMS may reach DND numbers (TRAI): no scrub at all.
    const transactional = (await check(marketer, { channel: 'sms', category: 'transactional', contactId: LOTUS_SMS_DND, sender: DLT, scheduledAt: IN_NIGHT }).expect(200)).body;
    expect(transactional).toMatchObject({ decision: 'allow', dnd: null });
  });

  it('blocks India SMS without DLT ids, with a template that is not approved, or with another DLT template id', async () => {
    const missing = (await check(marketer, { channel: 'sms', category: 'promotional', contactId: LOTUS_SMS_OK, sender: { smsSenderId: 'LOTUSH' }, scheduledAt: IN_DAY }).expect(200)).body;
    expect(codes(missing)).toEqual(['block:registration_ids_missing']);
    expect(missing.reasons[0].params.missing).toBe('dltEntityId, dltHeaderId, dltTemplateId');
    const pending = (await check(marketer, { channel: 'sms', category: 'promotional', contactId: LOTUS_SMS_OK, sender: DLT, template: { status: 'pending', dltTemplateId: DLT.dltTemplateId }, scheduledAt: IN_DAY }).expect(200)).body;
    expect(codes(pending)).toEqual(['block:template_not_approved']);
    expect(pending.reasons[0].text.en).toMatch(/waiting for approval/);
    const mismatch = (await check(marketer, { channel: 'sms', category: 'promotional', contactId: LOTUS_SMS_OK, sender: DLT, template: { status: 'approved', dltTemplateId: '1107000000000099999' }, scheduledAt: IN_DAY }).expect(200)).body;
    expect(codes(mismatch)).toEqual(['block:dlt_template_mismatch']);
    // The template's registered id is used when the send names none.
    const { dltTemplateId: _drop, ...withoutTemplateId } = DLT;
    const filled = (await check(marketer, { channel: 'sms', category: 'promotional', contactId: LOTUS_SMS_OK, sender: withoutTemplateId, template: { status: 'approved', dltTemplateId: DLT.dltTemplateId }, scheduledAt: IN_DAY }).expect(200)).body;
    expect(filled.decision).toBe('allow');
  });

  it('blocks a withdrawn consent (the ledger is read at check time)', async () => {
    const { body } = await check(marketer, { channel: 'sms', category: 'promotional', contactId: LOTUS_SMS_WITHDRAWN, sender: DLT, scheduledAt: IN_DAY }).expect(200);
    expect(codes(body)).toContain('block:consent_withdrawn');
  });

  it('WhatsApp marketing needs an approved template of the same category; no opt-out button only warns', async () => {
    const none = (await check(marketer, { channel: 'whatsapp', category: 'marketing', contactId: LOTUS_WHATSAPP, scheduledAt: IN_DAY }).expect(200)).body;
    expect(codes(none)).toEqual(['block:whatsapp_template_missing']);
    const warn = (await check(marketer, { channel: 'whatsapp', category: 'marketing', contactId: LOTUS_WHATSAPP, template: { id: 'diwali_offer_2026', status: 'approved', whatsappCategory: 'marketing', language: 'en' }, scheduledAt: IN_DAY }).expect(200)).body;
    expect(warn.decision).toBe('warn');
    expect(codes(warn)).toEqual(['warn:whatsapp_opt_out_missing']);
    const ok = (await check(marketer, { channel: 'whatsapp', category: 'marketing', contactId: LOTUS_WHATSAPP, template: { id: 'diwali_offer_2026', status: 'approved', whatsappCategory: 'marketing', hasOptOutButton: true }, scheduledAt: IN_DAY }).expect(200)).body;
    expect(ok.decision).toBe('allow');
    const wrong = (await check(marketer, { channel: 'whatsapp', category: 'marketing', contactId: LOTUS_WHATSAPP, template: { id: 'order_update', status: 'approved', whatsappCategory: 'utility', hasOptOutButton: true }, scheduledAt: IN_DAY }).expect(200)).body;
    expect(codes(wrong)).toEqual(['block:whatsapp_category_mismatch']);
    // CW-9 (WD-43): a template filed as marketing that is known to have no opt-out button is blocked (Meta may re-file one later).
    const noButton = (await check(marketer, { channel: 'whatsapp', category: 'marketing', contactId: LOTUS_WHATSAPP, template: { id: 'order_update', status: 'approved', whatsappCategory: 'marketing', hasOptOutButton: false }, scheduledAt: IN_DAY }).expect(200)).body;
    expect(codes(noButton)).toContain('block:whatsapp_opt_out_button_required');
    // MF-1: the template's own category decides: a promotional template may not go as utility.
    const own = (await check(marketer, { channel: 'whatsapp', category: 'utility', contactId: LOTUS_WHATSAPP, template: { id: 'diwali_offer_2026', status: 'approved', whatsappCategory: 'utility', category: 'promotional', hasOptOutButton: true }, scheduledAt: IN_DAY }).expect(200)).body;
    expect(codes(own)).toContain('block:template_category_mismatch');
  });

  it('a bare number with no contact has no consent to show: promotional blocks', async () => {
    const { body } = await check(marketer, { channel: 'sms', category: 'promotional', phone: '+91 98200 79190', sender: DLT, scheduledAt: IN_DAY }).expect(200);
    expect(body.address).toBe('+919820079190');
    expect(codes(body)).toContain('block:consent_missing');
  });

  it('UAE SMS: AD- sender ≤ 11, opt-out text with 7726, 09:00–18:00 Dubai, DNCR', async () => {
    const ok = (await check(desert, { channel: 'sms', category: 'promotional', contactId: DESERT_SMS_OK, sender: { smsSenderId: 'AD-DESERT' }, text: UAE_OPT_OUT, scheduledAt: AE_DAY }).expect(200)).body;
    expect(ok).toMatchObject({ decision: 'allow', pack: 'AE', dnd: { registry: 'DNCR', status: 'not_registered' } });
    const sender = (await check(desert, { channel: 'sms', category: 'promotional', contactId: DESERT_SMS_OK, sender: { smsSenderId: 'DESERTBLOOMSHOP' }, text: UAE_OPT_OUT, scheduledAt: AE_DAY }).expect(200)).body;
    expect(codes(sender)).toEqual(['block:sender_prefix_missing', 'block:sender_id_too_long']);
    const optOut = (await check(desert, { channel: 'sms', category: 'promotional', contactId: DESERT_SMS_OK, sender: { smsSenderId: 'AD-DESERT' }, text: 'Spring sale: 20% off', scheduledAt: AE_DAY }).expect(200)).body;
    expect(codes(optOut)).toEqual(['block:opt_out_text_missing']);
    const evening = (await check(desert, { channel: 'sms', category: 'promotional', contactId: DESERT_SMS_OK, sender: { smsSenderId: 'AD-DESERT' }, text: UAE_OPT_OUT, scheduledAt: AE_EVENING }).expect(200)).body;
    const window = evening.reasons.find((reason: { code: string }) => reason.code === 'outside_promotional_window');
    expect(window.params.nextAllowedLocal).toMatch(/09:00$/);
    const dncr = (await check(desert, { channel: 'sms', category: 'promotional', contactId: DESERT_SMS_DNCR, sender: { smsSenderId: 'AD-DESERT' }, text: UAE_OPT_OUT, scheduledAt: AE_DAY }).expect(200)).body;
    expect(codes(dncr)).toEqual(['block:dnd_registered']);
  });

  it('schedule time: the summary over the audience adds up and names each reason once with its count', async () => {
    // Through the API (a segment or list the person may see) …
    const { body } = await marketer.post('/v1/compliance/check-audience').send({ channel: 'sms', category: 'promotional', segmentId: LOTUS_VIP_LIST, sender: DLT, scheduledAt: IN_DAY }).expect(200);
    expect(body).toMatchObject({ stage: 'schedule' });
    expect(body.allow + body.warn + body.block).toBe(body.total);
    await desert.post('/v1/compliance/check-audience').send({ channel: 'sms', category: 'promotional', segmentId: LOTUS_VIP_LIST }).expect(404);
    // … and over known people (what a broadcast or the email schedule passes).
    const guard = app.get(ComplianceGuardService);
    const { summary, results } = await guard.checkAudience(
      LOTUS_ID,
      { channel: 'sms', category: 'promotional', stage: 'schedule', scheduledAt: IN_DAY, sender: DLT },
      [LOTUS_SMS_OK, LOTUS_SMS_DND, LOTUS_SMS_UNKNOWN, LOTUS_SMS_WITHDRAWN].map((contactId) => ({ contactId })),
    );
    expect(results.map((result) => result.decision)).toEqual(['allow', 'block', 'block', 'block']);
    expect(summary).toMatchObject({ stage: 'schedule', total: 4, allow: 1, warn: 0, block: 3 });
    expect(summary.reasons.find((reason) => reason.code === 'dnd_registered')).toMatchObject({ count: 1, outcome: 'block' });
    expect(summary.reasons.every((reason) => reason.text.en && reason.text.ar && reason.text.hi)).toBe(true);
  });

  it('checks the input; viewers may not check; agency only their brands’ contacts; another company’s contact is not found', async () => {
    const bad = (await check(marketer, { channel: 'fax', category: 'promotional' }).expect(400)).body;
    expect(bad.error.fields.map((field: { field: string }) => field.field)).toEqual(expect.arrayContaining(['channel', 'contactId']));
    await check(marketer, { channel: 'sms', category: 'promotional', phone: '12' }).expect(400);
    await check(viewer, { channel: 'sms', category: 'promotional', contactId: LOTUS_SMS_OK }).expect(403);
    // Agency works on Lotus Home only: contact 4 is a Lotus Kids contact.
    await check(agency, { channel: 'sms', category: 'promotional', contactId: contact('b', 4), sender: DLT, scheduledAt: IN_DAY }).expect(404);
    await check(agency, { channel: 'sms', category: 'promotional', contactId: LOTUS_SMS_OK, sender: DLT, scheduledAt: IN_DAY }).expect(200);
    await check(desert, { channel: 'sms', category: 'promotional', contactId: LOTUS_SMS_OK }).expect(404);
  });

  it('every guard reason has a sentence in each language; the registry answer goes stale after the freshness window', () => {
    for (const texts of Object.values(ALL_GUARD_MESSAGES)) for (const text of Object.values(texts)) expect(text.length).toBeGreaterThan(10);
    const now = new Date('2027-01-12T06:00:00Z');
    expect(dndStatusOf({ registered: true, checkedAt: now }, now)).toBe(true);
    expect(dndStatusOf({ registered: false, checkedAt: new Date(now.getTime() - (DND_FRESH_HOURS + 1) * 3_600_000) }, now)).toBeUndefined();
    expect(dndStatusOf(undefined, now)).toBeUndefined();
  });

  it('a registry that cannot be reached counts as "not checked" (both packs block)', async () => {
    const guard = app.get(ComplianceGuardService);
    const registry = new MockDndRegistry();
    registry.lookup = async () => {
      throw new Error('registry down');
    };
    const offline = new ComplianceGuardService((guard as unknown as { database: never }).database, (guard as unknown as { packs: never }).packs, registry, (guard as unknown as { governor: never }).governor);
    const tenant = LOTUS_ID;
    const result = await offline.check(tenant, { channel: 'sms', category: 'promotional', stage: 'send', scheduledAt: IN_DAY, sender: DLT }, { contactId: LOTUS_SMS_OK });
    expect(result.reasons.map((reason) => reason.code)).toEqual(['dnd_status_unknown']);
    expect(summarise('send', [result], new Date()).block).toBe(1);
  });
});
