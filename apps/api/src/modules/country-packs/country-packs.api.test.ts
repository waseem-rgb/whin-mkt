// M00-07: the country-pack API over the whole app.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LOTUS_MARKETER } from '../../../test/sample-data.js';
import { createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';

/** A UAE promotional SMS from SALE at 22:30 Dubai time (consent, DNCR checked, opt-out text). */
const lateSale = {
  channel: 'sms',
  category: 'promotional',
  scheduledAt: '2026-12-01T22:30:00+04:00',
  recipient: { country: 'AE', consents: [{ purpose: 'marketing', status: 'given' }], dndRegistered: false },
  sender: { smsSenderId: 'SALE' },
  content: { text: 'Winter sale: 30% off. Reply STOP to opt out', language: 'en' },
  company: { country: 'AE', jurisdiction: 'mainland' },
};

describe('country-pack API (M00-07)', () => {
  let app: INestApplication;
  // M00-04: every /v1 endpoint needs a session, so the tests sign in first.
  let agent: request.Agent;

  beforeAll(async () => {
    await resetSignInLimits();
    const mailer = new RecordingMailer();
    app = await createTestApp(mailer);
    agent = await signedIn(app, mailer, LOTUS_MARKETER);
  });
  afterAll(async () => {
    await app.close();
  });

  const http = () => agent;

  it('needs a session (M00-04)', async () => {
    await request(app.getHttpServer()).get('/v1/country-packs').expect(401);
  });

  it('GET /v1/country-packs lists India and the UAE', async () => {
    const response = await http().get('/v1/country-packs').expect(200);
    expect(response.body.items).toEqual([
      { code: 'AE', name: { en: 'United Arab Emirates', ar: 'الإمارات العربية المتحدة', hi: 'संयुक्त अरब अमीरात' }, languages: ['en', 'ar'], currency: 'AED', timeZone: 'Asia/Dubai' },
      { code: 'IN', name: { en: 'India', ar: 'الهند', hi: 'भारत' }, languages: ['en', 'hi'], currency: 'INR', timeZone: 'Asia/Kolkata' },
    ]);
  });

  it('GET /v1/country-packs/:code returns the whole pack (any letter case)', async () => {
    const response = await http().get('/v1/country-packs/in').expect(200);
    expect(response.body).toMatchObject({ code: 'IN', tax: { label: 'GST' }, quietHours: { promotional: { start: '10:00', end: '21:00' } } });
    expect(response.body.laws.map((law: { id: string }) => law.id)).toContain('dpdp');
    expect(response.body.holidays.length).toBeGreaterThan(0);
    expect(response.body.rules.map((rule: { id: string }) => rule.id)).toContain('in.sms.dlt-template');
  });

  it('an unknown country is 404 not_found', async () => {
    const response = await http().get('/v1/country-packs/XX').expect(404);
    expect(response.body.error.code).toBe('not_found');
  });

  it('check: a transactional UAE SMS passes', async () => {
    const send = { ...lateSale, category: 'transactional' };
    const response = await http().post('/v1/country-packs/check').send({ send }).expect(200);
    expect(response.body).toMatchObject({ pack: 'AE', outcome: 'pass', reasons: [], at: '2026-12-01T18:30:00.000Z' });
  });

  it('check: a DIFC company at 10:00 from AD-WHIN gets a warning', async () => {
    const send = { ...lateSale, scheduledAt: '2026-12-01T10:00:00+04:00', sender: { smsSenderId: 'AD-WHIN' }, company: { country: 'AE', jurisdiction: 'difc' } };
    const response = await http().post('/v1/country-packs/check').send({ send }).expect(200);
    expect(response.body.outcome).toBe('warn');
    expect(response.body.reasons).toEqual([
      expect.objectContaining({ rule: 'ae.privacy.free-zone', outcome: 'warn', code: 'jurisdiction_rules_apply' }),
    ]);
  });

  it('check: SALE at 22:30 Dubai is blocked with two reasons, in English', async () => {
    const response = await http().post('/v1/country-packs/check').send({ send: lateSale }).expect(200);
    expect(response.headers['content-language']).toBe('en');
    expect(response.body.outcome).toBe('block');
    expect(response.body.reasons).toEqual([
      { rule: 'ae.sms.ad-prefix', outcome: 'block', code: 'sender_prefix_missing', params: { prefix: 'AD-' }, message: 'Promotional SMS sender names must start with "AD-".' },
      {
        rule: 'ae.sms.promo-window',
        outcome: 'block',
        code: 'outside_promotional_window',
        params: {
          start: '09:00',
          end: '18:00',
          timeZone: 'Asia/Dubai',
          localTime: '2026-12-01 22:30',
          searchDays: 7,
          nextAllowedLocal: '2026-12-02 09:00',
          nextAllowedAt: '2026-12-02T05:00:00.000Z',
        },
        message:
          'Promotional messages may only go out between 09:00 and 18:00 (Asia/Dubai); this one is set for 2026-12-01 22:30. Next allowed time: 2026-12-02 09:00.',
      },
    ]);
  });

  it('check: reasons come in Arabic when asked', async () => {
    const response = await http().post('/v1/country-packs/check').set('Accept-Language', 'ar-AE,ar;q=0.9').send({ send: lateSale }).expect(200);
    expect(response.headers['content-language']).toBe('ar');
    expect(response.body.reasons[0].message).toBe('يجب أن يبدأ اسم مرسل الرسائل النصية الترويجية بـ "AD-".');
    expect(response.body.reasons[1].message).toContain('لا يُسمح بإرسال الرسائل الترويجية إلا بين 09:00 و18:00');
  });

  it('check: words in reasons are translated too (purpose, jurisdiction)', async () => {
    const send = {
      ...lateSale,
      scheduledAt: '2026-12-01T10:00:00+04:00',
      sender: { smsSenderId: 'AD-WHIN' },
      recipient: { ...lateSale.recipient, consents: [{ purpose: 'marketing', status: 'withdrawn' }] },
      company: { country: 'AE', jurisdiction: 'difc' },
    };
    const ar = await http().post('/v1/country-packs/check').set('Accept-Language', 'ar').send({ send }).expect(200);
    expect(ar.body.reasons.map((reason: { message: string }) => reason.message)).toEqual([
      'سحب هذا الشخص موافقته على الرسائل التسويقية.',
      'شركتك مسجّلة في مركز دبي المالي العالمي (DIFC): ينطبق أيضًا قانون حماية البيانات الخاص بها. راجع مستشارك.',
    ]);
    const hi = await http().post('/v1/country-packs/check').set('Accept-Language', 'hi').send({ send }).expect(200);
    expect(hi.body.reasons[0].message).toBe('इस व्यक्ति ने मार्केटिंग संदेशों के लिए अपनी सहमति वापस ले ली है।');
    expect(ar.body.reasons[0].params).toEqual({ purpose: 'marketing' });
  });

  it("check: a recipient whose own clock is outside the window gets a warning naming their zone", async () => {
    const send = { ...lateSale, scheduledAt: '2026-12-01T09:30:00+04:00', sender: { smsSenderId: 'AD-WHIN' }, recipient: { ...lateSale.recipient, timeZone: 'Europe/London' } };
    const response = await http().post('/v1/country-packs/check').send({ send }).expect(200);
    expect(response.body.outcome).toBe('warn');
    expect(response.body.reasons).toEqual([
      expect.objectContaining({
        rule: 'ae.sms.promo-window',
        code: 'outside_recipient_window',
        message:
          'For the recipient it will be 2026-12-01 05:30 (Europe/London), outside 09:00–18:00 in their own time zone. Next time inside the window both in Asia/Dubai and for the recipient: 2026-12-01 13:00 (Asia/Dubai), which is 2026-12-01 09:00 for the recipient.',
      }),
    ]);
  });

  it('check: India SMS uses the TRAI DLT categories', async () => {
    const send = {
      channel: 'sms',
      category: 'service-explicit',
      scheduledAt: '2026-12-01T23:00:00+05:30',
      recipient: { country: 'IN', consents: [{ purpose: 'marketing', status: 'given' }], dndRegistered: true },
      sender: { dltEntityId: '1101000000001', dltHeaderId: '1105000000002', dltTemplateId: '1107000000003' },
      company: { country: 'IN' },
    };
    const explicit = await http().post('/v1/country-packs/check').send({ send }).expect(200);
    expect(explicit.body.reasons.map((reason: { rule: string }) => reason.rule)).toEqual(['in.sms.dnd', 'in.sms.promo-window']);
    const implicit = await http().post('/v1/country-packs/check').send({ send: { ...send, category: 'service-implicit' } }).expect(200);
    expect(implicit.body.outcome).toBe('pass');
    // Plain "service" is not a DLT category; the UAE pack (no list of its own) still takes it.
    const plain = await http().post('/v1/country-packs/check').send({ send: { ...send, category: 'service' } }).expect(400);
    expect(plain.body.error.fields).toEqual([{ field: 'send.category', code: 'field_invalid', message: 'This value is not valid.' }]);
    await http().post('/v1/country-packs/check').send({ send: { ...lateSale, category: 'service' } }).expect(200);
    await http().post('/v1/country-packs/check').send({ send: { ...lateSale, category: 'service-explicit' } }).expect(400);
  });

  it('check: language tags are read without regard to case', async () => {
    const send = { ...lateSale, content: { ...lateSale.content, language: 'EN' } };
    const response = await http().post('/v1/country-packs/check').send({ send }).expect(200);
    expect(response.body.reasons.map((reason: { code: string }) => reason.code)).not.toContain('language_not_in_pack');
  });

  it('check: and in Hindi', async () => {
    const response = await http().post('/v1/country-packs/check').set('Accept-Language', 'hi').send({ send: lateSale }).expect(200);
    expect(response.body.reasons[0].message).toBe('प्रचार SMS भेजने वाले का नाम "AD-" से शुरू होना चाहिए।');
  });

  it('check: an Indian promotional SMS without DLT ids to a DND number is blocked', async () => {
    const send = {
      channel: 'sms',
      category: 'promotional',
      scheduledAt: '2026-12-01T06:30:00Z', // 12:00 IST
      recipient: { country: 'in', consents: [{ purpose: 'marketing', status: 'given' }], dndRegistered: true },
      sender: { dltEntityId: '1101000000001' },
      company: { country: 'IN' },
    };
    const response = await http().post('/v1/country-packs/check').send({ send }).expect(200);
    expect(response.body.pack).toBe('IN');
    expect(response.body.reasons.map((reason: { code: string }) => reason.code)).toEqual(['registration_ids_missing', 'dnd_registered']);
    expect(response.body.reasons[0].message).toBe('Registered DLT details are missing: dltHeaderId, dltTemplateId.');
  });

  it('check: bad input is 400 validation_failed naming each field', async () => {
    const send = {
      channel: 'fax',
      category: 'promotional',
      scheduledAt: '2026-12-01 22:30',
      recipient: { country: 'ZZ', consents: [{ purpose: 'marketing', status: 'maybe' }], dndRegistered: 'no' },
      company: {},
    };
    // M00-04: a signed-in person gets messages in their saved language.
    await http().put('/v1/me/preferences').send({ language: 'ar' }).expect(200);
    const response = await http().post('/v1/country-packs/check').send({ send }).expect(400);
    await http().put('/v1/me/preferences').send({ language: 'en' }).expect(200);
    expect(response.body.error.code).toBe('validation_failed');
    expect(response.body.error.fields).toEqual([
      { field: 'send.channel', code: 'field_invalid', message: 'هذه القيمة غير صالحة.' },
      { field: 'send.scheduledAt', code: 'field_invalid', message: 'هذه القيمة غير صالحة.' },
      { field: 'send.recipient.country', code: 'country_pack_unknown', message: 'لا توجد حزمة دولة لهذا البلد بعد.' },
      { field: 'send.recipient.dndRegistered', code: 'field_invalid', message: 'هذه القيمة غير صالحة.' },
      { field: 'send.recipient.consents[0].status', code: 'field_invalid', message: 'هذه القيمة غير صالحة.' },
      { field: 'send.company.country', code: 'field_required', message: 'هذا الحقل مطلوب.' },
    ]);
  });

  it('check: a WhatsApp message needs a WhatsApp category, and a missing send is refused', async () => {
    const wrong = await http()
      .post('/v1/country-packs/check')
      .send({ send: { ...lateSale, channel: 'whatsapp', category: 'promotional' } })
      .expect(400);
    expect(wrong.body.error.fields).toEqual([{ field: 'send.category', code: 'field_invalid', message: 'This value is not valid.' }]);

    const empty = await http().post('/v1/country-packs/check').send({}).expect(400);
    expect(empty.body.error.fields).toEqual([{ field: 'send', code: 'field_required', message: 'This field is required.' }]);

    const badJurisdiction = await http()
      .post('/v1/country-packs/check')
      .send({ send: { ...lateSale, company: { country: 'AE', jurisdiction: 'jafza' } } })
      .expect(400);
    expect(badJurisdiction.body.error.fields).toEqual([{ field: 'send.company.jurisdiction', code: 'field_invalid', message: 'This value is not valid.' }]);
  });
});
