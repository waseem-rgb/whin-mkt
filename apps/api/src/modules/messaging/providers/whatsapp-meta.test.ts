// M07-01, M07-02: the Meta Cloud API request shapes and webhook parsing added for WhatsApp numbers
// (embedded signup, health) and templates (create, status updates), with recorded fixtures; plus
// the pure template rules (Meta components, the opt-out button, the category guess). No network.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseBody } from '../../content/template-rules.js';
import { buildComponents, guessCategory, hasOptOutButton, isOptOutText, metaNameFrom, samplesFor } from '../whatsapp-template-rules.js';
import { healthOf } from '../whatsapp-numbers.service.js';
import { META_SIGNATURE_HEADER, metaCloudAdapter, metaSignature } from './meta-cloud.js';
import { mockAnswer, MOCK_META_TEMPLATES, mockWhatsAppAdapter, parseGenericAccountUpdates, signedAccountUpdate, signedGenericEvent } from './mock.js';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const URL_ = 'https://api.whin-mkt.example/v1/messaging/webhooks/00000000-0000-4000-8000-000000000001';
const SECRET = 'meta-app-secret-for-tests-only';
const signed = (raw: string) => ({ headers: { [META_SIGNATURE_HEADER]: metaSignature(SECRET, raw) }, rawBody: raw, url: URL_ });
const credentials = { settings: { phoneNumberId: '106540352242922', wabaId: '102290129340398' }, secrets: { accessToken: 'EAAG-test-token-NeverReal-WXYZ' } };

describe('Meta Cloud API: numbers and account updates (M07-01)', () => {
  it('reads a WhatsApp Business Account’s numbers with display name, review, quality and messaging tier', () => {
    const spec = metaCloudAdapter.buildPhoneNumbers(credentials);
    expect(spec).toMatchObject({ method: 'GET', url: 'https://graph.facebook.com/v21.0/102290129340398/phone_numbers?fields=id,display_phone_number,verified_name,name_status,quality_rating,messaging_limit_tier' });
    expect(spec.headers.authorization).toBe('Bearer EAAG-test-token-NeverReal-WXYZ');
    expect(metaCloudAdapter.parsePhoneNumbers({ status: 200, body: fixture('meta-phone-numbers.json') })).toEqual([
      { phoneNumberId: '106540352242922', displayPhone: '+912255550100', displayName: 'Lotus Home', nameStatus: 'approved', quality: 'GREEN', limit: 'TIER_10K' },
      { phoneNumberId: '106540352242923', displayPhone: '+912255550101', displayName: 'Lotus Home Care', nameStatus: 'pending_review', quality: 'YELLOW', limit: 'TIER_1K' },
    ]);
    expect(metaCloudAdapter.parsePhoneNumbers({ status: 401, body: '{}' })).toEqual([]);
    expect(metaCloudAdapter.buildNumberStatus(credentials).url).toBe('https://graph.facebook.com/v21.0/106540352242922?fields=id,display_phone_number,verified_name,name_status,quality_rating,messaging_limit_tier');
    expect(metaCloudAdapter.parseNumberStatus({ status: 200, body: JSON.stringify({ id: '1', quality_rating: 'RED', name_status: 'DECLINED' }) })).toMatchObject({ quality: 'RED', nameStatus: 'declined', limit: null });
  });

  it('embedded signup: the code is exchanged for a token by POST, the app secret in the body and never in the address', () => {
    const spec = metaCloudAdapter.buildTokenExchange({ code: 'AQBcode123', appId: '1234567890', appSecret: 'app-secret-never-in-url' });
    expect(spec).toMatchObject({ method: 'POST', url: 'https://graph.facebook.com/v21.0/oauth/access_token' });
    expect(spec.url).not.toContain('app-secret');
    expect(Object.fromEntries(new URLSearchParams(spec.body!))).toEqual({ client_id: '1234567890', client_secret: 'app-secret-never-in-url', code: 'AQBcode123' });
    expect(metaCloudAdapter.parseTokenExchange({ status: 200, body: fixture('meta-token-exchange.json') })).toBe('EAAG-business-token-NeverReal-1234');
    expect(metaCloudAdapter.parseTokenExchange({ status: 400, body: '{"error":{}}' })).toBeNull();
  });

  it('parses template status, category, quality and display-name updates with stable event ids', () => {
    const request = signed(fixture('meta-account-updates.json'));
    expect(metaCloudAdapter.verifyWebhook(request, { appSecret: SECRET }, new Date())).toEqual({ ok: true });
    const updates = metaCloudAdapter.parseAccountUpdates(request);
    expect(updates).toEqual([
      { eventId: 'tpl:1122334455667788:REJECTED:1764806600', kind: 'template', wabaId: '102290129340398', templateId: '1122334455667788', name: 'diwali_offer_2026', language: 'en', status: 'rejected', reason: 'INCORRECT_CATEGORY', category: null },
      { eventId: 'tpl:1122334455667799:APPROVED:1764806600', kind: 'template', wabaId: '102290129340398', templateId: '1122334455667799', name: 'order_update', language: 'hi', status: 'approved', reason: null, category: null },
      { eventId: 'quality:15550001234:FLAGGED:1764806600', kind: 'quality', wabaId: '102290129340398', phone: '+15550001234', phoneNumberId: null, quality: 'RED', limit: 'TIER_1K' },
      { eventId: 'name:15550001234:APPROVED:1764806600', kind: 'name', wabaId: '102290129340398', phone: '+15550001234', phoneNumberId: null, nameStatus: 'approved', displayName: 'Lotus Home', reason: null },
      { eventId: 'cat:1122334455667799:MARKETING:1764806600', kind: 'template', wabaId: '102290129340398', templateId: '1122334455667799', name: 'order_update', language: 'hi', status: 'approved', reason: null, category: 'marketing' },
    ]);
    // Status webhooks are not account updates, and the other way round.
    expect(metaCloudAdapter.parseWebhook(request)).toEqual([]);
    expect(metaCloudAdapter.parseAccountUpdates(signed(fixture('meta-status-delivered.json')))).toEqual([]);
  });

  it('a button reply carries its payload, the replied-to message and the number it reached', () => {
    const [reply] = metaCloudAdapter.parseWebhook(signed(fixture('meta-inbound-button.json')));
    expect(reply).toMatchObject({ type: 'inbound', text: 'Stop promotions', inboundKind: 'button', payload: 'Stop promotions', replyTo: 'wamid.HBgMOTE5ODIwMDMxNjc2FQIAERgSQzVGMTRBRTQ4RDZBMzA1QTAA', businessNumberId: '106540352242922' });
    const [, image] = metaCloudAdapter.parseWebhook(signed(fixture('meta-inbound-stop.json')));
    expect(image).toMatchObject({ inboundKind: 'media', mediaType: 'image', mediaId: '1234567890123456' });
  });
});

describe('Meta Cloud API: templates (M07-02)', () => {
  it('a template create answer gives Meta’s id, status and category; an error gives nothing', () => {
    expect(metaCloudAdapter.parseTemplateCreate({ status: 200, body: fixture('meta-template-create.json') })).toEqual({ id: '594425479261596', status: 'pending', category: 'marketing' });
    expect(metaCloudAdapter.parseTemplateCreate({ status: 400, body: '{"error":{"message":"Invalid parameter"}}' })).toBeNull();
  });

  it('builds Meta’s components: numbered placeholders with examples, footer, buttons of every kind', () => {
    const { body, problems } = parseBody('whatsapp', {
      header: 'Hi {{first_name}}',
      body: 'Dear {{first_name}}, use {{offer_code}} until {{offer_end_date}} today.',
      footer: 'Lotus Home',
      buttons: [
        { type: 'url', text: 'Shop', url: 'https://lotus-home.example/shop' },
        { type: 'phone', text: 'Call us', phone: '+912255550100' },
        { type: 'quick_reply', text: 'Stop promotions' },
      ],
    });
    expect(problems).toEqual([]);
    const samples = Object.fromEntries(samplesFor(body, 'en', 'Lotus Home').map((sample) => [sample.variable, sample.value]));
    expect(samples).toEqual({ first_name: 'Sam', offer_code: 'FEST20', offer_end_date: '15 December' });
    const spec = metaCloudAdapter.buildTemplateCreate({ name: metaNameFrom('Diwali offer (EN)!'), language: 'en', category: 'marketing', components: buildComponents('marketing', body, samples, null) }, credentials);
    expect(spec.url).toBe('https://graph.facebook.com/v21.0/102290129340398/message_templates');
    expect(JSON.parse(spec.body!)).toEqual({
      name: 'diwali_offer_en',
      language: 'en',
      category: 'MARKETING',
      components: [
        { type: 'HEADER', format: 'TEXT', text: 'Hi {{1}}', example: { header_text: ['Sam'] } },
        { type: 'BODY', text: 'Dear {{1}}, use {{2}} until {{3}} today.', example: { body_text: [['Sam', 'FEST20', '15 December']] } },
        { type: 'FOOTER', text: 'Lotus Home' },
        {
          type: 'BUTTONS',
          buttons: [
            { type: 'URL', text: 'Shop', url: 'https://lotus-home.example/shop' },
            { type: 'PHONE_NUMBER', text: 'Call us', phone_number: '+912255550100' },
            { type: 'QUICK_REPLY', text: 'Stop promotions' },
          ],
        },
      ],
    });
    // A media header carries the example handle; authentication uses Meta's fixed code template.
    expect(buildComponents('marketing', body, samples, { format: 'IMAGE', handle: 'h-1' })[0]).toEqual({ type: 'HEADER', format: 'IMAGE', example: { header_handle: ['h-1'] } });
    expect(buildComponents('authentication', body, samples, null)).toEqual([
      { type: 'BODY', add_security_recommendation: true },
      { type: 'FOOTER', code_expiration_minutes: 10 },
      { type: 'BUTTONS', buttons: [{ type: 'OTP', otp_type: 'COPY_CODE', text: 'Copy code' }] },
    ]);
  });

  it('the opt-out button in each language, and Meta names from any template name', () => {
    expect(hasOptOutButton({ body: 'x', buttons: [{ type: 'quick_reply', text: 'Stop offers', url: '' }] })).toBe(true);
    expect(hasOptOutButton({ body: 'x', buttons: [{ type: 'url', text: 'Stop', url: 'https://x.example' }] })).toBe(false);
    expect(isOptOutText('إيقاف العروض')).toBe(true);
    expect(isOptOutText('प्रचार बंद करें')).toBe(true);
    expect(isOptOutText('Yes please')).toBe(false);
    expect(metaNameFrom('رمضان كريم')).toBe('template');
    expect(metaNameFrom('  Order shipped – update #2 ')).toBe('order_shipped_update_2');
  });

  it('the category guess the fake AI answers with', () => {
    expect(guessCategory('Your OTP is 123456', false)).toMatchObject({ category: 'authentication', reasons: ['code_words'] });
    expect(guessCategory('Diwali sale: 20% off everything', true)).toMatchObject({ category: 'marketing', reasons: ['offer_words', 'opt_out_button'] });
    expect(guessCategory('Your order has been shipped', false)).toMatchObject({ category: 'utility', reasons: ['order_words', 'no_offer'] });
    expect(guessCategory('Hello', false).confidence).toBeLessThan(0.65);
  });
});

describe('the mock provider: templates and account updates (M07-01, M07-02)', () => {
  it('keeps submitted templates (pending) and lists them for "Sync now"', () => {
    const spec = mockWhatsAppAdapter.buildTemplateCreate({ name: 'mock_case_1', language: 'ar', category: 'utility', components: [] }, { settings: {}, secrets: {} });
    const answer = mockAnswer(spec, () => 'mock.abc');
    const created = mockWhatsAppAdapter.parseTemplateCreate(answer)!;
    expect(created).toMatchObject({ id: 'mock-tpl-abc', status: 'pending', category: 'utility' });
    MOCK_META_TEMPLATES.get('mock-tpl-abc')!.status = 'approved';
    const listed = mockWhatsAppAdapter.parseTemplateList(mockAnswer(mockWhatsAppAdapter.buildTemplateList({ settings: {}, secrets: {} }), () => 'x'));
    expect(listed).toContainEqual({ name: 'mock_case_1', language: 'ar', category: 'utility', status: 'approved', id: 'mock-tpl-abc' });
    MOCK_META_TEMPLATES.delete('mock-tpl-abc');
  });

  it('signs and parses account updates and button replies in the generic format', () => {
    const update = { eventId: 'sim_1', kind: 'quality' as const, wabaId: 'w1', phone: '+912255550100', phoneNumberId: 'pn1', quality: 'YELLOW' as const, limit: null };
    const request = signedAccountUpdate('whsec_test_secret_value_1234', update, URL_);
    expect(mockWhatsAppAdapter.verifyWebhook(request, { sharedSecret: 'whsec_test_secret_value_1234' }, new Date())).toEqual({ ok: true });
    expect(parseGenericAccountUpdates(request)).toEqual([update]);
    expect(mockWhatsAppAdapter.parseWebhook(request)).toEqual([]);
    const button = signedGenericEvent('s', { id: 'in_2', type: 'inbound', phone: '+919820031676', kind: 'button', text: 'Stop promotions', payload: 'WHIN_OPT_OUT' }, URL_);
    expect(mockWhatsAppAdapter.parseWebhook(button)[0]).toMatchObject({ inboundKind: 'button', payload: 'WHIN_OPT_OUT', text: 'Stop promotions' });
  });
});

describe('number health (M07-01)', () => {
  const now = new Date('2026-12-03T12:00:00Z');
  const base = { status: 'connected' as const, token_valid: true, quality_rating: 'GREEN' as const, display_name_status: 'approved' as const, last_checked_at: new Date('2026-12-03T11:00:00Z'), last_webhook_at: new Date('2026-12-03T10:00:00Z') };
  it('healthy, needs attention, not working — with the reasons', () => {
    expect(healthOf(base, now)).toEqual({ state: 'healthy', issues: [] });
    expect(healthOf({ ...base, quality_rating: 'YELLOW' }, now)).toEqual({ state: 'attention', issues: ['quality_medium'] });
    expect(healthOf({ ...base, display_name_status: 'pending_review', last_webhook_at: null }, now)).toEqual({ state: 'attention', issues: ['name_in_review', 'no_webhook'] });
    expect(healthOf({ ...base, last_webhook_at: new Date('2026-11-20T10:00:00Z') }, now).issues).toEqual(['webhook_quiet']);
    expect(healthOf({ ...base, quality_rating: 'RED' }, now)).toEqual({ state: 'failing', issues: ['quality_low'] });
    expect(healthOf({ ...base, token_valid: false }, now).state).toBe('failing');
    expect(healthOf({ ...base, status: 'disconnected' }, now)).toEqual({ state: 'failing', issues: ['disconnected'] });
  });
});
