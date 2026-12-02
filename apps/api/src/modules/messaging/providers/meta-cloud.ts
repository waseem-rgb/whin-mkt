// M07-09: WhatsApp Cloud API by Meta, direct (the default WhatsApp adapter).
// - Send: POST https://graph.facebook.com/<version>/<phone number id>/messages, Bearer token.
// - Templates: GET / POST /<WABA id>/message_templates. Media: POST /<phone number id>/media.
// - Webhooks: Meta signs the raw body with the app secret: X-Hub-Signature-256: sha256=<hex HMAC>.
//   The subscription handshake is a GET with hub.mode, hub.verify_token (ours) and hub.challenge.
//   Events: entry[].changes[].value.statuses[] (sent, delivered, read, failed) and .messages[]
//   (inbound text, buttons, media).
// Tested with recorded fixtures (./fixtures/meta-*.json); no real call is made in tests.
import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  cut,
  e164,
  header,
  type HttpRequestSpec,
  isoFrom,
  type MessagingEvent,
  type OutgoingMessage,
  type ProviderCredentials,
  type ProviderTemplate,
  parseJson,
  type SendAnswer,
  type SendFailure,
  type WebhookCheck,
  type WebhookKeys,
  type WebhookRequest,
  type WhatsAppAdapter,
} from './types.js';

export const META_GRAPH = 'https://graph.facebook.com';
export const META_DEFAULT_VERSION = 'v21.0';
export const META_SIGNATURE_HEADER = 'x-hub-signature-256';

const base = (credentials: ProviderCredentials) => `${META_GRAPH}/${credentials.settings.apiVersion ?? META_DEFAULT_VERSION}`;
const auth = (credentials: ProviderCredentials) => ({ authorization: `Bearer ${credentials.secrets.accessToken ?? ''}` });
const digits = (phone: string) => phone.replace(/^\+/, '');

/** Meta's error codes (Graph API and WhatsApp Cloud API) → what we do about them. */
const THROTTLED = new Set([4, 80007, 130429, 131048, 131056]);
const CREDENTIALS = new Set([10, 190, 200]);
const RECIPIENT = new Set([131021, 131026, 131050, 131049]);

export function metaSignature(appSecret: string, rawBody: string): string {
  return `sha256=${createHmac('sha256', appSecret).update(rawBody, 'utf8').digest('hex')}`;
}

export const metaCloudAdapter: WhatsAppAdapter = {
  kind: 'meta_cloud',
  channel: 'whatsapp',
  requiredSettings: ['phoneNumberId', 'wabaId'],
  requiredSecrets: ['accessToken', 'appSecret', 'verifyToken'],
  mainSecret: 'accessToken',

  buildSend(message: OutgoingMessage, credentials: ProviderCredentials): HttpRequestSpec {
    const payload: Record<string, unknown> = { messaging_product: 'whatsapp', recipient_type: 'individual', to: digits(message.to), biz_opaque_callback_data: message.reference };
    if (message.template) {
      payload.type = 'template';
      payload.template = {
        name: message.template.name,
        language: { code: message.template.language },
        ...(message.template.parameters.length ? { components: [{ type: 'body', parameters: message.template.parameters.map((text) => ({ type: 'text', text })) }] } : {}),
      };
    } else if (message.media) {
      payload.type = message.media.type;
      payload[message.media.type] = {
        ...(message.media.id ? { id: message.media.id } : { link: message.media.link }),
        ...(message.media.caption ? { caption: message.media.caption } : {}),
        ...(message.media.filename && message.media.type === 'document' ? { filename: message.media.filename } : {}),
      };
    } else {
      // Free text only inside the 24-hour service window (Meta refuses it otherwise: message_rejected).
      payload.type = 'text';
      payload.text = { preview_url: false, body: message.text ?? '' };
    }
    return { method: 'POST', url: `${base(credentials)}/${credentials.settings.phoneNumberId}/messages`, headers: { ...auth(credentials), 'content-type': 'application/json' }, body: JSON.stringify(payload) };
  },

  messageIdFrom(answer: SendAnswer): string | null {
    if (answer.status < 200 || answer.status >= 300) return null;
    const body = parseJson(answer.body) as { messages?: { id?: unknown }[] } | null;
    const id = body?.messages?.[0]?.id;
    return typeof id === 'string' ? id : null;
  },

  failureOf(answer: SendAnswer): SendFailure {
    if (answer.status === 0) return 'provider_unreachable';
    if (answer.status >= 500) return 'provider_error';
    const code = Number((parseJson(answer.body) as { error?: { code?: unknown } } | null)?.error?.code);
    if (answer.status === 429 || THROTTLED.has(code)) return 'provider_throttled';
    if (answer.status === 401 || answer.status === 403 || CREDENTIALS.has(code)) return 'credential_rejected';
    if (RECIPIENT.has(code)) return 'recipient_rejected';
    return 'message_rejected';
  },

  buildTest(credentials: ProviderCredentials): HttpRequestSpec {
    return { method: 'GET', url: `${base(credentials)}/${credentials.settings.phoneNumberId}?fields=display_phone_number,verified_name,quality_rating`, headers: auth(credentials), body: null };
  },

  verifyWebhook(request: WebhookRequest, keys: WebhookKeys): WebhookCheck {
    const given = header(request, META_SIGNATURE_HEADER);
    if (!given || !/^sha256=[0-9a-f]{64}$/i.test(given)) return { ok: false, reason: 'malformed' };
    if (!keys.appSecret) return { ok: false, reason: 'mismatch' };
    const expected = Buffer.from(metaSignature(keys.appSecret, request.rawBody).slice(7), 'hex');
    const actual = Buffer.from(given.slice(7), 'hex');
    return actual.length === expected.length && timingSafeEqual(actual, expected) ? { ok: true } : { ok: false, reason: 'mismatch' };
  },

  parseWebhook(request: WebhookRequest): MessagingEvent[] {
    const parsed = parseJson(request.rawBody) as { object?: unknown; entry?: unknown } | null;
    if (!parsed || parsed.object !== 'whatsapp_business_account' || !Array.isArray(parsed.entry)) return [];
    const out: MessagingEvent[] = [];
    for (const entry of parsed.entry as { changes?: unknown }[]) {
      for (const change of (Array.isArray(entry?.changes) ? entry.changes : []) as { field?: unknown; value?: Record<string, unknown> }[]) {
        if (change?.field !== 'messages' || !change.value) continue;
        for (const status of (Array.isArray(change.value.statuses) ? change.value.statuses : []) as Record<string, unknown>[]) {
          const type = status.status;
          if (typeof status.id !== 'string' || (type !== 'sent' && type !== 'delivered' && type !== 'read' && type !== 'failed')) continue;
          const error = Array.isArray(status.errors) ? (status.errors[0] as { code?: unknown; title?: unknown } | undefined) : undefined;
          out.push({
            eventId: `${status.id}:${type}`.slice(0, 200),
            type,
            phone: e164(status.recipient_id),
            messageId: cut(status.id, 200),
            occurredAt: isoFrom(status.timestamp),
            error: type === 'failed' ? cut(error ? `${error.code ?? ''} ${error.title ?? ''}`.trim() : 'failed', 200) : null,
            text: null,
            mediaId: null,
          });
        }
        for (const message of (Array.isArray(change.value.messages) ? change.value.messages : []) as Record<string, unknown>[]) {
          if (typeof message.id !== 'string') continue;
          const kind = message.type;
          const textOf = (): string | null => {
            if (kind === 'text') return cut((message.text as { body?: unknown } | undefined)?.body, 1000);
            if (kind === 'button') return cut((message.button as { text?: unknown } | undefined)?.text, 1000);
            if (kind === 'interactive') {
              const interactive = message.interactive as { button_reply?: { title?: unknown }; list_reply?: { title?: unknown } } | undefined;
              return cut(interactive?.button_reply?.title ?? interactive?.list_reply?.title, 1000);
            }
            const media = (typeof kind === 'string' ? message[kind] : undefined) as { caption?: unknown } | undefined;
            return cut(media?.caption, 1000);
          };
          const media = typeof kind === 'string' && ['image', 'document', 'video', 'audio', 'sticker'].includes(kind) ? (message[kind] as { id?: unknown } | undefined) : undefined;
          out.push({ eventId: message.id.slice(0, 200), type: 'inbound', phone: e164(message.from), messageId: cut(message.id, 200), occurredAt: isoFrom(message.timestamp), error: null, text: textOf(), mediaId: cut(media?.id, 200) });
        }
      }
    }
    return out;
  },

  buildTemplateList(credentials: ProviderCredentials): HttpRequestSpec {
    return { method: 'GET', url: `${base(credentials)}/${credentials.settings.wabaId}/message_templates?fields=id,name,status,category,language&limit=100`, headers: auth(credentials), body: null };
  },

  parseTemplateList(answer: SendAnswer): ProviderTemplate[] {
    const body = parseJson(answer.body) as { data?: unknown } | null;
    if (!Array.isArray(body?.data)) return [];
    return (body.data as Record<string, unknown>[])
      .filter((item) => typeof item.name === 'string' && typeof item.language === 'string')
      .map((item) => ({ name: item.name as string, language: item.language as string, category: String(item.category ?? '').toLowerCase(), status: String(item.status ?? '').toLowerCase(), id: typeof item.id === 'string' ? item.id : null }));
  },

  buildTemplateCreate(template, credentials): HttpRequestSpec {
    return {
      method: 'POST',
      url: `${base(credentials)}/${credentials.settings.wabaId}/message_templates`,
      headers: { ...auth(credentials), 'content-type': 'application/json' },
      body: JSON.stringify({ name: template.name, language: template.language, category: template.category.toUpperCase(), components: template.components }),
    };
  },

  buildMediaUpload(media, credentials, boundary = `whin${Date.now().toString(16)}`): HttpRequestSpec {
    const safeName = media.filename.replace(/["\r\n]/g, '');
    const head = `--${boundary}\r\nContent-Disposition: form-data; name="messaging_product"\r\n\r\nwhatsapp\r\n--${boundary}\r\nContent-Disposition: form-data; name="type"\r\n\r\n${media.mimeType}\r\n--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${safeName}"\r\nContent-Type: ${media.mimeType}\r\n\r\n`;
    // The body is text here: binary files go base64 through the delivery layer later (M07-02); fixtures use text.
    return { method: 'POST', url: `${base(credentials)}/${credentials.settings.phoneNumberId}/media`, headers: { ...auth(credentials), 'content-type': `multipart/form-data; boundary=${boundary}` }, body: `${head}${media.data.toString('latin1')}\r\n--${boundary}--\r\n` };
  },

  webhookChallenge(query: Record<string, unknown>, keys: WebhookKeys): string | null {
    if (query['hub.mode'] !== 'subscribe' || !keys.verifyToken || typeof query['hub.verify_token'] !== 'string') return null;
    const given = Buffer.from(query['hub.verify_token']);
    const expected = Buffer.from(keys.verifyToken);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
    const challenge = query['hub.challenge'];
    return typeof challenge === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(challenge) ? challenge : null;
  },
};
