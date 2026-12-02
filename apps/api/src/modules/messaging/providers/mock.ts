// M07-09: the local mock WhatsApp and SMS providers. They build a request to a reserved address
// (.example) that the delivery layer answers in-process (nothing leaves this computer): a fake
// message id, or a provider error when the set-up says `simulateFailure` (to try failover).
// Their webhooks use WHIN's generic signed format (M00-10 signature), which the "simulate" button
// posts through the same webhook path a real provider uses:
//   Whinora-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">
//   { "id", "type": "sent|delivered|read|failed|inbound", "createdAt",
//     "data": { "phone", "messageId", "error", "text", "mediaId" } }   (or { "events": [ … ] })
import { signWebhookBody, verifyWebhookSignature } from '../../integrations/webhook-signature.js';
import {
  cut,
  e164,
  header,
  type HttpRequestSpec,
  isoFrom,
  MESSAGE_EVENT_TYPES,
  type MessageEventType,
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
  type WhatsAppAdapter,
} from './types.js';

export const MOCK_HOST = 'mock-messaging.whin-mkt.example';
export const GENERIC_SIGNATURE_HEADER = 'whinora-signature';

function buildMockSend(message: OutgoingMessage, credentials: ProviderCredentials): HttpRequestSpec {
  return {
    method: 'POST',
    url: `https://${MOCK_HOST}/${message.channel}/messages`,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      to: message.to,
      text: message.text ?? null,
      template: message.template ?? null,
      media: message.media ?? null,
      sender: message.sender ?? null,
      reference: message.reference,
      simulateFailure: credentials.settings.simulateFailure === true,
    }),
  };
}

function mockMessageId(answer: SendAnswer): string | null {
  if (answer.status < 200 || answer.status >= 300) return null;
  const body = parseJson(answer.body) as { id?: unknown } | null;
  return typeof body?.id === 'string' ? body.id : null;
}

function mockFailure(answer: SendAnswer): SendFailure {
  if (answer.status === 429) return 'provider_throttled';
  if (answer.status === 401 || answer.status === 403) return 'credential_rejected';
  if (answer.status === 400 || answer.status === 404) return 'recipient_rejected';
  if (answer.status === 422) return 'message_rejected';
  return answer.status === 0 ? 'provider_unreachable' : 'provider_error';
}

export function verifyGeneric(request: WebhookRequest, keys: WebhookKeys, now: Date): WebhookCheck {
  if (!keys.sharedSecret) return { ok: false, reason: 'mismatch' };
  return verifyWebhookSignature(header(request, GENERIC_SIGNATURE_HEADER), request.rawBody, [keys.sharedSecret], now);
}

export function parseGeneric(request: WebhookRequest): MessagingEvent[] {
  const parsed = parseJson(request.rawBody) as Record<string, unknown> | null;
  if (!parsed || typeof parsed !== 'object') return [];
  const list = Array.isArray(parsed.events) ? parsed.events : [parsed];
  const out: MessagingEvent[] = [];
  for (const item of list as Record<string, unknown>[]) {
    if (!item || typeof item !== 'object') continue;
    const data = (item.data && typeof item.data === 'object' ? item.data : {}) as Record<string, unknown>;
    const type = item.type as MessageEventType;
    if (typeof item.id !== 'string' || !/^[A-Za-z0-9._:-]{1,120}$/.test(item.id) || !(MESSAGE_EVENT_TYPES as readonly string[]).includes(type)) continue;
    out.push({
      eventId: item.id,
      type,
      phone: e164(data.phone),
      messageId: cut(data.messageId, 200),
      occurredAt: isoFrom(item.createdAt),
      error: type === 'failed' ? cut(data.error, 200) : null,
      text: type === 'inbound' ? cut(data.text, 1000) : null,
      mediaId: type === 'inbound' ? cut(data.mediaId, 200) : null,
    });
  }
  return out;
}

/** A signed generic event (the simulate button, and test fixtures). */
export function signedGenericEvent(
  secret: string,
  event: { id: string; type: MessageEventType; phone?: string; messageId?: string; error?: string; text?: string; mediaId?: string },
  url: string,
  now: Date = new Date(),
): WebhookRequest {
  const body = JSON.stringify({ id: event.id, type: event.type, createdAt: now.toISOString(), data: { phone: event.phone, messageId: event.messageId, error: event.error, text: event.text, mediaId: event.mediaId } });
  return { headers: { 'content-type': 'application/json', [GENERIC_SIGNATURE_HEADER]: signWebhookBody([secret], body, now) }, rawBody: body, url };
}

const testSpec = (channel: string): HttpRequestSpec => ({ method: 'GET', url: `https://${MOCK_HOST}/${channel}/account`, headers: {}, body: null });

export const mockSmsAdapter: SmsAdapter = {
  kind: 'mock',
  channel: 'sms',
  requiredSettings: [],
  requiredSecrets: [],
  mainSecret: null,
  buildSend: buildMockSend,
  messageIdFrom: mockMessageId,
  failureOf: mockFailure,
  buildTest: () => testSpec('sms'),
  verifyWebhook: verifyGeneric,
  parseWebhook: parseGeneric,
};

export const mockWhatsAppAdapter: WhatsAppAdapter = {
  kind: 'mock',
  channel: 'whatsapp',
  requiredSettings: [],
  requiredSecrets: [],
  mainSecret: null,
  buildSend: buildMockSend,
  messageIdFrom: mockMessageId,
  failureOf: mockFailure,
  buildTest: () => testSpec('whatsapp'),
  verifyWebhook: verifyGeneric,
  parseWebhook: parseGeneric,
  buildTemplateList: () => ({ method: 'GET', url: `https://${MOCK_HOST}/whatsapp/templates`, headers: {}, body: null }),
  parseTemplateList: (answer) => {
    const body = parseJson(answer.body) as { data?: unknown } | null;
    return Array.isArray(body?.data)
      ? (body.data as Record<string, unknown>[]).map((item) => ({ name: String(item.name), language: String(item.language), category: String(item.category), status: String(item.status), id: typeof item.id === 'string' ? item.id : null }))
      : [];
  },
  buildTemplateCreate: (template) => ({ method: 'POST', url: `https://${MOCK_HOST}/whatsapp/templates`, headers: { 'content-type': 'application/json' }, body: JSON.stringify(template) }),
  buildMediaUpload: (media) => ({ method: 'POST', url: `https://${MOCK_HOST}/whatsapp/media`, headers: { 'content-type': media.mimeType }, body: media.data.toString('base64') }),
  webhookChallenge: (query, keys) => (query['hub.mode'] === 'subscribe' && keys.verifyToken && query['hub.verify_token'] === keys.verifyToken && typeof query['hub.challenge'] === 'string' ? query['hub.challenge'] : null),
};

/** What the mock provider answers (the delivery layer calls this instead of the network). */
export function mockAnswer(spec: HttpRequestSpec, newId: () => string): SendAnswer {
  if (spec.method === 'GET') return { status: 200, body: JSON.stringify({ ok: true, data: [] }) };
  const body = parseJson(spec.body ?? '') as { simulateFailure?: boolean; to?: string } | null;
  if (body?.simulateFailure) return { status: 503, body: JSON.stringify({ error: 'simulated provider outage' }) };
  if (!e164(body?.to)) return { status: 400, body: JSON.stringify({ error: 'invalid number' }) };
  return { status: 200, body: JSON.stringify({ id: newId() }) };
}
