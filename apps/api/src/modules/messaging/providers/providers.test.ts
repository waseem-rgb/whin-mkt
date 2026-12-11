// M07-09: the provider contract (contract.ts) against every adapter, with recorded fixtures, plus
// each adapter's own request shapes. No network.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { signWebhookBody } from '../../integrations/webhook-signature.js';
import { adapterContract, type ContractFixtures } from './contract.js';
import { META_SIGNATURE_HEADER, metaCloudAdapter, metaSignature } from './meta-cloud.js';
import { mockAnswer, mockSmsAdapter, mockWhatsAppAdapter, signedGenericEvent } from './mock.js';
import { ALL_ADAPTERS } from './registry.js';
import { TWILIO_SIGNATURE_HEADER, twilioSignature, twilioSmsAdapter } from './twilio.js';
import type { SendAnswer, SendFailure } from './types.js';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const WEBHOOK_URL = 'https://api.whin-mkt.example/v1/messaging/webhooks/00000000-0000-4000-8000-000000000001';
const errorsOf = (name: string): Partial<Record<SendFailure, SendAnswer>> => {
  const recorded = JSON.parse(fixture(name)) as Record<string, { status: number; body: unknown }>;
  const as = (key: string) => ({ status: recorded[key]!.status, body: JSON.stringify(recorded[key]!.body) });
  return { provider_throttled: as('throttled'), credential_rejected: as('credentials'), recipient_rejected: as('recipient'), message_rejected: as('message'), provider_error: as('server') };
};

// ---------------------------------------------------------------- the mock providers

const MOCK_SECRET = 'whsec_contract_mock_secret_value';
const mockFixtures = (channel: 'whatsapp' | 'sms') => (): ContractFixtures => {
  const now = new Date();
  const statusBody = JSON.stringify({
    events: [
      { id: 'evt_1', type: 'sent', createdAt: now.toISOString(), data: { phone: '+919820031676', messageId: 'mock.1' } },
      { id: 'evt_2', type: 'delivered', createdAt: now.toISOString(), data: { phone: '+919820031676', messageId: 'mock.1' } },
      { id: 'evt_3', type: 'failed', createdAt: now.toISOString(), data: { phone: '+919820031676', messageId: 'mock.2', error: 'simulated' } },
    ],
  });
  // A batch of events, signed with the same scheme as one event.
  const statusWebhook = { headers: { 'content-type': 'application/json', 'whinora-signature': signWebhookBody([MOCK_SECRET], statusBody, now) }, rawBody: statusBody, url: WEBHOOK_URL };
  return {
    credentials: { settings: {}, secrets: {} },
    keys: { sharedSecret: MOCK_SECRET },
    statusWebhook,
    statusTypes: ['sent', 'delivered', 'failed'],
    inboundStop: signedGenericEvent(MOCK_SECRET, { id: 'in_1', type: 'inbound', phone: '+919820031676', text: 'STOP' }, WEBHOOK_URL, now),
    sendOk: mockAnswer({ method: 'POST', url: `https://x.example/${channel}`, headers: {}, body: JSON.stringify({ to: '+919820031676' }) }, () => 'mock.contract-1'),
    sendOkId: 'mock.contract-1',
    sendErrors: { provider_error: mockAnswer({ method: 'POST', url: 'https://x.example', headers: {}, body: JSON.stringify({ to: '+919820031676', simulateFailure: true }) }, () => 'never'), recipient_rejected: { status: 400, body: '{}' }, provider_throttled: { status: 429, body: '{}' } },
  };
};

adapterContract('mock WhatsApp', mockWhatsAppAdapter, mockFixtures('whatsapp'));
adapterContract('mock SMS', mockSmsAdapter, mockFixtures('sms'));

// ---------------------------------------------------------------- Meta Cloud API

const META_APP_SECRET = 'meta-app-secret-for-tests-only';
const metaCredentials = { settings: { phoneNumberId: '106540352242922', wabaId: '102290129340398' }, secrets: { accessToken: 'EAAG-test-token-NeverReal-WXYZ', appSecret: META_APP_SECRET, verifyToken: 'verify-me-123' } };
const metaSigned = (raw: string) => ({ headers: { 'content-type': 'application/json', [META_SIGNATURE_HEADER]: metaSignature(META_APP_SECRET, raw) }, rawBody: raw, url: WEBHOOK_URL });

adapterContract('Meta WhatsApp Cloud API', metaCloudAdapter, () => ({
  credentials: metaCredentials,
  keys: { appSecret: META_APP_SECRET, verifyToken: 'verify-me-123' },
  statusWebhook: metaSigned(fixture('meta-status-delivered.json')),
  statusTypes: ['delivered', 'read', 'failed'],
  inboundStop: metaSigned(fixture('meta-inbound-stop.json')),
  sendOk: { status: 200, body: fixture('meta-send-ok.json') },
  sendOkId: 'wamid.HBgMOTE5ODIwMDMxNjc2FQIAERgSQzVGMTRBRTQ4RDZBMzA1QTAA',
  sendErrors: errorsOf('meta-send-errors.json'),
}));

// ---------------------------------------------------------------- Twilio-style SMS

const TWILIO_TOKEN = 'twilio-auth-token-tests-only';
const twilioSigned = (raw: string) => ({ headers: { 'content-type': 'application/x-www-form-urlencoded', [TWILIO_SIGNATURE_HEADER]: twilioSignature(TWILIO_TOKEN, WEBHOOK_URL, new URLSearchParams(raw)) }, rawBody: raw, url: WEBHOOK_URL });

adapterContract('Twilio SMS', twilioSmsAdapter, () => ({
  credentials: { settings: { accountSid: 'AC00000000000000000000000000000000' }, secrets: { authToken: TWILIO_TOKEN } },
  keys: { authToken: TWILIO_TOKEN },
  statusWebhook: twilioSigned(fixture('twilio-status-delivered.txt')),
  statusTypes: ['delivered'],
  inboundStop: twilioSigned(fixture('twilio-inbound-stop.txt')),
  sendOk: { status: 201, body: fixture('twilio-send-ok.json') },
  sendOkId: 'SM0123456789abcdef0123456789abcdef',
  sendErrors: errorsOf('twilio-send-errors.json'),
}));

describe('adapters (M07-09)', () => {
  it('every adapter in the registry has a contract run above', () => {
    expect(ALL_ADAPTERS.map((adapter) => `${adapter.channel}:${adapter.kind}`).sort()).toEqual(['sms:gupshup', 'sms:mock', 'sms:msg91', 'sms:twilio', 'whatsapp:gupshup', 'whatsapp:meta_cloud', 'whatsapp:mock', 'whatsapp:msg91']); // M20-02/03: Gupshup and MSG91 run in providers-india.test.ts
  });

  it('Meta: a template message, a text and a media message have the Cloud API shapes', () => {
    const template = metaCloudAdapter.buildSend({ channel: 'whatsapp', to: '+919820031676', template: { name: 'diwali_offer_2026', language: 'en', parameters: ['Asha'] }, reference: 'ref-1' }, metaCredentials);
    expect(template.url).toBe('https://graph.facebook.com/v21.0/106540352242922/messages');
    expect(template.headers.authorization).toBe('Bearer EAAG-test-token-NeverReal-WXYZ');
    expect(JSON.parse(template.body!)).toEqual({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: '919820031676',
      biz_opaque_callback_data: 'ref-1',
      type: 'template',
      template: { name: 'diwali_offer_2026', language: { code: 'en' }, components: [{ type: 'body', parameters: [{ type: 'text', text: 'Asha' }] }] },
    });
    const text = JSON.parse(metaCloudAdapter.buildSend({ channel: 'whatsapp', to: '+919820031676', text: 'Hello', reference: 'r' }, metaCredentials).body!);
    expect(text).toMatchObject({ type: 'text', text: { body: 'Hello', preview_url: false } });
    const media = JSON.parse(metaCloudAdapter.buildSend({ channel: 'whatsapp', to: '+919820031676', media: { type: 'image', link: 'https://cdn.lotus-home.example/a.jpg', caption: 'New' }, reference: 'r' }, metaCredentials).body!);
    expect(media).toMatchObject({ type: 'image', image: { link: 'https://cdn.lotus-home.example/a.jpg', caption: 'New' } });
  });

  it('Meta: the subscription handshake echoes the challenge only with our verify token', () => {
    const keys = { verifyToken: 'verify-me-123' };
    expect(metaCloudAdapter.webhookChallenge({ 'hub.mode': 'subscribe', 'hub.verify_token': 'verify-me-123', 'hub.challenge': '1158201444' }, keys)).toBe('1158201444');
    expect(metaCloudAdapter.webhookChallenge({ 'hub.mode': 'subscribe', 'hub.verify_token': 'wrong-token-12', 'hub.challenge': '1158201444' }, keys)).toBeNull();
    expect(metaCloudAdapter.webhookChallenge({ 'hub.mode': 'subscribe', 'hub.verify_token': 'verify-me-123', 'hub.challenge': '<script>' }, keys)).toBeNull();
  });

  it('Meta: templates list / create and media upload requests (seams for M07-02)', () => {
    expect(metaCloudAdapter.buildTemplateList(metaCredentials).url).toBe('https://graph.facebook.com/v21.0/102290129340398/message_templates?fields=id,name,status,category,language&limit=100');
    expect(metaCloudAdapter.parseTemplateList({ status: 200, body: fixture('meta-templates.json') })).toEqual([
      { name: 'diwali_offer_2026', language: 'en', category: 'marketing', status: 'approved', id: '1122334455667788' },
      { name: 'order_update', language: 'hi', category: 'utility', status: 'pending', id: '1122334455667799' },
    ]);
    const create = metaCloudAdapter.buildTemplateCreate({ name: 'new_offer', language: 'ar', category: 'marketing', components: [{ type: 'BODY', text: 'مرحبا {{1}}' }] }, metaCredentials);
    expect(JSON.parse(create.body!)).toMatchObject({ name: 'new_offer', language: 'ar', category: 'MARKETING' });
    const upload = metaCloudAdapter.buildMediaUpload({ mimeType: 'image/png', filename: 'a"b.png', data: Buffer.from('PNGDATA') }, metaCredentials, 'BOUNDARY');
    expect(upload.url).toBe('https://graph.facebook.com/v21.0/106540352242922/media');
    expect(upload.headers['content-type']).toBe('multipart/form-data; boundary=BOUNDARY');
    expect(upload.body).toContain('filename="ab.png"');
    expect(upload.body).toContain('name="messaging_product"\r\n\r\nwhatsapp');
  });

  it('Meta: the failed status keeps the error code; the inbound image keeps its media id', () => {
    const statuses = metaCloudAdapter.parseWebhook(metaSigned(fixture('meta-status-delivered.json')));
    expect(statuses[2]).toMatchObject({ type: 'failed', phone: '+919820079190', error: '131026 Message undeliverable' });
    const inbound = metaCloudAdapter.parseWebhook(metaSigned(fixture('meta-inbound-stop.json')));
    expect(inbound[1]).toMatchObject({ type: 'inbound', text: 'photo', mediaId: '1234567890123456' });
  });

  it('Twilio: form-encoded send with the sender name (or messaging service) and the status callback; failed status', () => {
    const credentials = { settings: { accountSid: 'AC00000000000000000000000000000000' }, secrets: { authToken: TWILIO_TOKEN } };
    const spec = twilioSmsAdapter.buildSend({ channel: 'sms', to: '+971501031676', text: 'Hi', sender: { senderId: 'AD-DESERT' }, reference: 'r', callbackUrl: WEBHOOK_URL }, credentials);
    expect(spec.url).toBe('https://api.twilio.com/2010-04-01/Accounts/AC00000000000000000000000000000000/Messages.json');
    expect(Object.fromEntries(new URLSearchParams(spec.body!))).toEqual({ To: '+971501031676', From: 'AD-DESERT', Body: 'Hi', StatusCallback: WEBHOOK_URL });
    expect(spec.headers.authorization).toBe(`Basic ${Buffer.from(`AC00000000000000000000000000000000:${TWILIO_TOKEN}`).toString('base64')}`);
    const viaService = twilioSmsAdapter.buildSend({ channel: 'sms', to: '+971501031676', text: 'Hi', reference: 'r' }, { ...credentials, settings: { ...credentials.settings, messagingServiceSid: 'MG00000000000000000000000000000000' } });
    expect(new URLSearchParams(viaService.body!).get('MessagingServiceSid')).toBe('MG00000000000000000000000000000000');
    expect(twilioSmsAdapter.parseWebhook(twilioSigned(fixture('twilio-status-failed.txt')))).toEqual([
      { eventId: 'SMabcdefabcdefabcdefabcdefabcdefab:undelivered', type: 'failed', phone: '+971501079190', messageId: 'SMabcdefabcdefabcdefabcdefabcdefab', occurredAt: null, error: '30003 undelivered', text: null, mediaId: null },
    ]);
    // The signature covers the address too: the same body posted to another address is refused.
    expect(twilioSmsAdapter.verifyWebhook({ ...twilioSigned(fixture('twilio-status-failed.txt')), url: `${WEBHOOK_URL}x` }, { authToken: TWILIO_TOKEN }, new Date()).ok).toBe(false);
  });
});
