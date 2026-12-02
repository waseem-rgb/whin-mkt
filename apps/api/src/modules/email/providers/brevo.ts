// M06-06: Brevo (transactional email API v3). Sends with POST /v3/smtp/email (header api-key); a
// batch without per-recipient headers uses messageVersions, otherwise one call per recipient.
// Events: Brevo's transactional webhooks are not signed; they are set up with an authentication
// token, sent as "Authorization: Bearer <token>" — the token is a secret WHIN-MKT generates and
// shows once. Brevo events have no unique id: one is made from message id, event, address, time.
import { createHash, timingSafeEqual } from 'node:crypto';
import { dmarcRecord, spfRecord } from './smtp.js';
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
  type OutgoingEmail,
  parseJson,
  type ProviderCredentials,
  safeHeaders,
} from './types.js';

const API = 'https://api.brevo.com';

function call(credentials: ProviderCredentials, body: object, recipients: number): HttpRequestSpec {
  return {
    kind: 'http',
    method: 'POST',
    url: `${API}/v3/smtp/email`,
    headers: { 'api-key': credentials.secrets.apiKey ?? '', 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body),
    recipients,
  };
}

function common(email: Omit<OutgoingEmail, 'to'>) {
  return {
    sender: { email: email.from.email, ...(email.from.name ? { name: email.from.name } : {}) },
    subject: email.subject,
    htmlContent: email.html,
    textContent: email.text,
    ...(email.replyTo ? { replyTo: { email: email.replyTo } } : {}),
  };
}

const EVENT_MAP: Record<string, { type: NormalisedEvent['type']; bounce?: 'hard' | 'soft' }> = {
  delivered: { type: 'delivered' },
  hard_bounce: { type: 'bounced', bounce: 'hard' },
  invalid_email: { type: 'bounced', bounce: 'hard' },
  soft_bounce: { type: 'bounced', bounce: 'soft' },
  blocked: { type: 'bounced', bounce: 'soft' },
  deferred: { type: 'deferred' },
  spam: { type: 'complained' },
  opened: { type: 'opened' },
  click: { type: 'clicked' },
  unsubscribed: { type: 'unsubscribed' },
};

export const brevoAdapter: EmailProviderAdapter = {
  kind: 'brevo',
  supportsDedicatedIp: true,
  dkimType: 'CNAME',
  maxBatch: 1000,
  requiredSettings: [],
  requiredSecrets: ['apiKey'],
  mainSecret: 'apiKey',
  buildSend(email, credentials) {
    const headers = safeHeaders(email.headers);
    for (const [key, value] of Object.entries(email.metadata ?? {})) headers[`X-Whin-${key}`] = value;
    return call(
      credentials,
      { ...common(email), to: [{ email: email.to.email, ...(email.to.name ? { name: email.to.name } : {}) }], ...(Object.keys(headers).length ? { headers } : {}) },
      1,
    );
  },
  buildBatch(batch, credentials) {
    const personal = batch.recipients.some((recipient) => Object.keys(recipient.headers ?? {}).length || Object.keys(recipient.metadata ?? {}).length);
    if (personal) {
      return batch.recipients.map((recipient) =>
        this.buildSend({ ...batch, to: { email: recipient.email, name: recipient.name }, headers: recipient.headers, metadata: recipient.metadata }, credentials) as HttpRequestSpec,
      );
    }
    return chunk(batch.recipients, this.maxBatch).map((recipients) =>
      call(credentials, { ...common(batch), messageVersions: recipients.map((recipient) => ({ to: [{ email: recipient.email, ...(recipient.name ? { name: recipient.name } : {}) }] })) }, recipients.length),
    );
  },
  buildTest(credentials) {
    return { kind: 'http', method: 'GET', url: `${API}/v3/account`, headers: { 'api-key': credentials.secrets.apiKey ?? '', accept: 'application/json' }, body: null, recipients: 0 };
  },
  messageIdFrom(status, _headers, body) {
    const parsed = parseJson(body) as { messageId?: unknown } | null;
    return status < 300 && typeof parsed?.messageId === 'string' ? parsed.messageId : null;
  },
  dnsRecords(domain): DnsRecordSpec[] {
    const dashed = domain.replace(/\./g, '-');
    const code = createHash('sha256').update(`brevo:${domain}`).digest('hex').slice(0, 32);
    return [
      { kind: 'verification', type: 'TXT', name: domain, value: `brevo-code:${code}`, required: true, check: { how: 'txt_contains', match: `brevo-code:${code}` } },
      { kind: 'dkim', type: 'CNAME', name: `brevo1._domainkey.${domain}`, value: `b1.${dashed}.dkim.brevo.com`, required: true, check: { how: 'cname', match: `b1.${dashed}.dkim.brevo.com` } },
      { kind: 'dkim', type: 'CNAME', name: `brevo2._domainkey.${domain}`, value: `b2.${dashed}.dkim.brevo.com`, required: true, check: { how: 'cname', match: `b2.${dashed}.dkim.brevo.com` } },
      spfRecord(domain, 'spf.brevo.com'),
      dmarcRecord(domain),
    ];
  },
  async verifyWebhook(request, keys) {
    const given = /^Bearer\s+(\S+)$/i.exec(header(request, 'authorization') ?? '')?.[1];
    if (!given) return { ok: false, reason: 'malformed' };
    if (!keys.sharedSecret) return { ok: false, reason: 'mismatch' };
    const a = createHash('sha256').update(given).digest();
    const b = createHash('sha256').update(keys.sharedSecret).digest();
    return timingSafeEqual(a, b) ? { ok: true } : { ok: false, reason: 'mismatch' };
  },
  parseWebhook(rawBody): NormalisedEvent[] {
    const parsed = parseJson(rawBody);
    const list = Array.isArray(parsed) ? parsed : [parsed];
    const out: NormalisedEvent[] = [];
    for (const item of list as Record<string, unknown>[]) {
      if (!item || typeof item !== 'object') continue;
      const mapped = EVENT_MAP[String(item.event)];
      const email = emailOf(item.email);
      if (!mapped || !email) continue;
      const messageId = cut(item['message-id'], 200);
      const when = item.ts_event ?? item.ts ?? item.date;
      const eventId = `brevo_${createHash('sha256').update(`${messageId}|${String(item.event)}|${email}|${String(when)}`).digest('hex').slice(0, 40)}`;
      out.push({
        eventId,
        type: mapped.type,
        email,
        bounce: mapped.bounce ?? null,
        messageId,
        occurredAt: isoFrom(when),
        url: mapped.type === 'clicked' ? cut(item.link, 500) : null,
        reason: cut(item.reason, 200),
        ...(mapped.type === 'opened' ? { userAgent: cut(item.user_agent, 300), ip: cut(item.ip, 64) } : {}),
      });
    }
    return out;
  },
};
