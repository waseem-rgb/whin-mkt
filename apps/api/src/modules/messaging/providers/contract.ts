// M07-09: the contract every WhatsApp / SMS adapter must pass (run by providers.test.ts against the
// mock and every real adapter, with recorded fixtures; no network). A new adapter adds its fixtures
// and one `adapterContract(...)` line.
import { describe, expect, it } from 'vitest';
import type { MessageEventType, MessagingAdapter, ProviderCredentials, SendAnswer, SendFailure, WebhookKeys, WebhookRequest } from './types.js';
import { FAILOVER_ON, MESSAGE_EVENT_TYPES } from './types.js';

export type ContractFixtures = {
  credentials: ProviderCredentials;
  keys: WebhookKeys;
  /** A recorded status webhook (signed) and the event types it holds, in order. */
  statusWebhook: WebhookRequest;
  statusTypes: MessageEventType[];
  /** A recorded inbound "STOP" (signed). */
  inboundStop: WebhookRequest;
  /** A recorded successful send answer and the provider id in it. */
  sendOk: SendAnswer;
  sendOkId: string;
  /** Recorded failed answers by what they must mean. */
  sendErrors: Partial<Record<SendFailure, SendAnswer>>;
};

const TO = '+919820031676';

export function adapterContract(name: string, adapter: MessagingAdapter, fixtures: () => ContractFixtures): void {
  describe(`provider contract: ${name}`, () => {
    it('declares what it needs, and its main secret is one it needs', () => {
      expect(['whatsapp', 'sms']).toContain(adapter.channel);
      if (adapter.mainSecret) expect(adapter.requiredSecrets).toContain(adapter.mainSecret);
    });

    it('builds an https send request to the recipient, with our reference where the provider takes one, and never sends it', () => {
      const f = fixtures();
      const message =
        adapter.channel === 'whatsapp'
          ? { channel: 'whatsapp' as const, to: TO, template: { name: 'diwali_offer_2026', language: 'en', parameters: ['Asha', '20%'] }, reference: 'msg-ref-1' }
          : { channel: 'sms' as const, to: TO, text: 'Diwali offer: 20% off. Reply STOP to opt out', sender: { senderId: 'LOTUSH', dltEntityId: '1101000000000012345', dltHeaderId: '1105000000000067890', dltTemplateId: '1107000000000011111' }, reference: 'msg-ref-1', callbackUrl: 'https://api.whin-mkt.example/v1/messaging/webhooks/x' };
      const spec = adapter.buildSend(message, f.credentials);
      expect(spec.method).toBe('POST');
      expect(spec.url).toMatch(/^https:\/\//);
      expect(spec.body ?? '').toMatch(/919820031676/);
      // A secret never appears in the address.
      for (const secret of Object.values(f.credentials.secrets)) if (secret) expect(spec.url).not.toContain(secret);
    });

    it('reads the provider id from a successful answer and nothing from a failed one', () => {
      const f = fixtures();
      expect(adapter.messageIdFrom(f.sendOk)).toBe(f.sendOkId);
      for (const answer of Object.values(f.sendErrors)) expect(adapter.messageIdFrom(answer!)).toBeNull();
    });

    it('classifies failed answers; only provider-side failures may fail over', () => {
      const f = fixtures();
      for (const [expected, answer] of Object.entries(f.sendErrors)) expect(adapter.failureOf(answer!), expected).toBe(expected);
      expect(adapter.failureOf({ status: 0, body: '' })).toBe('provider_unreachable');
      expect(FAILOVER_ON).not.toContain('recipient_rejected');
      expect(FAILOVER_ON).not.toContain('message_rejected');
    });

    it('accepts a correctly signed webhook and refuses a changed body, a missing signature and the wrong key', () => {
      const f = fixtures();
      const now = new Date();
      expect(adapter.verifyWebhook(f.statusWebhook, f.keys, now)).toEqual({ ok: true });
      // M20-02: providers that do not sign bodies prove themselves with our token in the address (WD-304).
      if (adapter.webhookAuth !== 'token') expect(adapter.verifyWebhook({ ...f.statusWebhook, rawBody: `${f.statusWebhook.rawBody} ` }, f.keys, now).ok).toBe(false);
      expect(adapter.verifyWebhook({ ...f.statusWebhook, headers: { 'content-type': 'application/json' } }, f.keys, now).ok).toBe(false);
      expect(adapter.verifyWebhook(f.statusWebhook, { sharedSecret: 'another-secret-xyz', appSecret: 'another-secret-xyz', authToken: 'another-secret-xyz' }, now).ok).toBe(false);
    });

    it('parses status events into the normalised types, with stable event ids (a replay gives the same ids)', () => {
      const f = fixtures();
      const events = adapter.parseWebhook(f.statusWebhook);
      expect(events.map((event) => event.type)).toEqual(f.statusTypes);
      for (const event of events) {
        expect(MESSAGE_EVENT_TYPES).toContain(event.type);
        expect(event.eventId.length).toBeGreaterThan(0);
        expect(event.messageId).toBeTruthy();
        if (event.phone) expect(event.phone).toMatch(/^\+[1-9]\d{6,14}$/);
        expect(event.text).toBeNull();
      }
      expect(adapter.parseWebhook(f.statusWebhook).map((event) => event.eventId)).toEqual(events.map((event) => event.eventId));
      expect(new Set(events.map((event) => event.eventId)).size).toBe(events.length);
    });

    it('parses an inbound STOP with the sender number and the text (for the keyword check)', () => {
      const f = fixtures();
      const [stop] = adapter.parseWebhook(f.inboundStop);
      expect(stop).toMatchObject({ type: 'inbound', text: 'STOP' });
      expect(stop!.phone).toMatch(/^\+[1-9]\d{6,14}$/);
    });

    it('ignores bodies that are not its events', () => {
      expect(adapter.parseWebhook({ headers: {}, rawBody: 'not json', url: 'https://api.whin-mkt.example/x' })).toEqual([]);
      expect(adapter.parseWebhook({ headers: {}, rawBody: '{}', url: 'https://api.whin-mkt.example/x' })).toEqual([]);
    });

    it('builds a credential test request (a read, not a send)', () => {
      const spec = adapter.buildTest(fixtures().credentials);
      expect(spec.method).toBe('GET');
      expect(spec.url).toMatch(/^https:\/\//);
    });
  });
}
