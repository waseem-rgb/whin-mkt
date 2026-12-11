// M20-02 / M20-03: the provider contract (contract.ts) against Gupshup and MSG91 for WhatsApp and SMS,
// with recorded fixtures, plus their template lists and DLT fields. No network.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { adapterContract, type ContractFixtures } from './contract.js';
import { gupshupSmsAdapter, gupshupWhatsAppAdapter } from './gupshup.js';
import { msg91SmsAdapter, msg91WhatsAppAdapter } from './msg91.js';
import { ALL_ADAPTERS, adapterFor } from './registry.js';
import { TOKEN_HEADER, verifyToken, webhookToken } from './token-webhook.js';
import type { SendAnswer, SendFailure } from './types.js';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const SECRET = 'whsec_india_providers_secret_value';
const URL_BASE = 'https://api.whin-mkt.example/v1/messaging/webhooks/00000000-0000-4000-8000-000000000002';
const withToken = (rawBody: string) => ({ headers: { 'content-type': 'application/json', [TOKEN_HEADER]: webhookToken(SECRET) }, rawBody, url: URL_BASE });
const answers = (name: string) => {
  const recorded = JSON.parse(fixture(name)) as Record<string, { status: number; body: unknown }>;
  const as = (key: string): SendAnswer => ({ status: recorded[key]!.status, body: JSON.stringify(recorded[key]!.body) });
  const errors: Partial<Record<SendFailure, SendAnswer>> = { provider_throttled: as('throttled'), credential_rejected: as('credentials'), recipient_rejected: as('recipient'), message_rejected: as('message'), provider_error: as('server') };
  return { ok: as('ok'), errors };
};
const DLT = { senderId: 'LOTUSH', dltEntityId: '1101000000000012345', dltHeaderId: '1105000000000067890', dltTemplateId: '1107000000000011111' };

const gupshupCredentials = { settings: { appName: 'LotusHomeApp', appId: 'a1b2c3', sourceNumber: '+918035735000' }, secrets: { apiKey: 'gs-test-api-key-NeverReal-1234' } };
const msg91Credentials = { settings: { integratedNumber: '+918035735000' }, secrets: { authKey: 'msg91-test-auth-key-NeverReal-5678' } };

adapterContract('Gupshup WhatsApp', gupshupWhatsAppAdapter, (): ContractFixtures => {
  const send = answers('gupshup-send.json');
  return { credentials: gupshupCredentials, keys: { sharedSecret: SECRET }, statusWebhook: withToken(fixture('gupshup-status.json')), statusTypes: ['delivered'], inboundStop: withToken(fixture('gupshup-inbound-stop.json')), sendOk: send.ok, sendOkId: 'ee4a68a0-1203-4c85-8dc3-49d0b3226a35', sendErrors: send.errors };
});
adapterContract('MSG91 WhatsApp', msg91WhatsAppAdapter, (): ContractFixtures => {
  const send = answers('msg91-send.json');
  return { credentials: msg91Credentials, keys: { sharedSecret: SECRET }, statusWebhook: withToken(fixture('msg91-report.json')), statusTypes: ['sent', 'delivered', 'failed'], inboundStop: withToken(fixture('msg91-inbound-stop.json')), sendOk: send.ok, sendOkId: '3466676a4c4d363536363331', sendErrors: send.errors };
});
adapterContract('Gupshup SMS', gupshupSmsAdapter, (): ContractFixtures => {
  const send = answers('gupshup-sms-send.json');
  return { credentials: gupshupCredentials, keys: { sharedSecret: SECRET }, statusWebhook: withToken(fixture('gupshup-sms-dlr.txt').trim()), statusTypes: ['delivered'], inboundStop: withToken(fixture('gupshup-sms-mo.txt').trim()), sendOk: send.ok, sendOkId: '4013820593162436609-3121', sendErrors: send.errors };
});
adapterContract('MSG91 SMS', msg91SmsAdapter, (): ContractFixtures => {
  const send = answers('msg91-send.json');
  return { credentials: msg91Credentials, keys: { sharedSecret: SECRET }, statusWebhook: withToken(fixture('msg91-report.json')), statusTypes: ['sent', 'delivered', 'failed'], inboundStop: withToken(fixture('msg91-inbound-stop.json')), sendOk: send.ok, sendOkId: '3466676a4c4d363536363331', sendErrors: send.errors };
});

describe('Gupshup and MSG91 specifics', () => {
  it('are registered for both channels', () => {
    expect(adapterFor('whatsapp', 'gupshup')).toBe(gupshupWhatsAppAdapter);
    expect(adapterFor('whatsapp', 'msg91')).toBe(msg91WhatsAppAdapter);
    expect(adapterFor('sms', 'gupshup')).toBe(gupshupSmsAdapter);
    expect(adapterFor('sms', 'msg91')).toBe(msg91SmsAdapter);
    expect(ALL_ADAPTERS).toHaveLength(8);
  });

  it('the webhook token also works from the address (?token=), never with another connection’s secret', () => {
    const token = webhookToken(SECRET);
    expect(verifyToken({ headers: {}, rawBody: '{}', url: `${URL_BASE}?token=${token}` }, { sharedSecret: SECRET })).toEqual({ ok: true });
    expect(verifyToken({ headers: {}, rawBody: '{}', url: `${URL_BASE}?token=${token}` }, { sharedSecret: 'another_connection_secret' }).ok).toBe(false);
    expect(webhookToken(SECRET)).not.toContain(SECRET.slice(6, 14));
  });

  it('Gupshup WhatsApp sends a template by its Gupshup id, with the app’s number and name, the key in a header', () => {
    const spec = gupshupWhatsAppAdapter.buildSend({ channel: 'whatsapp', to: '+919820031676', template: { name: 'diwali_offer_2026', id: '6b1ce3a2-31a4-4a7c-9d57-1c5b6b2f4d10', language: 'en', parameters: ['Asha', '20%'] }, reference: 'r1' }, gupshupCredentials);
    const form = new URLSearchParams(spec.body!);
    expect(spec.url).toBe('https://api.gupshup.io/wa/api/v1/template/msg');
    expect(spec.headers.apikey).toBe('gs-test-api-key-NeverReal-1234');
    expect([form.get('source'), form.get('destination'), form.get('src.name')]).toEqual(['918035735000', '919820031676', 'LotusHomeApp']);
    expect(JSON.parse(form.get('template')!)).toEqual({ id: '6b1ce3a2-31a4-4a7c-9d57-1c5b6b2f4d10', params: ['Asha', '20%'] });
  });

  it('template lists read the status and category of each template (Gupshup and MSG91)', () => {
    expect(gupshupWhatsAppAdapter.parseTemplateList({ status: 200, body: fixture('gupshup-templates.json') })).toEqual([
      { name: 'diwali_offer_2026', language: 'en', category: 'marketing', status: 'approved', id: '6b1ce3a2-31a4-4a7c-9d57-1c5b6b2f4d10' },
      { name: 'order_update', language: 'hi', category: 'utility', status: 'pending', id: '9f0e2c11-8b7d-4c1e-a2b3-0c7d5e6f7a81' },
      { name: 'old_promo', language: 'en', category: 'marketing', status: 'rejected', id: '1a2b3c4d-0000-4000-8000-00000000abcd' },
    ]);
    expect(msg91WhatsAppAdapter.parseTemplateList({ status: 200, body: fixture('msg91-templates.json') }).map((item) => `${item.name}/${item.language}:${item.status}:${item.category}`)).toEqual([
      'diwali_offer_2026/en:approved:marketing',
      'diwali_offer_2026/hi:pending:marketing',
      'order_update/en:approved:utility',
    ]);
  });

  it('India SMS: the DLT entity, header and template id go with every message (MSG91 and Gupshup)', () => {
    const message = { channel: 'sms' as const, to: '+919820031676', text: 'Diwali offer: 20% off. -LOTUSH', sender: DLT, reference: 'ref-9' };
    const msg91 = JSON.parse(msg91SmsAdapter.buildSend(message, msg91Credentials).body!);
    expect(msg91).toMatchObject({ sender: 'LOTUSH', DLT_TE_ID: '1107000000000011111', PE_ID: '1101000000000012345', HEADER_ID: '1105000000000067890', CRQID: 'ref-9' });
    const gupshup = new URLSearchParams(gupshupSmsAdapter.buildSend(message, gupshupCredentials).body!);
    expect([gupshup.get('mask'), gupshup.get('principalEntityId'), gupshup.get('dltTemplateId')]).toEqual(['LOTUSH', '1101000000000012345', '1107000000000011111']);
    expect(gupshupSmsAdapter.buildTest(gupshupCredentials).url).not.toContain('NeverReal');
  });
});
