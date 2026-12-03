// M08-06 / M08-08 rules with no database: each ad platform's webhook signature and subscription
// check, reading leads (Graph API, Google webhook, LinkedIn) with their consent questions, the field
// mapping, the missed-call provider and Meta's click-to-WhatsApp referral.
import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { metaCloudAdapter } from '../messaging/providers/meta-cloud.js';
import { AD_PROVIDERS, adRefOf, applyMapping, googleProvider, isYes, linkedInProvider, metaProvider, newSecrets, noticesOf, readMetaLead, utmOf } from './ad-lead-providers.js';
import { mockMissedCallProvider } from './missed-call-providers.js';

const NOW = new Date('2026-12-03T10:00:00Z');
const hmac = (secret: string, text: string) => createHmac('sha256', secret).update(text).digest('hex');

describe('Meta Lead Ads', () => {
  const secret = 'meta-app-secret-for-tests-only-0001';
  const lead = metaProvider.sampleLead('abc123', NOW);

  it('X-Hub-Signature-256 over the raw body: right passes, changed body or wrong secret fails', () => {
    const request = metaProvider.signedDelivery(lead, secret);
    expect(request.headers['x-hub-signature-256']).toBe(`sha256=${hmac(secret, request.rawBody)}`);
    expect(metaProvider.verify(request, secret)).toEqual({ ok: true });
    expect(metaProvider.verify({ ...request, rawBody: request.rawBody.replace('Sample', 'Simple') }, secret)).toEqual({ ok: false, reason: 'mismatch' });
    expect(metaProvider.verify(request, 'another-secret-entirely-000000')).toEqual({ ok: false, reason: 'mismatch' });
    expect(metaProvider.verify({ headers: {}, rawBody: request.rawBody }, secret)).toEqual({ ok: false, reason: 'malformed' });
  });

  it('the verify handshake echoes the challenge only with our token', () => {
    const keys = { secret, verifyToken: 'vt_token_1' };
    expect(metaProvider.handshake({ 'hub.mode': 'subscribe', 'hub.verify_token': 'vt_token_1', 'hub.challenge': '12345' }, keys)).toEqual({ type: 'text', body: '12345' });
    expect(metaProvider.handshake({ 'hub.mode': 'subscribe', 'hub.verify_token': 'wrong', 'hub.challenge': '12345' }, keys)).toBeNull();
    expect(metaProvider.handshake({ 'hub.mode': 'unsubscribe', 'hub.verify_token': 'vt_token_1', 'hub.challenge': '1' }, keys)).toBeNull();
  });

  it('a mock connection reads the inline lead; a live one never does (it only learns the lead id)', () => {
    const request = metaProvider.signedDelivery(lead, secret);
    const mock = metaProvider.parse(request.rawBody, true);
    expect(mock).toHaveLength(1);
    expect(mock[0]!.lead).toMatchObject({ platformLeadId: 'mock-meta-abc123', ad: { platform: 'meta', campaignName: 'Diwali offer', formId: '880000000000001', formName: 'Diwali home makeover enquiry' } });
    expect(mock[0]!.lead!.consents).toEqual([
      { key: 'consent_email', text: 'Yes, Lotus Home may email me offers and updates.', checked: true },
      { key: 'consent_whatsapp', text: 'Yes, Lotus Home may send me offers on WhatsApp.', checked: false },
    ]);
    expect(metaProvider.parse(request.rawBody, false)).toEqual([{ platformLeadId: 'mock-meta-abc123', lead: null }]);
    expect(metaProvider.parse('{"object":"instagram"}', true)).toEqual([]);
  });

  it('reads a Graph API lead (field_data, custom disclaimer answers, the form words)', () => {
    const read = readMetaLead(
      { id: '999', created_time: '2026-12-01T10:00:00+0000', ad_id: '1', adset_id: '2', campaign_id: '3', form_id: '4', field_data: [{ name: 'email', values: ['a@example.in'] }], custom_disclaimer_responses: [{ checkbox_key: 'c1', is_checked: '1' }] },
      { name: 'Form', legal_content: { custom_disclaimer: { checkboxes: [{ key: 'c1', text: 'Email me' }] } } },
    );
    expect(read).toMatchObject({ platformLeadId: '999', fields: { email: 'a@example.in' }, consents: [{ key: 'c1', text: 'Email me', checked: true }], ad: { adId: '1', adsetId: '2', campaignId: '3', formId: '4', formName: 'Form' } });
    expect(read!.createdAt).toBe('2026-12-01T10:00:00.000Z');
  });
});

describe('Google Ads lead forms', () => {
  const key = 'gk_google_key_for_tests_01';
  const lead = googleProvider.sampleLead('def456', NOW);

  it('the webhook key in the body must match', () => {
    const request = googleProvider.signedDelivery(lead, key);
    expect(googleProvider.verify(request, key)).toEqual({ ok: true });
    expect(googleProvider.verify(request, 'gk_other_key_xxxxxxxxxxxx')).toEqual({ ok: false, reason: 'mismatch' });
    expect(googleProvider.verify({ headers: {}, rawBody: '{}' }, key)).toEqual({ ok: false, reason: 'malformed' });
    expect(googleProvider.handshake({}, { secret: key, verifyToken: null })).toBeNull();
  });

  it('columns named in the consent mapping are consent answers (the question is the wording); the rest are fields', () => {
    const request = googleProvider.signedDelivery(lead, key);
    const [notice] = noticesOf('google', request.rawBody, false, ['CONSENT_EMAIL']);
    expect(notice!.lead!.consents).toEqual([{ key: 'CONSENT_EMAIL', text: 'May we email you offers and updates?', checked: true }]);
    expect(notice!.lead!.fields.EMAIL).toBe('ad.lead.def456@example.in');
    expect(notice!.lead!.fields.CONSENT_EMAIL).toBeUndefined();
    expect(notice!.lead!.ad).toMatchObject({ platform: 'google', campaignId: '20000000001', adsetId: '150000000001', adId: '600000000001', formId: '40000000001' });
  });
});

describe('LinkedIn Lead Gen Forms', () => {
  const secret = 'linkedin-client-secret-for-tests-01';
  const lead = linkedInProvider.sampleLead('0fe987', NOW);

  it('X-LI-Signature (hmacsha256=…) over the raw body, and the challenge answer', () => {
    const request = linkedInProvider.signedDelivery(lead, secret);
    expect(request.headers['x-li-signature']).toBe(`hmacsha256=${hmac(secret, request.rawBody)}`);
    expect(linkedInProvider.verify(request, secret)).toEqual({ ok: true });
    expect(linkedInProvider.verify({ ...request, rawBody: `${request.rawBody} ` }, secret).ok).toBe(false);
    const answer = linkedInProvider.handshake({ challengeCode: 'abc' }, { secret, verifyToken: null });
    expect(JSON.parse(answer!.body)).toEqual({ challengeCode: 'abc', challengeResponse: hmac(secret, 'abc') });
  });

  it('reads the lead, its consent answers and the ad (from URNs)', () => {
    const [notice] = linkedInProvider.parse(linkedInProvider.signedDelivery(lead, secret).rawBody, true);
    expect(notice!.lead).toMatchObject({ platformLeadId: 'mock-linkedin-0fe987', ad: { campaignId: '300000001', adsetId: '600000001', adId: '900000001', formId: '7000001' }, consents: [{ key: 'consent-1', checked: true }] });
  });
});

describe('mapping, tags and secrets', () => {
  it('fills lead fields from the platform fields; answers nobody mapped go to the message', () => {
    const lead = metaProvider.sampleLead('aaaaaa', NOW);
    const mapped = applyMapping(lead, { name: 'full_name', email: 'email' });
    expect(mapped.name).toBe('Sample Lead aaaaaa');
    expect(mapped.email).toBe('ad.lead.aaaaaa@example.in');
    expect(mapped.message).toContain('city: Pune');
    expect(applyMapping(lead, AD_PROVIDERS.meta.defaultMapping)).toMatchObject({ phone: expect.stringMatching(/^\+9170000\d{5}$/), city: 'Pune', need: 'Sofa set for a new flat' });
  });

  it('UTM tags from the platform and campaign; the ad reference keeps ids and names only', () => {
    const lead = metaProvider.sampleLead('bbbbbb', NOW);
    expect(utmOf(lead)).toEqual({ utm_source: 'facebook', utm_medium: 'paid_social', utm_campaign: 'diwali-offer' });
    expect(adRefOf(lead)).toEqual({ platform: 'meta', campaignId: '120200000000001', campaignName: 'Diwali offer', adsetId: '120200000000011', adsetName: 'Pune · home owners 28-50', adId: '120200000000111', adName: 'Diwali decor carousel', formId: '880000000000001', formName: 'Diwali home makeover enquiry' });
  });

  it('new secrets: Meta gets a verify token too; answers that mean yes', () => {
    expect(newSecrets('meta').verifyToken).toMatch(/^vt_/);
    expect(newSecrets('google')).toMatchObject({ secret: expect.stringMatching(/^gk_/), verifyToken: null });
    expect(['1', 'Yes', 'true', 'نعم'].every(isYes)).toBe(true);
    expect(['', '0', 'no'].some(isYes)).toBe(false);
  });
});

describe('missed calls and click-to-WhatsApp', () => {
  it('the mock telephony provider signs and reads missed calls; an old or changed one fails', () => {
    const secret = 'whsec_missed_call_tests_0001';
    const request = mockMissedCallProvider.signedCall({ callId: 'call-1', from: '+919876500001', to: '+918000000123', calledAt: NOW.toISOString() }, secret, NOW);
    expect(mockMissedCallProvider.verify(request, secret, NOW)).toEqual({ ok: true });
    expect(mockMissedCallProvider.verify(request, secret, new Date(NOW.getTime() + 10 * 60_000))).toEqual({ ok: false, reason: 'too_old' });
    expect(mockMissedCallProvider.verify({ ...request, rawBody: request.rawBody.replace('call-1', 'call-2') }, secret, NOW).ok).toBe(false);
    expect(mockMissedCallProvider.parse(request.rawBody)).toEqual([{ callId: 'call-1', from: '+919876500001', to: '+918000000123', calledAt: NOW.toISOString() }]);
    expect(mockMissedCallProvider.parse('{"callId":"bad id!","from":"+91"}')).toEqual([]);
  });

  it("Meta's referral on a message from a click-to-WhatsApp ad is read with the message", () => {
    const body = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: '111' },
                messages: [{ id: 'wamid.1', from: '919876500002', timestamp: '1764756000', type: 'text', text: { body: 'Hi' }, referral: { source_url: 'https://fb.me/x', source_id: '120200000000222', source_type: 'ad', headline: 'Sofa sale', ctwa_clid: 'clid-1' } }],
              },
            },
          ],
        },
      ],
    });
    const [event] = metaCloudAdapter.parseWebhook({ headers: {}, rawBody: body, url: 'http://localhost' });
    expect(event!.referral).toEqual({ sourceType: 'ad', sourceId: '120200000000222', sourceUrl: 'https://fb.me/x', headline: 'Sofa sale', body: null, mediaType: null, ctwaClid: 'clid-1' });
  });
});

describe('the mock WhatsApp provider carries the referral too (Simulate › Reply from an ad)', () => {
  it('a signed generic inbound event with a referral is read with it', async () => {
    const { parseGeneric, signedGenericEvent } = await import('../messaging/providers/mock.js');
    const request = signedGenericEvent('secret-0000000000000000', { id: 'sim_1', type: 'inbound', phone: '+919876500003', text: 'Hi', kind: 'text', referral: { source_type: 'ad', source_id: '42', headline: 'Sale', ctwa_clid: 'c1' } }, 'http://localhost');
    const [event] = parseGeneric(request);
    expect(event!.referral).toMatchObject({ sourceType: 'ad', sourceId: '42', headline: 'Sale', ctwaClid: 'c1' });
  });
});
