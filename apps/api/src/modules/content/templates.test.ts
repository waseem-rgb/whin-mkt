// M05-03 templates and M05-04 the content approval workflow: the variable registry (unknown
// refused), safe rendering (escaping, nothing run), SMS segment maths on known strings (GSM-7 and
// UCS-2), WhatsApp numbered placeholders, the starters (all valid, duplicated as Drafts), append-
// only versions, the content checks and opt-out rules on save, statuses through the Inbox (own
// approval refused, Reject needs a reason, who and when recorded), the scheduling gate with the
// setting on and off, comments (thread, 5-minute edit window), audit, Agency brand scope, Viewer
// read-only and company isolation.
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AGENCY, DESERT_OWNER, LOTUS_ID, LOTUS_MANAGER, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { STARTERS } from './starter-templates.js';
import { bodyDiff, escapeHtml, parseBody, parseTemplate, renderEmailHtml, renderText, smsInfo, variablesOf, whatsappMapping } from './template-rules.js';

const unique = () => Math.random().toString(36).slice(2, 8);
const SEEDED = {
  diwaliWhatsapp: '7e3a0000-0000-4000-8000-100000000001',
  republicEmail: '7e3a0000-0000-4000-8000-100000000002',
  diwaliSms: '7e3a0000-0000-4000-8000-100000000003',
  holiWhatsapp: '7e3a0000-0000-4000-8000-100000000004',
  ramadan: '7e3a0000-0000-4000-8000-200000000001',
};
const DIWALI_ACTIVITY = 'ac700000-0000-4000-8000-100000000001';
const VIP_LIST = '5e900000-0000-4000-8000-100000000010';

describe('Template rules (M05-03)', () => {
  it('variables come from the fixed registry; anything else is refused', () => {
    expect(parseTemplate('Hi {{first_name}}, code {{ offer_code }}').problems).toEqual([]);
    expect(variablesOf('Hi {{first_name|there}} {{first_name}} {{offer_code}}')).toEqual(['first_name', 'offer_code']);
    const codes = (text: string) => parseTemplate(text).problems.map((problem) => problem.code);
    expect(codes('{{coupon}}')).toEqual(['template_variable_unknown']);
    expect(codes('{{constructor}} {{__proto__}} {{prototype}}')).toEqual(['template_variable_unknown', 'template_syntax_invalid', 'template_variable_unknown']);
    expect(codes('{{#if first_name}}hi{{/if}}')).toEqual(['template_syntax_invalid', 'template_syntax_invalid']);
    expect(codes('{{first_name.length}}')).toEqual(['template_syntax_invalid']);
    expect(codes('{{{first_name}}}')).toEqual(['template_syntax_invalid']);
    expect(codes('Hello {{first_name')).toEqual(['template_syntax_invalid']);
    expect(codes('Hello }} there')).toEqual(['template_syntax_invalid']);
    expect(codes('{{first_name|<b>x</b>}}')).toEqual(['template_syntax_invalid']);
  });

  it('rendering: fallbacks, HTML escaped, values never read as template code', () => {
    expect(renderText('Hi {{first_name|there}}!', {})).toBe('Hi there!');
    expect(renderText('Hi {{first_name|there}}!', { first_name: 'Sam' })).toBe('Hi Sam!');
    expect(renderText('Hi {{first_name}}!', { first_name: '' })).toBe('Hi !');
    // A value holding template syntax or code stays literal text.
    expect(renderText('Code {{offer_code}}', { offer_code: '{{unsubscribe_link}} ${process.exit(1)}' })).toBe('Code {{unsubscribe_link}} ${process.exit(1)}');
    const html = renderText('<b>Hi</b> {{first_name}}', { first_name: '<script>alert("x")</script>' }, { html: true });
    expect(html).toBe('&lt;b&gt;Hi&lt;/b&gt; &lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
    expect(escapeHtml(`'\`&`)).toBe('&#39;&#96;&amp;');
    const email = renderEmailHtml({ subject: 'Hi {{first_name}}', body: 'Line 1\nLine 2\n\n<img src=x onerror=alert(1)>' }, { first_name: '"><svg onload=alert(1)>' }, { direction: 'rtl', language: 'ar', footer: 'Unsubscribe: {{unsubscribe_link}}' });
    expect(email).not.toContain('<img');
    expect(email).not.toContain('<svg');
    expect(email).toContain('<p>Line 1<br>Line 2</p><p>&lt;img src=x onerror=alert(1)&gt;</p>');
    expect(email).toContain('dir="rtl"');
  });

  it('SMS segments: GSM-7 (160 / 153, extension characters count twice) and UCS-2 (70 / 67)', () => {
    expect(smsInfo('')).toMatchObject({ segments: 0 });
    expect(smsInfo('a'.repeat(160))).toMatchObject({ encoding: 'gsm7', units: 160, segments: 1, perSegment: 160 });
    expect(smsInfo('a'.repeat(161))).toMatchObject({ encoding: 'gsm7', segments: 2, perSegment: 153 });
    expect(smsInfo('a'.repeat(306))).toMatchObject({ segments: 2 });
    expect(smsInfo('a'.repeat(307))).toMatchObject({ segments: 3 });
    expect(smsInfo('€'.repeat(80))).toMatchObject({ encoding: 'gsm7', units: 160, segments: 1 });
    expect(smsInfo('{}'.repeat(41))).toMatchObject({ units: 164, segments: 2 });
    expect(smsInfo('Happy Diwali! Reply STOP to opt out.')).toMatchObject({ encoding: 'gsm7', units: 36, segments: 1 });
    // Arabic and Devanagari are UCS-2.
    expect(smsInfo('ر'.repeat(70))).toMatchObject({ encoding: 'ucs2', units: 70, segments: 1, perSegment: 70 });
    expect(smsInfo('ر'.repeat(71))).toMatchObject({ encoding: 'ucs2', segments: 2, perSegment: 67 });
    expect(smsInfo('ر'.repeat(134))).toMatchObject({ segments: 2 });
    expect(smsInfo('ر'.repeat(135))).toMatchObject({ segments: 3 });
    const hindi = 'शुभ दीपावली! ऑफ़र बंद करने के लिए STOP भेजें।';
    expect(smsInfo(hindi)).toMatchObject({ encoding: 'ucs2', units: hindi.length, segments: 1 });
    // One non-GSM character (ç is GSM, but ć is not) switches the whole message.
    expect(smsInfo(`${'a'.repeat(69)}ć`)).toMatchObject({ encoding: 'ucs2', segments: 1 });
    expect(smsInfo(`${'a'.repeat(70)}ć`)).toMatchObject({ encoding: 'ucs2', segments: 2 });
    // An emoji is two UTF-16 units.
    expect(smsInfo('🎉')).toMatchObject({ encoding: 'ucs2', units: 2, characters: 1 });
  });

  it('WhatsApp: numbered placeholders for Meta with a kept mapping; header, footer and button rules', () => {
    const mapping = whatsappMapping({ header: 'Hi {{first_name}}', body: 'Dear {{first_name}}, code {{offer_code}} until {{offer_end_date}}, {{first_name}}.' });
    expect(mapping.metaHeader).toBe('Hi {{1}}');
    expect(mapping.metaBody).toBe('Dear {{1}}, code {{2}} until {{3}}, {{1}}.');
    expect(mapping.body).toEqual([
      { position: 1, variable: 'first_name' },
      { position: 2, variable: 'offer_code' },
      { position: 3, variable: 'offer_end_date' },
    ]);
    const codes = (body: unknown) => parseBody('whatsapp', body).problems.map((problem) => `${problem.field}:${problem.code}`);
    expect(codes({ body: 'Hi', footer: 'Bye {{first_name}}' })).toEqual(['body.footer:template_variables_not_here']);
    expect(codes({ body: 'Hi', header: '{{first_name}} {{city}}' })).toEqual(['body.header:template_whatsapp_header_variables']);
    expect(codes({ body: 'Hi', buttons: Array.from({ length: 11 }, () => ({ type: 'quick_reply', text: 'Ok' })) })).toEqual(['body.buttons:template_whatsapp_buttons']);
    // M07-02: Meta's caps — 10 buttons, at most 2 links and 1 phone, quick replies side by side.
    expect(codes({ body: 'Hi', buttons: Array.from({ length: 4 }, () => ({ type: 'quick_reply', text: 'Ok' })) })).toEqual([]);
    const link = { type: 'url', text: 'Shop', url: 'https://shop.example' };
    expect(codes({ body: 'Hi', buttons: [link, link, link] })).toEqual(['body.buttons:template_whatsapp_buttons']);
    expect(codes({ body: 'Hi', buttons: [{ type: 'phone', text: 'Call', phone: '+912255550100' }, { type: 'phone', text: 'Call 2', phone: '+912255550101' }] })).toEqual(['body.buttons:template_whatsapp_buttons']);
    expect(codes({ body: 'Hi', buttons: [{ type: 'quick_reply', text: 'Yes' }, link, { type: 'quick_reply', text: 'No' }] })).toEqual(['body.buttons:template_whatsapp_buttons']);
    expect(codes({ body: 'Hi', buttons: [{ type: 'phone', text: 'Call', phone: '12' }] })).toEqual(['body.buttons.0.phone:phone_invalid']);
    expect(codes({ body: 'Hi', header: 'Sale', headerMedia: { type: 'image', assetId: '00000000-0000-4000-8000-000000000001' } })).toEqual(['body.header:template_whatsapp_header_media']);
    expect(codes({ body: 'Hi', buttons: [{ type: 'url', text: 'Shop', url: 'http://x.example' }] })).toEqual(['body.buttons.0.url:field_invalid']);
    expect(codes({ body: 'x'.repeat(1025) })).toEqual(['body.body:field_too_long']);
    expect(codes({ body: 'Hi', script: 'x' })).toEqual(['body.script:field_invalid']);
    expect(parseBody('whatsapp', { body: '{{first_name}}, hello' }).warnings.map((warning) => warning.code)).toEqual(['whatsapp_variable_at_edge']);
    expect(parseBody('email', { subject: 'x'.repeat(70), body: 'Hi' }).warnings.map((warning) => warning.code)).toEqual(['subject_long']);
    // Social posts and landing pages are public: no personal variables, only the brand's and the offer's.
    expect(parseBody('social', { body: 'Hi {{first_name}}' }).problems.map((problem) => problem.code)).toEqual(['template_variables_not_here']);
    expect(parseBody('social', { body: 'From {{brand_name}}: code {{offer_code}}' }).problems).toEqual([]);
    expect(parseBody('landing_page', { headline: 'Hi {{name}}', body: 'x' }).problems.map((problem) => problem.code)).toEqual(['template_variables_not_here']);
  });

  it('every starter is valid for its channel; India in EN/HI, UAE in EN/AR; the seasons asked for are covered', () => {
    for (const starter of STARTERS) {
      expect(parseBody(starter.channel, starter.body).problems, starter.key).toEqual([]);
      expect(starter.country === 'IN' ? ['en', 'hi'] : ['en', 'ar'], starter.key).toContain(starter.language);
    }
    const seasons = new Set(STARTERS.map((starter) => `${starter.country}:${starter.season}`));
    for (const season of ['IN:diwali', 'IN:holi', 'IN:independence-day', 'IN:republic-day', 'IN:back-to-school', 'AE:ramadan', 'AE:eid-al-fitr', 'AE:national-day', 'AE:back-to-school', 'AE:summer']) expect(seasons).toContain(season);
    expect(new Set(STARTERS.map((starter) => starter.key)).size).toBe(STARTERS.length);
  });

  it('the difference between two bodies lists only what changed', () => {
    expect(bodyDiff({ subject: 'A', body: 'B' }, { subject: 'A', body: 'C' })).toEqual([{ field: 'body', before: 'B', after: 'C' }]);
    expect(bodyDiff(null, { body: 'C' })).toEqual([{ field: 'body', before: null, after: 'C' }]);
  });
});

describe('Templates and content approval over the API (M05-03, M05-04)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let manager: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  let desert: request.Agent;
  let brands: { id: string; name: string }[];
  const brand = (name: string) => brands.find((item) => item.name === name)!.id;
  const auditOf = (recordId: string) => asAdmin(async (client) => (await client.query(`SELECT action, actor_name, record_type, before, after FROM audit.entries WHERE record_id = $1 ORDER BY occurred_at, id`, [recordId])).rows);
  const whatsapp = (extra: Record<string, unknown> = {}) => ({
    body: 'Hello {{first_name|there}}, our new collection is here. Use code {{offer_code}} this week. See you soon!',
    footer: 'Reply Stop offers to opt out',
    buttons: [{ type: 'quick_reply', text: 'Stop offers' }],
    ...extra,
  });
  const createWhatsapp = async (agent: request.Agent, extra: Record<string, unknown> = {}) =>
    (await agent.post('/v1/templates').send({ brandId: brand('Lotus Home'), name: `WhatsApp ${unique()}`, channel: 'whatsapp', language: 'en', category: 'promotional', body: whatsapp(), ...extra }).expect(201)).body;
  const inboxRequest = async (templateId: string) => (await asAdmin((client) => client.query(`SELECT inbox_request_id FROM content.item_versions WHERE item_id = $1 ORDER BY version DESC LIMIT 1`, [templateId]))).rows[0].inbox_request_id as string;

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
    brands = (await owner.get('/v1/brands').expect(200)).body.items;
  });

  afterAll(async () => {
    await asAdmin((client) => client.query('DELETE FROM content.settings'));
    await app.close();
  });

  // ------------------------------------------------------------ gallery and starters

  it('the gallery: the seeded templates with their statuses, filters and search; Viewer reads only', async () => {
    const list = (await viewer.get('/v1/templates').expect(200)).body;
    expect(list.canEdit).toBe(false);
    const byId = Object.fromEntries(list.items.map((item: { id: string }) => [item.id, item]));
    expect(byId[SEEDED.diwaliWhatsapp]).toMatchObject({ status: 'approved', approvedVersion: 1, channel: 'whatsapp', language: 'en', season: 'diwali', brand: { name: 'Lotus Home' } });
    expect(byId[SEEDED.republicEmail]).toMatchObject({ status: 'awaiting_approval', channel: 'email' });
    expect(byId[SEEDED.diwaliSms]).toMatchObject({ status: 'rejected', language: 'hi' });
    expect(byId[SEEDED.holiWhatsapp]).toMatchObject({ status: 'draft' });
    expect(byId[SEEDED.ramadan]).toBeUndefined();
    // The thumbnail text uses the brand and the language's sample contact.
    expect(byId[SEEDED.diwaliWhatsapp].snippet.title).toBe('Happy Diwali from Lotus Home');
    expect(byId[SEEDED.diwaliWhatsapp].snippet.text).toContain('Hello Sam,');
    // Other test files (AI drafts) may add templates to Lotus: look only at the seeded ones.
    const seeded = new Set(Object.values(SEEDED));
    const ids = async (query: string) => (await viewer.get(`/v1/templates?${query}`).expect(200)).body.items.map((item: { id: string }) => item.id).filter((id: string) => seeded.has(id));
    expect(await ids('channel=sms')).toEqual([SEEDED.diwaliSms]);
    expect(await ids('status=approved')).toContain(SEEDED.diwaliWhatsapp);
    expect(await ids('language=hi')).toEqual([SEEDED.diwaliSms]);
    expect(await ids('q=republic')).toEqual([SEEDED.republicEmail]);
    // Search also looks in the text ("rangoli" is only in the Diwali email starter, not seeded).
    expect(await ids('q=gujiya')).toEqual([SEEDED.holiWhatsapp]);
    expect(await ids('q=%25')).toEqual([]);
    await viewer.post('/v1/templates').send({ brandId: brand('Lotus Home'), name: 'x', channel: 'sms', language: 'en', body: { body: 'x' } }).expect(403);
    await viewer.put(`/v1/templates/${SEEDED.holiWhatsapp}`).send({ name: 'x' }).expect(403);
    await viewer.post(`/v1/templates/${SEEDED.holiWhatsapp}/submit`).expect(403);
    await viewer.post(`/v1/templates/${SEEDED.holiWhatsapp}/comments`).send({ version: 1, body: 'Hi' }).expect(403);
  });

  it('company isolation: another company never sees or changes these templates', async () => {
    const list = (await desert.get('/v1/templates').expect(200)).body;
    // Desert Bloom sees its own templates only (other test files may add Desert Bloom drafts).
    const lotusIds = [SEEDED.diwaliWhatsapp, SEEDED.republicEmail, SEEDED.diwaliSms, SEEDED.holiWhatsapp];
    expect(list.items.map((item: { id: string }) => item.id)).toContain(SEEDED.ramadan);
    expect(list.items.map((item: { id: string }) => item.id).filter((id: string) => lotusIds.includes(id))).toEqual([]);
    expect(list.items.find((item: { id: string }) => item.id === SEEDED.ramadan)).toMatchObject({ language: 'ar', status: 'draft', channel: 'whatsapp' });
    await desert.get(`/v1/templates/${SEEDED.diwaliWhatsapp}`).expect(404);
    await desert.put(`/v1/templates/${SEEDED.holiWhatsapp}`).send({ name: 'x' }).expect(404);
    await desert.get(`/v1/templates/${SEEDED.diwaliWhatsapp}/comments`).expect(404);
    await owner.get(`/v1/templates/${SEEDED.ramadan}`).expect(404);
    // In the database too (row-level security), as the API role.
    const { Database } = await import('../../database/database.js');
    const rows = await app.get(Database).inTenant(LOTUS_ID, async (client) => (await client.query('SELECT id FROM content.items WHERE id = $1', [SEEDED.ramadan])).rows);
    expect(rows).toEqual([]);
  });

  it('starters: the company country’s only, every one passes the checks for its brand, duplicated into a Draft (audited)', async () => {
    const starters = (await marketer.get('/v1/templates/starters').expect(200)).body;
    expect(starters.country).toBe('IN');
    expect(starters.items.length).toBe(STARTERS.filter((starter) => starter.country === 'IN').length);
    expect(starters.items.every((item: { key: string }) => item.key.startsWith('in-'))).toBe(true);
    expect(starters.seasons.find((season: { id: string }) => season.id === 'diwali').name).toEqual({ en: 'Diwali', ar: expect.any(String), hi: expect.any(String) });
    expect((await marketer.get('/v1/templates/starters?channel=sms&language=hi').expect(200)).body.items.map((item: { key: string }) => item.key).sort()).toEqual(['in-diwali-sms-hi', 'in-holi-sms-hi', 'in-republic-day-sms-hi']);
    expect((await marketer.get('/v1/templates/starters?q=gujiya').expect(200)).body.items.map((item: { key: string }) => item.key)).toEqual(['in-holi-whatsapp-en']);
    await marketer.get('/v1/templates/starters/ae-ramadan-sms-ar').expect(404);
    for (const item of starters.items as { key: string }[]) {
      const one = (await marketer.get(`/v1/templates/starters/${item.key}?brand=${brand('Lotus Home')}`).expect(200)).body;
      expect(one.preview.problems, item.key).toEqual([]);
      expect(one.preview.blocked, `${item.key}: ${JSON.stringify(one.preview.violations)}`).toBe(false);
    }
    const desertStarters = (await desert.get('/v1/templates/starters').expect(200)).body;
    for (const item of desertStarters.items as { key: string }[]) {
      expect((await desert.get(`/v1/templates/starters/${item.key}`).expect(200)).body.preview.blocked, item.key).toBe(false);
    }
    const copy = (await marketer.post('/v1/templates/starters/in-diwali-sms-en/duplicate').send({ brandId: brand('Lotus Home') }).expect(201)).body;
    expect(copy).toMatchObject({ channel: 'sms', language: 'en', season: 'diwali', starterKey: 'in-diwali-sms-en', version: 1, status: 'draft', name: 'Diwali · SMS (EN)' });
    expect(copy.preview.sms).toMatchObject({ encoding: 'gsm7', segments: 1 });
    expect(copy.preview.rendered.body).toContain('Happy Diwali from Lotus Home!');
    expect((await auditOf(copy.id))[0]).toMatchObject({ action: 'create', actor_name: 'Arjun Mehta', record_type: 'content_template', after: { starter: 'in-diwali-sms-en', status: 'draft', version: 1 } });
    // The starter itself is unchanged and still offered.
    expect((await marketer.get('/v1/templates/starters?q=diwali&channel=sms&language=en').expect(200)).body.items).toHaveLength(1);
  });

  // ------------------------------------------------------------ saving: rules and checks

  it('saving refuses unknown variables and template code; previews use sample data, never contacts', async () => {
    const base = { brandId: brand('Lotus Home'), name: 'Bad', channel: 'sms', language: 'en' };
    const unknown = await marketer.post('/v1/templates').send({ ...base, body: { body: 'Hi {{password}}. Reply STOP to opt out.' } }).expect(400);
    expect(unknown.body.error.fields).toEqual([expect.objectContaining({ field: 'body.body', code: 'template_variable_unknown' })]);
    const code = await marketer.post('/v1/templates').send({ ...base, body: { body: '{{#each contacts}}{{email}}{{/each}} Reply STOP to opt out.' } }).expect(400);
    expect(code.body.error.fields.map((field: { code: string }) => field.code)).toContain('template_syntax_invalid');
    const preview = (await marketer.post('/v1/templates/preview').send({ brandId: brand('Lotus Home'), channel: 'sms', language: 'hi', category: 'promotional', body: { body: 'नमस्ते {{first_name}}, {{company}}' } }).expect(200)).body;
    expect(preview.rendered.body).toBe('नमस्ते अनन्या, नमूना ट्रेडर्स');
    expect(preview.sms).toMatchObject({ encoding: 'ucs2' });
    expect(preview.violations).toEqual([expect.objectContaining({ code: 'opt_out_missing', severity: 'block' })]);
    expect(preview.blocked).toBe(true);
    const arabic = (await marketer.post('/v1/templates/preview').send({ brandId: brand('Lotus Home'), channel: 'push', language: 'ar', body: { title: 'مرحبًا {{first_name|بك}}', body: 'عرض خاص' } }).expect(200)).body;
    expect(arabic.rendered.title).toBe('مرحبًا سارة');
    expect(arabic.brand.direction).toBe('rtl');
    const fallback = (await marketer.post('/v1/templates/preview').send({ brandId: brand('Lotus Home'), channel: 'push', language: 'en', body: { title: 'Hi {{last_name|friend}}', body: 'x' } }).expect(200)).body;
    expect(fallback.rendered.title).toBe('Hi Taylor');
    // The preview's problems come with text in the reader's language.
    const bad = (await marketer.post('/v1/templates/preview').send({ brandId: brand('Lotus Home'), channel: 'push', language: 'en', body: { title: '{{x}}', body: '' } }).expect(200)).body;
    expect(bad.problems.map((problem: { field: string; code: string }) => `${problem.field}:${problem.code}`)).toEqual(['body.title:template_variable_unknown', 'body.body:field_required']);
    expect(bad.problems[0].message).toContain('{{first_name}}');
    // Agency: not for a brand they do not work on.
    await agency.post('/v1/templates/preview').send({ brandId: brand('Lotus Kids'), channel: 'push', language: 'en', body: { title: 'x', body: 'x' } }).expect(404);
  });

  it('M05 system test: a Hindi template written entirely in English gets the wrong-language warning (a warning only)', async () => {
    const saved = (await marketer.post('/v1/templates').send({ brandId: brand('Lotus Home'), name: `Hindi ${unique()}`, channel: 'push', language: 'hi', category: 'promotional', body: { title: 'New arrivals', body: 'Our new collection is in the stores now.' } }).expect(201)).body;
    expect(saved.latest.warnings).toContainEqual(expect.objectContaining({ code: 'language_mismatch' }));
    const hindi = (await marketer.post('/v1/templates').send({ brandId: brand('Lotus Home'), name: `Hindi ${unique()}`, channel: 'push', language: 'hi', category: 'promotional', body: { title: 'नया कलेक्शन', body: 'हमारा नया कलेक्शन अब स्टोर में है।' } }).expect(201)).body;
    expect(hindi.latest.warnings).not.toContainEqual(expect.objectContaining({ code: 'language_mismatch' }));
  });

  it('content checks and the country pack decide: blocks refuse the save, warnings are kept with the version', async () => {
    const base = { brandId: brand('Lotus Home'), name: `Checks ${unique()}`, language: 'en', category: 'promotional' };
    const noOptOut = await marketer.post('/v1/templates').send({ ...base, channel: 'sms', body: { body: 'Diwali offers at {{brand_name}} this week.' } }).expect(422);
    expect(noOptOut.body.error).toMatchObject({ code: 'template_checks_blocked', details: { violations: [expect.objectContaining({ code: 'opt_out_missing' })] } });
    const claim = await marketer.post('/v1/templates').send({ ...base, channel: 'push', body: { title: 'The best prices', body: 'Guaranteed savings' } }).expect(422);
    expect(claim.body.error.details.violations.map((violation: { code: string }) => violation.code)).toEqual(['unsupported_claim', 'unsupported_claim']);
    // A transactional SMS needs no opt-out line.
    await marketer.post('/v1/templates').send({ ...base, channel: 'sms', category: 'transactional', body: { body: 'Your order from {{brand_name}} is on its way.' } }).expect(201);
    // WhatsApp marketing without a "Stop" quick reply: saved, with the pack's warning.
    const noButton = (await marketer.post('/v1/templates').send({ ...base, channel: 'whatsapp', body: { body: 'Our Diwali collection is here. See you soon!' } }).expect(201)).body;
    expect(noButton.latest.warnings.map((warning: { code: string }) => warning.code)).toContain('whatsapp_opt_out_button_missing');
    // A three-part SMS: a warning with the count.
    const long = (await marketer.post('/v1/templates').send({ ...base, channel: 'sms', body: { body: `${'Lights and lamps for Diwali. '.repeat(14)}Reply STOP to opt out.` } }).expect(201)).body;
    expect(long.preview.sms.segments).toBe(3);
    expect(long.latest.warnings).toContainEqual({ code: 'sms_segments', field: 'body.body', params: { segments: 3 } });
    const tooLong = await marketer.post('/v1/templates').send({ ...base, channel: 'sms', body: { body: `${'a'.repeat(1540)} STOP` } }).expect(400);
    expect(tooLong.body.error.fields[0]).toMatchObject({ field: 'body.body', code: 'template_sms_too_long' });
    // Email: the brand kit's footer carries the unsubscribe link (Lotus Home has one).
    const email = (await marketer.post('/v1/templates').send({ ...base, channel: 'email', body: { subject: 'Hello {{first_name}}', preheader: '', body: 'Our new lamps are here.' } }).expect(201)).body;
    expect(email.preview.html).toContain('https://example.com/u/sample');
    expect(email.preview.brand.brandName).toBe('Lotus Home');
  });

  it('versions are append-only: every save of the content is a new version; the database refuses changes', async () => {
    const created = await createWhatsapp(marketer);
    const renamed = (await marketer.put(`/v1/templates/${created.id}`).send({ name: 'Renamed only' }).expect(200)).body;
    expect(renamed).toMatchObject({ name: 'Renamed only', version: 1 });
    const v2 = (await marketer.put(`/v1/templates/${created.id}`).send({ body: whatsapp({ body: 'Hello {{first_name|there}}, new lamps are here. Visit us soon!' }), note: 'Shorter' }).expect(200)).body;
    expect(v2).toMatchObject({ version: 2, status: 'draft' });
    expect(v2.versions.map((version: { version: number; note: string }) => [version.version, version.note])).toEqual([
      [2, 'Shorter'],
      [1, ''],
    ]);
    // Same body again: no new version.
    expect((await marketer.put(`/v1/templates/${created.id}`).send({ body: v2.latest.body }).expect(200)).body.version).toBe(2);
    expect((await marketer.get(`/v1/templates/${created.id}/versions/1`).expect(200)).body.body.body).toContain('our new collection');
    const entries = await auditOf(created.id);
    expect(entries.map((entry) => entry.action)).toEqual(['create', 'update', 'update']);
    expect(entries[2].after).toMatchObject({ version: 2, body: expect.stringContaining('new lamps') });
    await expect(asAdmin((client) => client.query(`UPDATE content.item_versions SET body = '{"body":"x"}' WHERE item_id = $1`, [created.id]))).rejects.toThrow(/append-only/);
    await expect(asAdmin((client) => client.query(`DELETE FROM content.item_versions WHERE item_id = $1`, [created.id]))).rejects.toThrow(/append-only/);
    // Duplicate: a new template from the newest version.
    const copy = (await marketer.post(`/v1/templates/${created.id}/duplicate`).send({}).expect(201)).body;
    expect(copy).toMatchObject({ name: 'Renamed only (copy)', version: 1, status: 'draft', copiedFrom: created.id });
    expect(copy.latest.body.body).toContain('new lamps');
  });

  // ------------------------------------------------------------ approval

  it('approval: submit → Inbox; nobody approves their own; Reject needs a reason; who and when are recorded', async () => {
    const created = await createWhatsapp(marketer);
    // A marketer cannot approve at all; content:approve is for Owners and Managers.
    await marketer.post(`/v1/templates/${created.id}/submit`).expect(200);
    const waiting = (await marketer.get(`/v1/templates/${created.id}`).expect(200)).body;
    expect(waiting).toMatchObject({ status: 'awaiting_approval', can: { edit: false, submit: false, withdraw: true } });
    await marketer.post(`/v1/templates/${created.id}/submit`).expect(409);
    expect((await marketer.put(`/v1/templates/${created.id}`).send({ body: whatsapp({ body: 'Changed while waiting. See you!' }) }).expect(409)).body.error.code).toBe('content_awaiting_approval');
    const requestId = await inboxRequest(created.id);
    const inManager = (await manager.get(`/v1/inbox/${requestId}`).expect(200)).body;
    expect(inManager).toMatchObject({ type: 'content.approval', typeName: 'Content approval', rejectNeedsComment: true, can: { approve: true, reject: true } });
    expect(inManager.fields.find((field: { key: string }) => field.key === 'channel')).toMatchObject({ label: 'Channel', after: 'whatsapp' });
    expect((await manager.get('/v1/inbox').expect(200)).body.items.map((item: { id: string }) => item.id)).toContain(requestId);
    await marketer.post(`/v1/inbox/${requestId}/approve`).send({}).expect(403);
    // Reject without a reason: refused.
    const noReason = await manager.post(`/v1/inbox/${requestId}/reject`).send({}).expect(400);
    expect(noReason.body.error.fields[0]).toMatchObject({ field: 'comment', code: 'field_required' });
    await manager.post(`/v1/inbox/${requestId}/reject`).send({ comment: 'Add the offer end date, please.' }).expect(200);
    const rejected = (await marketer.get(`/v1/templates/${created.id}`).expect(200)).body;
    expect(rejected.status).toBe('rejected');
    expect(rejected.latest).toMatchObject({ decidedBy: 'Kavya Nair', decisionReason: 'Add the offer end date, please.', decidedAt: expect.any(String) });
    // A rejected version is final; editing makes a new Draft.
    await marketer.post(`/v1/templates/${created.id}/submit`).expect(409);
    const v2 = (await marketer.put(`/v1/templates/${created.id}`).send({ body: whatsapp({ body: 'Hello {{first_name|there}}, use code {{offer_code}} until {{offer_end_date}}. See you!' }) }).expect(200)).body;
    expect(v2).toMatchObject({ version: 2, status: 'draft' });

    // The Owner submits their own: they cannot approve it themselves.
    const own = await createWhatsapp(owner);
    await owner.post(`/v1/templates/${own.id}/submit`).expect(200);
    const ownRequest = await inboxRequest(own.id);
    expect((await owner.post(`/v1/inbox/${ownRequest}/approve`).send({}).expect(403)).body.error.code).toBe('own_request');
    expect((await owner.get(`/v1/inbox/${ownRequest}`).expect(200)).body.approveBlocker).toBe('own_request');

    // Approve v2: recorded on the version and in the audit log.
    await marketer.post(`/v1/templates/${created.id}/submit`).expect(200);
    const second = await inboxRequest(created.id);
    await manager.post(`/v1/inbox/${second}/approve`).send({}).expect(200);
    const approved = (await marketer.get(`/v1/templates/${created.id}`).expect(200)).body;
    expect(approved).toMatchObject({ status: 'approved', approvedVersion: 2, latest: { decidedBy: 'Kavya Nair', submittedBy: 'Arjun Mehta' } });
    const actions = (await auditOf(created.id)).map((entry) => `${entry.action}:${entry.actor_name}`);
    expect(actions).toEqual(['create:Arjun Mehta', 'submit:Arjun Mehta', 'reject:Kavya Nair', 'update:Arjun Mehta', 'submit:Arjun Mehta', 'approve:Kavya Nair']);
    // Editing the approved template: a new Draft version; version 2 stays approved and usable.
    const v3 = (await marketer.put(`/v1/templates/${created.id}`).send({ body: whatsapp({ body: 'Hello {{first_name|there}}, lamps and gifts are in. Code {{offer_code}}. See you!' }) }).expect(200)).body;
    expect(v3).toMatchObject({ version: 3, status: 'draft', approvedVersion: 2 });
    // M05 system test: the category was approved with the text; it cannot change any more (duplicate instead).
    expect(v3.can.changeCategory).toBe(false);
    expect((await marketer.put(`/v1/templates/${created.id}`).send({ category: 'transactional' }).expect(409)).body.error.code).toBe('template_category_locked');
    expect((await marketer.get(`/v1/templates/${created.id}/versions/2`).expect(200)).body.category ?? (await marketer.get(`/v1/templates/${created.id}`).expect(200)).body.category).toBe('promotional');
    // Before any approval it can change (a new Draft version, checked for the new category).
    const fresh = await createWhatsapp(marketer);
    expect(fresh.can.changeCategory).toBe(true);
    expect((await marketer.put(`/v1/templates/${fresh.id}`).send({ category: 'transactional' }).expect(200)).body).toMatchObject({ category: 'transactional', version: 2, status: 'draft' });
    // The approver's review: preview, checks and the difference from the last approved version.
    await marketer.post(`/v1/templates/${created.id}/submit`).expect(200);
    const review = (await manager.get(`/v1/templates/${created.id}/versions/3/review`).expect(200)).body;
    expect(review).toMatchObject({ version: 3, status: 'awaiting_approval', approvedVersion: 2 });
    expect(review.changes).toEqual([{ field: 'body', before: expect.stringContaining('until {{offer_end_date}}'), after: expect.stringContaining('lamps and gifts') }]);
    expect(review.preview.rendered.body).toContain('Hello Sam, lamps and gifts');
    // Withdraw (the submitter): Draft again, the Inbox request withdrawn.
    await manager.post(`/v1/templates/${created.id}/withdraw`).expect(403);
    await marketer.post(`/v1/templates/${created.id}/withdraw`).expect(200);
    expect((await marketer.get(`/v1/templates/${created.id}`).expect(200)).body.status).toBe('draft');
    expect((await manager.get(`/v1/inbox/${await inboxRequest(created.id)}`).expect(200)).body.status).toBe('withdrawn');
  });

  it('M05 system test: resubmitting a sent-back template from its page closes the old Inbox request; Inbox Resubmit uses content wording', async () => {
    const created = await createWhatsapp(marketer);
    await marketer.post(`/v1/templates/${created.id}/submit`).expect(200);
    const first = await inboxRequest(created.id);
    await manager.post(`/v1/inbox/${first}/send-back`).send({ comment: 'Shorter, please.' }).expect(200);
    expect((await marketer.get(`/v1/inbox/${first}`).expect(200)).body.status).toBe('sent_back');
    const resubmit = await marketer.post(`/v1/inbox/${first}/resubmit`).send({}).expect(409);
    expect(resubmit.body.error.code).toBe('content_resubmit_from_record');
    expect(resubmit.body.error.message).not.toMatch(/campaign/i);
    await marketer.put(`/v1/templates/${created.id}`).send({ body: whatsapp({ body: 'Hello {{first_name|there}}, new picks are in. See you!' }) }).expect(200);
    await marketer.post(`/v1/templates/${created.id}/submit`).expect(200);
    expect((await marketer.get(`/v1/inbox/${first}`).expect(200)).body.status).toBe('withdrawn');
    const second = await inboxRequest(created.id);
    expect(second).not.toBe(first);
    expect((await manager.get(`/v1/inbox/${second}`).expect(200)).body.status).toBe('awaiting_approval');
  });

  it('the seeded flow: the Republic Day email waits for Kavya or Priya, not for Arjun who raised it', async () => {
    const requestId = await inboxRequest(SEEDED.republicEmail);
    expect((await manager.get('/v1/inbox').expect(200)).body.items.map((item: { id: string }) => item.id)).toContain(requestId);
    expect((await marketer.get(`/v1/inbox/${requestId}`).expect(200)).body).toMatchObject({ status: 'awaiting_approval', approveBlocker: 'own_request' });
    const rejected = (await viewer.get(`/v1/templates/${SEEDED.diwaliSms}`).expect(200)).body;
    expect(rejected.latest).toMatchObject({ status: 'rejected', decidedBy: 'Kavya Nair', decisionReason: expect.stringContaining('Lotus Home') });
    const comments = (await viewer.get(`/v1/templates/${SEEDED.diwaliSms}/comments?version=1`).expect(200)).body;
    expect(comments.canComment).toBe(false);
    expect(comments.items).toHaveLength(1);
    expect(comments.items[0].replies[0]).toMatchObject({ author: { name: 'Arjun Mehta' }, canEdit: false });
  });

  // ------------------------------------------------------------ the scheduling gate

  it('only approved content can be scheduled: activities, A/B variants and campaign submission (setting on and off)', async () => {
    expect((await viewer.get('/v1/content-settings').expect(200)).body).toEqual({ approvedOnly: true, canEdit: false, flagged: [] });
    await marketer.put('/v1/content-settings').send({ approvedOnly: false }).expect(403);
    const campaign = (
      await manager
        .post('/v1/campaigns')
        .send({ name: `Gate ${unique()}`, objective: 'sales', segmentIds: [VIP_LIST], channels: ['whatsapp'], message: 'Brief', startsOn: '2027-01-20', endsOn: '2027-01-26', budget: '5000' })
        .expect(201)
    ).body;
    const activity = (await manager.post(`/v1/campaigns/${campaign.id}/activities`).send({ type: 'whatsapp', name: 'Gate broadcast', startsAt: '2027-01-21T10:00', endsAt: '2027-01-21T10:30' }).expect(201)).body;
    const template = await createWhatsapp(marketer);
    // The options list offers the activity; a template for another channel is refused.
    const options = (await manager.get(`/v1/templates/${template.id}/usage-options`).expect(200)).body;
    expect(options.options.map((option: { id: string }) => option.id)).toContain(activity.id);
    const sms = (await marketer.post('/v1/templates/starters/in-diwali-sms-en/duplicate').send({ brandId: brand('Lotus Home') }).expect(201)).body;
    expect((await manager.post(`/v1/templates/${sms.id}/usages`).send({ type: 'activity', targetId: activity.id }).expect(409)).body.error.code).toBe('template_usage_channel');
    await viewer.post(`/v1/templates/${template.id}/usages`).send({ type: 'activity', targetId: activity.id }).expect(403);
    const linked = (await manager.post(`/v1/templates/${template.id}/usages`).send({ type: 'activity', targetId: activity.id }).expect(200)).body;
    expect(linked.usages).toEqual([expect.objectContaining({ version: 1, versionStatus: 'draft', type: 'activity', label: 'Gate broadcast', campaign: { id: campaign.id, name: campaign.name } })]);
    expect((await auditOf(activity.id)).at(-1)).toMatchObject({ action: 'create', record_type: 'template_usage', after: { templateId: template.id, version: 1 } });

    // Scheduling the activity and submitting the campaign: refused while the version is a Draft.
    const refused = await manager.patch(`/v1/campaigns/${campaign.id}/activities/${activity.id}`).send({ status: 'scheduled' }).expect(409);
    expect(refused.body.error).toMatchObject({ code: 'content_not_approved', details: { items: [{ itemId: template.id, version: 1, status: 'draft', name: template.name }] } });
    expect(refused.body.error.message).toContain('Only approved content');
    expect((await manager.post(`/v1/campaigns/${campaign.id}/submit`).expect(409)).body.error.code).toBe('content_not_approved');

    // The setting off: the same steps go through.
    await owner.put('/v1/content-settings').send({ approvedOnly: false }).expect(200);
    await manager.patch(`/v1/campaigns/${campaign.id}/activities/${activity.id}`).send({ status: 'scheduled' }).expect(200);
    // M05 system test: switched back on, the activity scheduled with a Draft is flagged (nothing changes).
    const back = (await owner.put('/v1/content-settings').send({ approvedOnly: true }).expect(200)).body;
    const flag = expect.objectContaining({ type: 'activity', targetId: activity.id, label: 'Gate broadcast', targetStatus: 'scheduled', itemId: template.id, version: 1, status: 'draft', campaign: { id: campaign.id, name: campaign.name } });
    expect(back.flagged).toEqual([flag]);
    expect((await viewer.get('/v1/content-settings').expect(200)).body.flagged).toEqual([flag]);
    expect((await agency.get('/v1/content-settings').expect(200)).body.flagged).toEqual([]);
    const activities = (await viewer.get(`/v1/campaigns/${campaign.id}/activities`).expect(200)).body.items;
    expect(activities.find((row: { id: string }) => row.id === activity.id).contentNotApproved).toEqual([{ itemId: template.id, name: template.name, version: 1, status: 'draft' }]);
    expect((await manager.get(`/v1/campaigns/${campaign.id}/activities`).expect(200)).body.items[0].status).toBe('scheduled');
    await manager.patch(`/v1/campaigns/${campaign.id}/activities/${activity.id}`).send({ status: 'draft' }).expect(200);
    expect((await viewer.get('/v1/content-settings').expect(200)).body.flagged).toEqual([]);
    expect((await auditOf(LOTUS_ID)).filter((entry) => entry.record_type === 'content_settings').map((entry) => entry.after)).toEqual([
      { approvedOnly: false },
      { approvedOnly: true, alreadyScheduledNotApproved: `${campaign.name} · Gate broadcast: ${template.name} v1` },
    ]);

    // Approved: scheduling works; a later Draft version does not change what the activity uses.
    await marketer.post(`/v1/templates/${template.id}/submit`).expect(200);
    await manager.post(`/v1/inbox/${await inboxRequest(template.id)}/approve`).send({}).expect(200);
    await manager.patch(`/v1/campaigns/${campaign.id}/activities/${activity.id}`).send({ status: 'scheduled' }).expect(200);
    await marketer.put(`/v1/templates/${template.id}`).send({ body: whatsapp({ body: 'A new draft text. See you!' }) }).expect(200);
    const after = (await marketer.get(`/v1/templates/${template.id}`).expect(200)).body;
    expect(after).toMatchObject({ version: 2, status: 'draft', approvedVersion: 1, usages: [expect.objectContaining({ version: 1, versionStatus: 'approved', targetStatus: 'scheduled' })] });
    // Linking the Draft version 2 to the scheduled activity: refused; the approved one by default.
    expect((await manager.post(`/v1/templates/${template.id}/usages`).send({ type: 'activity', targetId: activity.id, version: 2 }).expect(409)).body.error.code).toBe('content_not_approved');
    expect((await manager.post(`/v1/templates/${template.id}/usages`).send({ type: 'activity', targetId: activity.id }).expect(200)).body.usages[0].version).toBe(1);
    // Submitting the campaign is no longer blocked by the template.
    const submitted = await manager.post(`/v1/campaigns/${campaign.id}/submit`);
    expect(submitted.body.error?.code).not.toBe('content_not_approved');
    // Unlink.
    const usage = after.usages[0].id;
    await manager.delete(`/v1/templates/${template.id}/usages/${usage}`).expect(200);
  });

  it('A/B test variants: a Draft template version stops the test from being scheduled', async () => {
    const tests = (await asAdmin((client) => client.query(`SELECT t.id, t.campaign_id FROM campaigns.ab_tests t WHERE t.channel = 'whatsapp' AND t.status = 'draft' AND t.tenant_id = $1 LIMIT 1`, [LOTUS_ID]))).rows;
    const template = await createWhatsapp(marketer);
    const service = app.get((await import('./content-approval.service.js')).ContentApprovalService);
    const { Database } = await import('../../database/database.js');
    let testId: string;
    if (tests[0]) testId = tests[0].id;
    else {
      // The seeded WhatsApp test may have started: use it anyway for the rule (the gate reads usages only).
      testId = (await asAdmin((client) => client.query(`SELECT id FROM campaigns.ab_tests WHERE channel = 'whatsapp' AND tenant_id = $1 LIMIT 1`, [LOTUS_ID]))).rows[0].id;
    }
    await asAdmin((client) =>
      client.query(`INSERT INTO content.template_usages (tenant_id, item_id, version, used_by_type, used_by_id, variant, campaign_id) SELECT $1, $2, 1, 'ab_variant', t.id, 'B', t.campaign_id FROM campaigns.ab_tests t WHERE t.id = $3`, [LOTUS_ID, template.id, testId]),
    );
    const unapproved = await app.get(Database).inTenant(LOTUS_ID, (client) => service.unapproved(client, { abTestId: testId }));
    expect(unapproved).toEqual([{ itemId: template.id, name: template.name, version: 1, status: 'draft' }]);
    await expect(app.get(Database).inTenant(LOTUS_ID, (client) => service.refuseUnapproved(client, { abTestId: testId }))).rejects.toMatchObject({ code: 'content_not_approved' });
    await asAdmin((client) => client.query(`DELETE FROM content.template_usages WHERE item_id = $1`, [template.id]));
  });

  it('the seeded Diwali WhatsApp template is Approved and used by the Diwali broadcast activity', async () => {
    const detail = (await viewer.get(`/v1/templates/${SEEDED.diwaliWhatsapp}`).expect(200)).body;
    expect(detail).toMatchObject({ status: 'approved', approvedVersion: 1, can: { edit: false, comment: false, link: false } });
    expect(detail.usages).toEqual([expect.objectContaining({ targetId: DIWALI_ACTIVITY, type: 'activity', label: 'Diwali offer broadcast', versionStatus: 'approved' })]);
    expect(detail.preview.whatsapp.metaBody).toContain('{{1}}');
  });

  // ------------------------------------------------------------ comments

  it('comments: threaded per version, the author may change one for 5 minutes, then it is fixed (audited)', async () => {
    const created = await createWhatsapp(marketer);
    const first = (await manager.post(`/v1/templates/${created.id}/comments`).send({ version: 1, body: 'Could the greeting be warmer?' }).expect(201)).body;
    expect(first).toMatchObject({ canEdit: true, parentId: null, author: { name: 'Kavya Nair' } });
    const reply = (await marketer.post(`/v1/templates/${created.id}/comments`).send({ version: 1, body: 'Changed it, have a look.', parentId: first.id }).expect(201)).body;
    // Replies are one level deep and on the same version.
    await marketer.post(`/v1/templates/${created.id}/comments`).send({ version: 1, body: 'x', parentId: reply.id }).expect(400);
    await marketer.post(`/v1/templates/${created.id}/comments`).send({ version: 2, body: 'x' }).expect(400);
    await marketer.post(`/v1/templates/${created.id}/comments`).send({ version: 1, body: '   ' }).expect(400);
    // Only the author edits.
    expect((await marketer.patch(`/v1/templates/${created.id}/comments/${first.id}`).send({ body: 'Hijack' }).expect(403)).body.error.code).toBe('comment_not_author');
    const edited = (await manager.patch(`/v1/templates/${created.id}/comments/${first.id}`).send({ body: 'Could the greeting be warmer and shorter?' }).expect(200)).body;
    expect(edited).toMatchObject({ body: 'Could the greeting be warmer and shorter?', editedAt: expect.any(String) });
    const list = (await viewer.get(`/v1/templates/${created.id}/comments?version=1`).expect(200)).body;
    expect(list.items).toEqual([expect.objectContaining({ id: first.id, canEdit: false, replies: [expect.objectContaining({ id: reply.id, body: 'Changed it, have a look.' })] })]);
    // After 5 minutes the text is fixed (the API and the database both refuse).
    await asAdmin(async (client) => {
      await client.query('ALTER TABLE content.comments DISABLE TRIGGER comments_edit_window');
      await client.query(`UPDATE content.comments SET created_at = now() - interval '6 minutes' WHERE id = $1`, [first.id]);
      await client.query('ALTER TABLE content.comments ENABLE TRIGGER comments_edit_window');
    });
    expect((await manager.patch(`/v1/templates/${created.id}/comments/${first.id}`).send({ body: 'Late' }).expect(409)).body.error.code).toBe('comment_edit_window_passed');
    await expect(asAdmin((client) => client.query(`UPDATE content.comments SET body = 'Late' WHERE id = $1`, [first.id]))).rejects.toThrow(/5 minutes/);
    const entries = await auditOf(first.id);
    expect(entries.map((entry) => `${entry.action}:${entry.record_type}`)).toEqual(['create:content_comment', 'update:content_comment']);
    expect(entries[1].before).toEqual({ body: 'Could the greeting be warmer?' });
  });

  // ------------------------------------------------------------ Agency

  it('Agency: their brands only (list, create, comment); never an approver', async () => {
    const list = (await agency.get('/v1/templates').expect(200)).body;
    expect(list.items.every((item: { brand: { name: string } }) => item.brand.name === 'Lotus Home')).toBe(true);
    const kids = (await marketer.post('/v1/templates').send({ brandId: brand('Lotus Kids'), name: `Kids ${unique()}`, channel: 'push', language: 'en', body: { title: 'Hello', body: 'New toys are in.' } }).expect(201)).body;
    expect(list.items.map((item: { id: string }) => item.id)).not.toContain(kids.id);
    await agency.get(`/v1/templates/${kids.id}`).expect(404);
    await agency.post(`/v1/templates/${kids.id}/comments`).send({ version: 1, body: 'x' }).expect(404);
    await agency.post('/v1/templates').send({ brandId: brand('Lotus Kids'), name: 'x', channel: 'push', language: 'en', body: { title: 'x', body: 'x' } }).expect(400);
    const own = await createWhatsapp(agency);
    await agency.post(`/v1/templates/${own.id}/comments`).send({ version: 1, body: 'Ready for review.' }).expect(201);
    await agency.post(`/v1/templates/${own.id}/submit`).expect(200);
    const requestId = await inboxRequest(own.id);
    await agency.post(`/v1/inbox/${requestId}/approve`).send({}).expect(403);
    await manager.post(`/v1/inbox/${requestId}/approve`).send({}).expect(200);
  });
});

