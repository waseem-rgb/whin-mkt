// M07-09: a Twilio-style SMS gateway (the first SMS adapter shape; the owner has not chosen the
// gateways yet). Programmable Messaging REST API:
// - Send: POST https://api.twilio.com/2010-04-01/Accounts/<AccountSid>/Messages.json, form encoded
//   (To, From or MessagingServiceSid, Body, StatusCallback), HTTP Basic <AccountSid>:<AuthToken>.
// - Webhooks (status callbacks and inbound messages) are form encoded and signed:
//   X-Twilio-Signature = base64(HMAC-SHA1(AuthToken, <full URL> + every parameter name and value,
//   sorted by name)).
// India: Twilio passes the DLT ids registered on the sender; the Compliance guard has already
// checked them on our side. Tested with recorded fixtures only (./fixtures/twilio-*.txt).
import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  cut,
  e164,
  header,
  type HttpRequestSpec,
  type MessagingEvent,
  type OutgoingMessage,
  type ProviderCredentials,
  parseJson,
  type SendAnswer,
  type SendFailure,
  type SmsAdapter,
  type WebhookCheck,
  type WebhookKeys,
  type WebhookRequest,
} from './types.js';

export const TWILIO_API = 'https://api.twilio.com/2010-04-01';
export const TWILIO_SIGNATURE_HEADER = 'x-twilio-signature';

const THROTTLED = new Set([14107, 20429, 30022]);
const CREDENTIALS = new Set([20003, 20005]);
const RECIPIENT = new Set([21211, 21408, 21610, 21612, 21614, 30003, 30005, 30006]);

const basic = (credentials: ProviderCredentials) => ({
  authorization: `Basic ${Buffer.from(`${credentials.settings.accountSid ?? ''}:${credentials.secrets.authToken ?? ''}`).toString('base64')}`,
});

/** Twilio's signature over the URL and the sorted form parameters. */
export function twilioSignature(authToken: string, url: string, params: URLSearchParams): string {
  const keys = [...new Set(params.keys())].sort();
  const data = keys.reduce((text, key) => text + key + params.getAll(key).join(''), url);
  return createHmac('sha1', authToken).update(data, 'utf8').digest('base64');
}

export const twilioSmsAdapter: SmsAdapter = {
  kind: 'twilio',
  channel: 'sms',
  requiredSettings: ['accountSid'],
  requiredSecrets: ['authToken'],
  mainSecret: 'authToken',

  buildSend(message: OutgoingMessage, credentials: ProviderCredentials): HttpRequestSpec {
    const form = new URLSearchParams();
    form.set('To', message.to);
    if (credentials.settings.messagingServiceSid) form.set('MessagingServiceSid', credentials.settings.messagingServiceSid);
    else form.set('From', message.sender?.senderId ?? '');
    form.set('Body', message.text ?? '');
    if (message.callbackUrl) form.set('StatusCallback', message.callbackUrl);
    return {
      method: 'POST',
      url: `${TWILIO_API}/Accounts/${credentials.settings.accountSid}/Messages.json`,
      headers: { ...basic(credentials), 'content-type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    };
  },

  messageIdFrom(answer: SendAnswer): string | null {
    if (answer.status < 200 || answer.status >= 300) return null;
    const sid = (parseJson(answer.body) as { sid?: unknown } | null)?.sid;
    return typeof sid === 'string' ? sid : null;
  },

  failureOf(answer: SendAnswer): SendFailure {
    if (answer.status === 0) return 'provider_unreachable';
    if (answer.status >= 500) return 'provider_error';
    const code = Number((parseJson(answer.body) as { code?: unknown } | null)?.code);
    if (answer.status === 429 || THROTTLED.has(code)) return 'provider_throttled';
    if (answer.status === 401 || answer.status === 403 || CREDENTIALS.has(code)) return 'credential_rejected';
    if (RECIPIENT.has(code)) return 'recipient_rejected';
    return 'message_rejected';
  },

  buildTest(credentials: ProviderCredentials): HttpRequestSpec {
    return { method: 'GET', url: `${TWILIO_API}/Accounts/${credentials.settings.accountSid}.json`, headers: basic(credentials), body: null };
  },

  verifyWebhook(request: WebhookRequest, keys: WebhookKeys): WebhookCheck {
    const given = header(request, TWILIO_SIGNATURE_HEADER);
    if (!given || !/^[A-Za-z0-9+/]{27}=$/.test(given)) return { ok: false, reason: 'malformed' };
    if (!keys.authToken) return { ok: false, reason: 'mismatch' };
    const expected = Buffer.from(twilioSignature(keys.authToken, request.url, new URLSearchParams(request.rawBody)));
    const actual = Buffer.from(given);
    return actual.length === expected.length && timingSafeEqual(actual, expected) ? { ok: true } : { ok: false, reason: 'mismatch' };
  },

  parseWebhook(request: WebhookRequest): MessagingEvent[] {
    const form = new URLSearchParams(request.rawBody);
    const sid = form.get('MessageSid') ?? form.get('SmsSid');
    if (!sid || !/^[A-Za-z0-9]{10,64}$/.test(sid)) return [];
    const status = (form.get('MessageStatus') ?? form.get('SmsStatus') ?? '').toLowerCase();
    if (status === 'received' || (!status && form.has('Body'))) {
      const media = form.get('MediaUrl0');
      return [{ eventId: `${sid}:inbound`, type: 'inbound', phone: e164(form.get('From')), messageId: sid, occurredAt: null, error: null, text: cut(form.get('Body'), 1000), mediaId: cut(media, 200) }];
    }
    const type = status === 'sent' ? 'sent' : status === 'delivered' ? 'delivered' : status === 'read' ? 'read' : status === 'failed' || status === 'undelivered' ? 'failed' : null;
    if (!type) return [];
    const error = form.get('ErrorCode');
    return [{ eventId: `${sid}:${status}`, type, phone: e164(form.get('To')), messageId: sid, occurredAt: null, error: type === 'failed' ? cut(error ? `${error} ${status}` : status, 200) : null, text: null, mediaId: null }];
  },
};
