// M20-02 / M20-03: MSG91 (India) for WhatsApp and SMS. PURE like every adapter (fixtures: ./fixtures/msg91-*).
// WhatsApp: POST https://control.msg91.com/api/v5/whatsapp/whatsapp-outbound-message/bulk/ (template, JSON:
//   integrated_number, content_type "template", payload.template {name, language, to_and_components}) and
//   …/whatsapp-outbound-message/ (session text). Header `authkey`. Answer {"status":"success","request_id"}.
//   Templates: GET …/whatsapp/get-template-client/<number>; create: POST …/whatsapp/client-panel-template/.
// SMS (Flow API, the DLT route): POST https://control.msg91.com/api/v5/flow/ with the DLT template
//   (template_id = the MSG91 flow tied to the DLT template id), sender (the DLT header) and recipients;
//   the DLT entity id is registered on the MSG91 account and sent as DLT_TE_ID where the route takes it.
// Webhooks (both channels) are JSON posts without a signature: our token in the address (WD-304).
import { cut, e164, type HttpRequestSpec, isoFrom, type MessagingEvent, type OutgoingMessage, type ProviderCredentials, parseJson, type ProviderTemplate, type SendAnswer, type SendFailure, type SmsAdapter, type WebhookRequest, type WhatsAppAdapter, type AccountUpdate, type MetaTemplateStatus } from './types.js';
import { httpFailure, statusType, verifyToken } from './token-webhook.js';

export const MSG91_API = 'https://control.msg91.com/api/v5';
const RECIPIENT = /invalid (mobile|number)|not on whatsapp|blocked|dnd|opted/i;

const digits = (phone: string) => phone.replace(/^\+/, '');
const auth = (credentials: ProviderCredentials) => ({ authkey: credentials.secrets.authKey ?? '', 'content-type': 'application/json', accept: 'application/json' });

function templateStatus(value: unknown): MetaTemplateStatus | null {
  const word = typeof value === 'string' ? value.toLowerCase() : '';
  if (word === 'approved') return 'approved';
  if (word === 'pending' || word === 'in_review' || word === 'submitted') return 'pending';
  if (word === 'rejected') return 'rejected';
  if (word === 'paused') return 'paused';
  if (word === 'disabled') return 'disabled';
  return null;
}

/** MSG91's report / inbound posts: one object or a list of them. */
function parseEvents(request: WebhookRequest): MessagingEvent[] {
  const parsed = parseJson(request.rawBody);
  const items = (Array.isArray(parsed) ? parsed : parsed && typeof parsed === 'object' ? [parsed] : []) as Record<string, unknown>[];
  const out: MessagingEvent[] = [];
  for (const item of items) {
    const id = cut(item.requestId ?? item.request_id ?? item.uuid, 100);
    if (!id) continue;
    if (item.direction === 'inbound' || item.direction === '0' || item.eventName === 'inbound') {
      const phone = e164(item.customerNumber ?? item.mobile);
      if (!phone) continue;
      out.push({ eventId: `${id}:inbound`, type: 'inbound', phone, messageId: id, occurredAt: isoFrom(item.ts ?? item.timestamp), error: null, text: cut(item.text ?? item.message, 1000), mediaId: null, inboundKind: item.messageType === 'button' ? 'button' : item.messageType && item.messageType !== 'text' ? 'other' : 'text', payload: item.messageType === 'button' ? cut(item.payload, 200) : null });
      continue;
    }
    const type = statusType(item.status ?? item.eventName);
    if (!type) continue;
    out.push({ eventId: `${id}:${type}`, type, phone: e164(item.customerNumber ?? item.mobile ?? item.number), messageId: id, occurredAt: isoFrom(item.ts ?? item.timestamp ?? item.date), error: type === 'failed' ? cut(item.reason ?? item.failureReason ?? 'failed', 200) : null, text: null, mediaId: null });
  }
  return out;
}

const requestId = (answer: SendAnswer): string | null => {
  if (answer.status < 200 || answer.status >= 300) return null;
  const body = parseJson(answer.body) as { type?: unknown; status?: unknown; request_id?: unknown; message?: unknown; hasError?: unknown } | null;
  if (!body || body.hasError === true || body.type === 'error' || body.status === 'fail') return null;
  const id = body.request_id ?? (body.type === 'success' ? body.message : null);
  return typeof id === 'string' && id ? id : null;
};

const failure = (answer: SendAnswer): SendFailure => {
  if (answer.status >= 200 && answer.status < 300) {
    const text = answer.body;
    if (/authkey|authentication/i.test(text)) return 'credential_rejected';
    return RECIPIENT.test(text) ? 'recipient_rejected' : 'message_rejected';
  }
  return httpFailure(answer, RECIPIENT);
};

export const msg91WhatsAppAdapter: WhatsAppAdapter = {
  kind: 'msg91',
  channel: 'whatsapp',
  webhookAuth: 'token',
  requiredSettings: ['integratedNumber'],
  requiredSecrets: ['authKey'],
  mainSecret: 'authKey',

  buildSend(message: OutgoingMessage, credentials: ProviderCredentials): HttpRequestSpec {
    const integrated = digits(credentials.settings.integratedNumber ?? '');
    if (message.template) {
      const components = Object.fromEntries(message.template.parameters.map((value, index) => [`body_${index + 1}`, { type: 'text', value }]));
      const payload = { messaging_product: 'whatsapp', type: 'template', template: { name: message.template.name, language: { code: message.template.language, policy: 'deterministic' }, namespace: null, to_and_components: [{ to: [digits(message.to)], components }] } };
      return { method: 'POST', url: `${MSG91_API}/whatsapp/whatsapp-outbound-message/bulk/`, headers: auth(credentials), body: JSON.stringify({ integrated_number: integrated, content_type: 'template', payload }) };
    }
    const body = message.media
      ? { integrated_number: integrated, recipient_number: digits(message.to), content_type: message.media.type, attachment_url: message.media.link ?? '', caption: message.media.caption ?? '' }
      : { integrated_number: integrated, recipient_number: digits(message.to), content_type: 'text', text: message.text ?? '' };
    return { method: 'POST', url: `${MSG91_API}/whatsapp/whatsapp-outbound-message/`, headers: auth(credentials), body: JSON.stringify(body) };
  },

  messageIdFrom: requestId,
  failureOf: failure,

  buildTest(credentials: ProviderCredentials): HttpRequestSpec {
    return this.buildTemplateList(credentials);
  },

  verifyWebhook: (request, keys) => verifyToken(request, keys),
  parseWebhook: parseEvents,

  buildTemplateList(credentials: ProviderCredentials): HttpRequestSpec {
    return { method: 'GET', url: `${MSG91_API}/whatsapp/get-template-client/${encodeURIComponent(digits(credentials.settings.integratedNumber ?? ''))}`, headers: auth(credentials), body: null };
  },

  parseTemplateList(answer: SendAnswer): ProviderTemplate[] {
    const body = parseJson(answer.body) as { data?: unknown } | null;
    if (!Array.isArray(body?.data)) return [];
    const out: ProviderTemplate[] = [];
    for (const item of body.data as Record<string, unknown>[]) {
      if (typeof item.name !== 'string' || !Array.isArray(item.languages)) continue;
      for (const language of item.languages as Record<string, unknown>[]) {
        if (typeof language.language !== 'string') continue;
        out.push({ name: item.name, language: language.language, category: String(language.category ?? item.category ?? '').toLowerCase(), status: templateStatus(language.status) ?? 'pending', id: cut(language.id, 100) });
      }
    }
    return out;
  },

  buildTemplateCreate(template, credentials): HttpRequestSpec {
    return {
      method: 'POST',
      url: `${MSG91_API}/whatsapp/client-panel-template/`,
      headers: auth(credentials),
      body: JSON.stringify({ integrated_number: digits(credentials.settings.integratedNumber ?? ''), template_name: template.name, language: template.language, category: template.category.toUpperCase(), components: template.components }),
    };
  },

  parseTemplateCreate(answer: SendAnswer) {
    if (answer.status < 200 || answer.status >= 300) return null;
    const body = parseJson(answer.body) as { status?: unknown; data?: Record<string, unknown> } | null;
    if (body?.status !== 'success') return null;
    return { id: cut(body.data?.id, 100), status: templateStatus(body.data?.status) ?? 'pending', category: typeof body.data?.category === 'string' ? body.data.category.toLowerCase() : null };
  },

  buildMediaUpload(media, credentials, boundary = `whin${Date.now().toString(16)}`): HttpRequestSpec {
    const safeName = media.filename.replace(/["\r\n]/g, '');
    const head = `--${boundary}\r\nContent-Disposition: form-data; name="integrated_number"\r\n\r\n${digits(credentials.settings.integratedNumber ?? '')}\r\n--${boundary}\r\nContent-Disposition: form-data; name="media"; filename="${safeName}"\r\nContent-Type: ${media.mimeType}\r\n\r\n`;
    return { method: 'POST', url: `${MSG91_API}/whatsapp/upload-media/`, headers: { authkey: credentials.secrets.authKey ?? '', 'content-type': `multipart/form-data; boundary=${boundary}` }, body: `${head}${media.data.toString('latin1')}\r\n--${boundary}--\r\n` };
  },

  webhookChallenge: () => null,

  /** Template status reports: {"eventName":"template_status","templateName","language","status","reason"}. */
  parseAccountUpdates(request: WebhookRequest): AccountUpdate[] {
    const body = parseJson(request.rawBody) as Record<string, unknown> | null;
    if (!body || body.eventName !== 'template_status') return [];
    const status = templateStatus(body.status);
    if (!status) return [];
    return [{ eventId: `${String(body.templateName)}:${String(body.language)}:${status}:${String(body.ts ?? '')}`, kind: 'template', wabaId: null, templateId: cut(body.templateId, 100), name: cut(body.templateName, 200), language: cut(body.language, 10), status, reason: cut(body.reason, 300), category: typeof body.category === 'string' ? body.category.toLowerCase() : null }];
  },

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

export const msg91SmsAdapter: SmsAdapter = {
  kind: 'msg91',
  channel: 'sms',
  webhookAuth: 'token',
  requiredSettings: [],
  requiredSecrets: ['authKey'],
  mainSecret: 'authKey',

  /**
   * The Flow API. India: the DLT template id (DLT_TE_ID), the header (sender) and the entity id travel
   * with every message; our reference comes back in the report (CRQID).
   */
  buildSend(message: OutgoingMessage, credentials: ProviderCredentials): HttpRequestSpec {
    const recipient: Record<string, string> = { mobiles: digits(message.to), message: message.text ?? '' };
    const body: Record<string, unknown> = { template_id: message.sender?.dltTemplateId ?? '', short_url: '0', realTimeResponse: '1', recipients: [recipient], CRQID: message.reference };
    if (message.sender?.senderId) body.sender = message.sender.senderId;
    if (message.sender?.dltTemplateId) body.DLT_TE_ID = message.sender.dltTemplateId;
    if (message.sender?.dltEntityId) body.PE_ID = message.sender.dltEntityId;
    if (message.sender?.dltHeaderId) body.HEADER_ID = message.sender.dltHeaderId;
    return { method: 'POST', url: `${MSG91_API}/flow/`, headers: auth(credentials), body: JSON.stringify(body) };
  },

  messageIdFrom: requestId,
  failureOf: failure,

  /** The balance read (route 4: transactional). */
  buildTest(credentials: ProviderCredentials): HttpRequestSpec {
    return { method: 'GET', url: 'https://control.msg91.com/api/balance.php?type=4', headers: auth(credentials), body: null };
  },

  verifyWebhook: (request, keys) => verifyToken(request, keys),
  parseWebhook: parseEvents,
};
