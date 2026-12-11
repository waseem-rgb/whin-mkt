// M20-01: Resend (https://resend.com/docs/api-reference). Sends with POST /emails (Bearer API key);
// a batch is POST /emails/batch with up to 100 emails, each with its own headers and tags (our
// message id travels as the tag whin_message_id). The credential test reads GET /domains.
// Events: Resend posts one JSON event per request through Svix, signed with the endpoint's signing
// secret ("whsec_<base64>"): svix-signature = "v1,<base64 HMAC-SHA256 of `${svix-id}.${svix-timestamp}.${body}`>"
// (several space-separated signatures may be given), svix-timestamp within 5 minutes.
// The signing secret is a secret the admin types (webhookSigningKey); it is sealed like the API key.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { dmarcRecord } from './smtp.js';
import {
  chunk,
  cut,
  type DnsRecordSpec,
  type EmailProviderAdapter,
  emailOf,
  header,
  type HttpRequestSpec,
  isoFrom,
  type NormalisedEvent,
  type OutgoingBatch,
  parseJson,
  type ProviderCredentials,
  safeHeaders,
} from './types.js';

const API = 'https://api.resend.com';
const TOLERANCE_SECONDS = 300;
export const RESEND_REGIONS = ['us-east-1', 'eu-west-1', 'sa-east-1', 'ap-northeast-1'] as const;

function auth(credentials: ProviderCredentials) {
  return { authorization: `Bearer ${credentials.secrets.apiKey ?? ''}` };
}

/** Resend tags: names and values of ASCII letters, numbers, underscores and dashes, at most 256. */
function tagsOf(metadata: Record<string, string> | undefined): { name: string; value: string }[] {
  return Object.entries(metadata ?? {})
    .filter(([name, value]) => /^[A-Za-z0-9_-]{1,256}$/.test(name) && /^[A-Za-z0-9_-]{1,256}$/.test(value))
    .map(([name, value]) => ({ name, value }));
}

function one(batch: OutgoingBatch, recipient: OutgoingBatch['recipients'][number]) {
  const headers = safeHeaders(recipient.headers);
  const tags = tagsOf(recipient.metadata);
  const from = batch.from.name ? `${batch.from.name.replace(/["\\<>\r\n]/g, '')} <${batch.from.email}>` : batch.from.email;
  return {
    from,
    to: [recipient.email],
    subject: batch.subject,
    html: batch.html,
    text: batch.text,
    ...(batch.replyTo ? { reply_to: batch.replyTo } : {}),
    ...(Object.keys(headers).length ? { headers } : {}),
    ...(tags.length ? { tags } : {}),
  };
}

function request(path: string, body: unknown, recipients: number, credentials: ProviderCredentials): HttpRequestSpec {
  return { kind: 'http', method: 'POST', url: `${API}${path}`, headers: { ...auth(credentials), 'content-type': 'application/json' }, body: JSON.stringify(body), recipients };
}

/** The Svix secret's key bytes ("whsec_" + base64). */
function secretBytes(secret: string): Buffer | null {
  const raw = secret.trim().replace(/^whsec_/, '');
  if (!raw || !/^[A-Za-z0-9+/=]+$/.test(raw)) return null;
  return Buffer.from(raw, 'base64');
}

/** Signs a body as Resend (Svix) does: the local practice path and the tests use it. */
export function resendSignature(secret: string, id: string, timestamp: number, body: string): string {
  const key = secretBytes(secret);
  if (!key) throw new Error('Not a Resend signing secret');
  return `v1,${createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest('base64')}`;
}

const EVENT_MAP: Record<string, NormalisedEvent['type']> = {
  'email.delivered': 'delivered',
  'email.bounced': 'bounced',
  'email.complained': 'complained',
  'email.opened': 'opened',
  'email.clicked': 'clicked',
  'email.delivery_delayed': 'deferred',
};

export const resendAdapter: EmailProviderAdapter = {
  kind: 'resend',
  supportsDedicatedIp: true,
  dkimType: 'TXT',
  maxBatch: 100,
  requiredSettings: [],
  requiredSecrets: ['apiKey', 'webhookSigningKey'],
  mainSecret: 'apiKey',
  buildSend(email, credentials) {
    const batch: OutgoingBatch = { ...email, recipients: [{ ...email.to, headers: email.headers, metadata: email.metadata }] };
    return request('/emails', one(batch, batch.recipients[0]!), 1, credentials);
  },
  buildBatch(batch, credentials) {
    return chunk(batch.recipients, this.maxBatch).map((recipients) => request('/emails/batch', recipients.map((recipient) => one(batch, recipient)), recipients.length, credentials));
  },
  buildTest(credentials) {
    return { kind: 'http', method: 'GET', url: `${API}/domains`, headers: auth(credentials), body: null, recipients: 0 };
  },
  messageIdFrom(status, _headers, body) {
    if (status !== 200) return null;
    const answer = parseJson(body) as { id?: unknown; data?: { id?: unknown }[] } | null;
    if (typeof answer?.id === 'string') return answer.id;
    // A batch answers { data: [{ id }, …] }: the first id stands for the request.
    const first = Array.isArray(answer?.data) ? answer.data[0]?.id : null;
    return typeof first === 'string' ? first : null;
  },
  dnsRecords(domain, settings): DnsRecordSpec[] {
    const region = RESEND_REGIONS.includes(settings.region as (typeof RESEND_REGIONS)[number]) ? settings.region! : 'us-east-1';
    const feedback = `feedback-smtp.${region}.amazonses.com`;
    return [
      // DKIM: Resend gives the public key (p=…); the check looks for any DKIM key at the selector.
      { kind: 'dkim', type: 'TXT', name: `resend._domainkey.${domain}`, value: 'p=<the public key Resend shows for this domain>', required: true, check: { how: 'txt_starts', match: 'p=' } },
      // SPF and the bounce (return) path live on the send. subdomain.
      { kind: 'return_path', type: 'MX', name: `send.${domain}`, value: feedback, priority: 10, required: true, check: { how: 'mx', match: feedback } },
      { kind: 'spf', type: 'TXT', name: `send.${domain}`, value: 'v=spf1 include:amazonses.com ~all', required: true, check: { how: 'txt_contains', match: 'include:amazonses.com' } },
      dmarcRecord(domain),
    ];
  },
  async verifyWebhook(request, keys, now) {
    const id = header(request, 'svix-id') ?? header(request, 'webhook-id');
    const timestamp = header(request, 'svix-timestamp') ?? header(request, 'webhook-timestamp');
    const signatures = header(request, 'svix-signature') ?? header(request, 'webhook-signature');
    if (!id || !timestamp || !signatures || !/^\d{1,12}$/.test(timestamp)) return { ok: false, reason: 'malformed' };
    const key = keys.webhookSigningKey ? secretBytes(keys.webhookSigningKey) : null;
    if (!key) return { ok: false, reason: 'mismatch' };
    const expected = createHmac('sha256', key).update(`${id}.${timestamp}.${request.rawBody}`).digest();
    const ok = signatures.split(' ').some((part) => {
      const [version, value] = part.split(',');
      if (version !== 'v1' || !value || !/^[A-Za-z0-9+/=]+$/.test(value)) return false;
      const given = Buffer.from(value, 'base64');
      return given.length === expected.length && timingSafeEqual(given, expected);
    });
    if (!ok) return { ok: false, reason: 'mismatch' };
    if (Math.abs(now.getTime() / 1000 - Number(timestamp)) > TOLERANCE_SECONDS) return { ok: false, reason: 'too_old' };
    return { ok: true };
  },
  parseWebhook(rawBody): NormalisedEvent[] {
    const event = parseJson(rawBody) as { type?: unknown; created_at?: unknown; data?: Record<string, unknown> } | null;
    const type = event && typeof event.type === 'string' ? EVENT_MAP[event.type] : undefined;
    const data = event?.data;
    if (!type || !data || typeof data !== 'object') return [];
    const to = Array.isArray(data.to) ? data.to[0] : data.to;
    const email = emailOf(to);
    const messageId = cut(data.email_id, 200);
    if (!email || !messageId) return [];
    const bounce = data.bounce as { type?: unknown; message?: unknown } | undefined;
    const click = data.click as { link?: unknown } | undefined;
    const occurredAt = isoFrom(event!.created_at);
    // Resend's events carry no id of their own in the body: a stable hash of what identifies one.
    const eventId = `rs_${createHash('sha256').update(`${messageId}|${event!.type}|${occurredAt ?? ''}|${String(click?.link ?? '')}`).digest('hex').slice(0, 40)}`;
    return [
      {
        eventId,
        type,
        email,
        bounce: type === 'bounced' ? (bounce?.type === 'Transient' || bounce?.type === 'Undetermined' ? 'soft' : 'hard') : null,
        messageId,
        occurredAt,
        url: type === 'clicked' ? cut(click?.link, 500) : null,
        reason: type === 'bounced' ? cut(bounce?.message, 200) : null,
      },
    ];
  },
};
