// M20-02 / M20-03: Gupshup (India) for WhatsApp and SMS. PURE like every adapter: it builds the
// requests and reads the answers and webhooks; the delivery layer sends (live only with the
// company's Live sending switch on, M20-01). Tested with recorded fixtures only (./fixtures/gupshup-*).
// WhatsApp (Gupshup WhatsApp API):
// - Template message: POST https://api.gupshup.io/wa/api/v1/template/msg (form: channel, source,
//   destination, src.name, template={"id","params"}); session text: POST …/wa/api/v1/msg
//   (message={"type":"text","text"}). Header `apikey`. Answer 202 {"status":"submitted","messageId"}.
// - Templates: GET https://api.gupshup.io/sm/api/v1/template/list/<appName>; create: POST …/template/add/<appName>.
// - Webhooks (v2): {"type":"message-event","payload":{"id","gsId","type":"sent|delivered|read|failed|enqueued","destination"}},
//   {"type":"message","payload":{"source","type":"text","payload":{"text"}}}, {"type":"template-event",…}.
// SMS (Gupshup Enterprise SMS): POST https://enterprise.smsgupshup.com/GatewayAPI/rest (form: method=SendMessage,
//   send_to, msg, userid, password, auth_scheme=plain, principalEntityId, dltTemplateId, mask); delivery
//   reports and replies are form posts.
// Neither signs its webhooks: the callback address carries our token (token-webhook.ts, WD-304).
import { cut, e164, type HttpRequestSpec, isoFrom, type MessagingEvent, type OutgoingMessage, type ProviderCredentials, parseJson, type ProviderTemplate, type SendAnswer, type SendFailure, type SmsAdapter, type WebhookRequest, type WhatsAppAdapter, type AccountUpdate, type MetaTemplateStatus } from './types.js';
import { httpFailure, statusType, verifyToken } from './token-webhook.js';

export const GUPSHUP_API = 'https://api.gupshup.io';
export const GUPSHUP_SMS_API = 'https://enterprise.smsgupshup.com/GatewayAPI/rest';
const RECIPIENT = /invalid destination|not a valid|does not exist|not on whatsapp|opted out|blocked/i;

const digits = (phone: string) => phone.replace(/^\+/, '');
const form = (values: Record<string, string>) => new URLSearchParams(values).toString();
const apikey = (credentials: ProviderCredentials) => ({ apikey: credentials.secrets.apiKey ?? '' });

function templateStatus(value: unknown): MetaTemplateStatus | null {
  const word = typeof value === 'string' ? value.toLowerCase() : '';
  if (word === 'approved' || word === 'enabled') return 'approved';
  if (word === 'pending' || word === 'submitted') return 'pending';
  if (word === 'rejected' || word === 'failed') return 'rejected';
  if (word === 'paused') return 'paused';
  if (word === 'disabled' || word === 'deleted') return 'disabled';
  return null;
}

/** Gupshup's events (WhatsApp v2 and SMS delivery reports share the "message-event" shape here). */
function parseEvents(request: WebhookRequest): MessagingEvent[] {
  const body = parseJson(request.rawBody) as { type?: unknown; timestamp?: unknown; payload?: Record<string, unknown> } | null;
  const payload = body?.payload;
  if (!payload || typeof payload !== 'object') return [];
  if (body.type === 'message-event') {
    const type = statusType(payload.type);
    const messageId = cut(payload.gsId, 100) ?? cut(payload.id, 100);
    if (!type || !messageId) return [];
    const inner = (payload.payload ?? {}) as Record<string, unknown>;
    return [{ eventId: `${messageId}:${type}`, type, phone: e164(payload.destination), messageId, occurredAt: isoFrom(body.timestamp), error: type === 'failed' ? cut(`${inner.code ?? ''} ${inner.reason ?? 'failed'}`.trim(), 200) : null, text: null, mediaId: null }];
  }
  if (body.type === 'message') {
    const id = cut(payload.id, 100);
    const phone = e164(payload.source ?? (payload.sender as Record<string, unknown> | undefined)?.phone);
    if (!id || !phone) return [];
    const inner = (payload.payload ?? {}) as Record<string, unknown>;
    const kind = payload.type === 'text' ? 'text' : payload.type === 'button_reply' || payload.type === 'quick_reply' ? 'button' : ['image', 'video', 'document', 'audio', 'sticker'].includes(String(payload.type)) ? 'media' : 'other';
    return [{ eventId: `${id}:inbound`, type: 'inbound', phone, messageId: id, occurredAt: isoFrom(body.timestamp), error: null, text: cut(inner.text ?? inner.title, 1000), mediaId: null, inboundKind: kind, payload: kind === 'button' ? cut(inner.postbackText ?? inner.id, 200) : null }];
  }
  return [];
}

export const gupshupWhatsAppAdapter: WhatsAppAdapter = {
  kind: 'gupshup',
  channel: 'whatsapp',
  webhookAuth: 'token',
  requiredSettings: ['appName', 'sourceNumber'],
  requiredSecrets: ['apiKey'],
  mainSecret: 'apiKey',

  buildSend(message: OutgoingMessage, credentials: ProviderCredentials): HttpRequestSpec {
    const common = { channel: 'whatsapp', source: digits(credentials.settings.sourceNumber ?? ''), destination: digits(message.to), 'src.name': credentials.settings.appName ?? '' };
    const headers = { ...apikey(credentials), 'content-type': 'application/x-www-form-urlencoded' };
    if (message.template) {
      return { method: 'POST', url: `${GUPSHUP_API}/wa/api/v1/template/msg`, headers, body: form({ ...common, template: JSON.stringify({ id: message.template.id ?? message.template.name, params: message.template.parameters }) }) };
    }
    const content = message.media ? { type: message.media.type, url: message.media.link ?? '', caption: message.media.caption ?? '' } : { type: 'text', text: message.text ?? '' };
    return { method: 'POST', url: `${GUPSHUP_API}/wa/api/v1/msg`, headers, body: form({ ...common, message: JSON.stringify(content) }) };
  },

  messageIdFrom(answer: SendAnswer): string | null {
    if (answer.status < 200 || answer.status >= 300) return null;
    const body = parseJson(answer.body) as { status?: unknown; messageId?: unknown } | null;
    return body?.status === 'submitted' && typeof body.messageId === 'string' ? body.messageId : null;
  },

  failureOf: (answer: SendAnswer): SendFailure => httpFailure(answer, RECIPIENT),

  buildTest(credentials: ProviderCredentials): HttpRequestSpec {
    return this.buildTemplateList(credentials);
  },

  verifyWebhook: (request, keys) => verifyToken(request, keys),
  parseWebhook: parseEvents,

  buildTemplateList(credentials: ProviderCredentials): HttpRequestSpec {
    return { method: 'GET', url: `${GUPSHUP_API}/sm/api/v1/template/list/${encodeURIComponent(credentials.settings.appName ?? '')}`, headers: apikey(credentials), body: null };
  },

  parseTemplateList(answer: SendAnswer): ProviderTemplate[] {
    const body = parseJson(answer.body) as { templates?: unknown } | null;
    if (!Array.isArray(body?.templates)) return [];
    return (body.templates as Record<string, unknown>[])
      .filter((item) => typeof item.elementName === 'string' && typeof item.languageCode === 'string')
      .map((item) => ({ name: item.elementName as string, language: item.languageCode as string, category: String(item.category ?? '').toLowerCase(), status: templateStatus(item.status) ?? 'pending', id: cut(item.id, 100) }));
  },

  buildTemplateCreate(template, credentials): HttpRequestSpec {
    const body = (template.components.find((part) => (part as { type?: string }).type === 'BODY') as { text?: string } | undefined)?.text ?? '';
    return {
      method: 'POST',
      url: `${GUPSHUP_API}/sm/api/v1/template/add/${encodeURIComponent(credentials.settings.appName ?? '')}`,
      headers: { ...apikey(credentials), 'content-type': 'application/x-www-form-urlencoded' },
      body: form({ elementName: template.name, languageCode: template.language, category: template.category.toUpperCase(), templateType: 'TEXT', content: body, vertical: 'marketing' }),
    };
  },

  parseTemplateCreate(answer: SendAnswer) {
    if (answer.status < 200 || answer.status >= 300) return null;
    const body = parseJson(answer.body) as { status?: unknown; template?: Record<string, unknown> } | null;
    if (body?.status !== 'success' || !body.template) return null;
    return { id: cut(body.template.id, 100), status: templateStatus(body.template.status) ?? 'pending', category: typeof body.template.category === 'string' ? body.template.category.toLowerCase() : null };
  },

  buildMediaUpload(media, credentials, boundary = `whin${Date.now().toString(16)}`): HttpRequestSpec {
    const safeName = media.filename.replace(/["\r\n]/g, '');
    const head = `--${boundary}\r\nContent-Disposition: form-data; name="file_type"\r\n\r\n${media.mimeType}\r\n--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${safeName}"\r\nContent-Type: ${media.mimeType}\r\n\r\n`;
    return { method: 'POST', url: `${GUPSHUP_API}/wa/${encodeURIComponent(credentials.settings.appId ?? '')}/upload/media`, headers: { ...apikey(credentials), 'content-type': `multipart/form-data; boundary=${boundary}` }, body: `${head}${media.data.toString('latin1')}\r\n--${boundary}--\r\n` };
  },

  /** No GET handshake: Gupshup posts straight away. */
  webhookChallenge: () => null,

  parseAccountUpdates(request: WebhookRequest): AccountUpdate[] {
    const body = parseJson(request.rawBody) as { type?: unknown; payload?: Record<string, unknown>; timestamp?: unknown } | null;
    if (body?.type !== 'template-event' || !body.payload) return [];
    const status = templateStatus(body.payload.status);
    if (!status) return [];
    const id = cut(body.payload.id, 100);
    return [{ eventId: `${id ?? body.payload.elementName}:${status}:${String(body.timestamp ?? '')}`, kind: 'template', wabaId: null, templateId: id, name: cut(body.payload.elementName, 200), language: cut(body.payload.languageCode, 10), status, reason: cut(body.payload.rejectedReason, 300), category: typeof body.payload.category === 'string' ? body.payload.category.toLowerCase() : null }];
  },

  /** Number health is Meta's (M07-01); Gupshup's set-up shows its number as entered. */
  buildNumberStatus(credentials: ProviderCredentials): HttpRequestSpec {
    return this.buildTemplateList(credentials);
  },
  parseNumberStatus: () => null,
  buildPhoneNumbers(credentials: ProviderCredentials): HttpRequestSpec {
    return this.buildTemplateList(credentials);
  },
  parsePhoneNumbers: () => [],
  buildTokenExchange(): HttpRequestSpec {
    throw new Error('Embedded signup is Meta only');
  },
  parseTokenExchange: () => null,
};

export const gupshupSmsAdapter: SmsAdapter = {
  kind: 'gupshup',
  channel: 'sms',
  webhookAuth: 'token',
  requiredSettings: ['appName'],
  requiredSecrets: ['apiKey'],
  mainSecret: 'apiKey',

  /** India: the DLT entity (principalEntityId), template id and header (mask) go with every message. */
  buildSend(message: OutgoingMessage, credentials: ProviderCredentials): HttpRequestSpec {
    const values: Record<string, string> = {
      method: 'SendMessage',
      send_to: digits(message.to),
      msg: message.text ?? '',
      msg_type: 'TEXT',
      userid: credentials.settings.appName ?? '',
      password: credentials.secrets.apiKey ?? '',
      auth_scheme: 'plain',
      v: '1.1',
      format: 'json',
    };
    if (message.sender?.senderId) values.mask = message.sender.senderId;
    if (message.sender?.dltEntityId) values.principalEntityId = message.sender.dltEntityId;
    if (message.sender?.dltTemplateId) values.dltTemplateId = message.sender.dltTemplateId;
    return { method: 'POST', url: GUPSHUP_SMS_API, headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form(values) };
  },

  messageIdFrom(answer: SendAnswer): string | null {
    if (answer.status < 200 || answer.status >= 300) return null;
    const body = parseJson(answer.body) as { response?: { status?: unknown; id?: unknown } } | null;
    return body?.response?.status === 'success' && body.response.id !== undefined ? String(body.response.id) : null;
  },

  failureOf(answer: SendAnswer): SendFailure {
    if (answer.status >= 200 && answer.status < 300) {
      const details = String((parseJson(answer.body) as { response?: { details?: unknown } } | null)?.response?.details ?? '');
      if (/authentication|password/i.test(details)) return 'credential_rejected';
      if (RECIPIENT.test(details) || /dnd|number/i.test(details)) return 'recipient_rejected';
      return 'message_rejected';
    }
    return httpFailure(answer, RECIPIENT);
  },

  /** The balance read; the user id and password go as HTTP Basic, never in the address. */
  buildTest(credentials: ProviderCredentials): HttpRequestSpec {
    return { method: 'GET', url: `${GUPSHUP_SMS_API}?method=GetAccountBalance&auth_scheme=plain&format=json`, headers: { authorization: `Basic ${Buffer.from(`${credentials.settings.appName ?? ''}:${credentials.secrets.apiKey ?? ''}`).toString('base64')}` }, body: null };
  },

  verifyWebhook: (request, keys) => verifyToken(request, keys),

  /**
   * Delivery reports are form posts: externalId (the id from the send answer), status SUCCESS / FAIL,
   * phoneNo, deliveredTS, cause. Replies (MO): msgid, mobile, message.
   */
  parseWebhook(request: WebhookRequest): MessagingEvent[] {
    const fields = new URLSearchParams(request.rawBody);
    const id = fields.get('externalId');
    if (id && /^[A-Za-z0-9-]{4,64}$/.test(id)) {
      const status = (fields.get('status') ?? '').toUpperCase();
      const type = status === 'SUCCESS' ? 'delivered' : status === 'FAIL' ? 'failed' : null;
      if (!type) return [];
      return [{ eventId: `${id}:${type}`, type, phone: e164(fields.get('phoneNo')), messageId: id, occurredAt: isoFrom(fields.get('deliveredTS')), error: type === 'failed' ? cut(fields.get('cause') ?? 'failed', 200) : null, text: null, mediaId: null }];
    }
    const mo = fields.get('msgid');
    const phone = e164(fields.get('mobile'));
    if (mo && /^[A-Za-z0-9-]{4,64}$/.test(mo) && phone) return [{ eventId: `${mo}:inbound`, type: 'inbound', phone, messageId: mo, occurredAt: null, error: null, text: cut(fields.get('message'), 1000), mediaId: null }];
    return [];
  },
};
