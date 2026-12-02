// M06-06: Twilio SendGrid (Web API v3). Sends with POST /v3/mail/send (Bearer API key; a batch is
// one request with up to 1000 personalizations, each with its own headers and custom_args).
// Events: the Event Webhook posts a JSON array; with "Signed Event Webhook" on, it carries
// X-Twilio-Email-Event-Webhook-Signature (base64 ECDSA P-256 / SHA-256 over timestamp + raw body)
// and X-Twilio-Email-Event-Webhook-Timestamp, checked with the verification key from SendGrid.
import { createPublicKey, verify } from 'node:crypto';
import { createHash } from 'node:crypto';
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

const API = 'https://api.sendgrid.com';
export const SENDGRID_SIGNATURE_HEADER = 'x-twilio-email-event-webhook-signature';
export const SENDGRID_TIMESTAMP_HEADER = 'x-twilio-email-event-webhook-timestamp';
const TOLERANCE_SECONDS = 300;

function auth(credentials: ProviderCredentials) {
  return { authorization: `Bearer ${credentials.secrets.apiKey ?? ''}` };
}

function personalization(recipient: OutgoingBatch['recipients'][number]) {
  const headers = safeHeaders(recipient.headers);
  return {
    to: [{ email: recipient.email, ...(recipient.name ? { name: recipient.name } : {}) }],
    ...(Object.keys(headers).length ? { headers } : {}),
    ...(recipient.metadata && Object.keys(recipient.metadata).length ? { custom_args: recipient.metadata } : {}),
  };
}

function mailSend(batch: OutgoingBatch, credentials: ProviderCredentials): HttpRequestSpec {
  return {
    kind: 'http',
    method: 'POST',
    url: `${API}/v3/mail/send`,
    headers: { ...auth(credentials), 'content-type': 'application/json' },
    recipients: batch.recipients.length,
    body: JSON.stringify({
      personalizations: batch.recipients.map(personalization),
      from: { email: batch.from.email, ...(batch.from.name ? { name: batch.from.name } : {}) },
      ...(batch.replyTo ? { reply_to: { email: batch.replyTo } } : {}),
      subject: batch.subject,
      content: [
        { type: 'text/plain', value: batch.text },
        { type: 'text/html', value: batch.html },
      ],
    }),
  };
}

/** Stand-in SendGrid account number for the CNAME targets (the real ones come from SendGrid). */
export function sendgridUser(domain: string): string {
  return String(parseInt(createHash('sha256').update(`sg:${domain}`).digest('hex').slice(0, 7), 16) % 90_000_000 + 10_000_000);
}

function publicKeyOf(key: string) {
  const trimmed = key.trim();
  if (trimmed.startsWith('-----BEGIN')) return createPublicKey(trimmed);
  return createPublicKey({ key: Buffer.from(trimmed, 'base64'), format: 'der', type: 'spki' });
}

const EVENT_MAP: Record<string, NormalisedEvent['type']> = {
  delivered: 'delivered',
  bounce: 'bounced',
  deferred: 'deferred',
  open: 'opened',
  click: 'clicked',
  spamreport: 'complained',
  unsubscribe: 'unsubscribed',
  group_unsubscribe: 'unsubscribed',
};

export const sendgridAdapter: EmailProviderAdapter = {
  kind: 'sendgrid',
  supportsDedicatedIp: true,
  dkimType: 'CNAME',
  maxBatch: 1000,
  requiredSettings: [],
  requiredSecrets: ['apiKey'],
  mainSecret: 'apiKey',
  buildSend(email, credentials) {
    return mailSend({ ...email, recipients: [{ ...email.to, headers: email.headers, metadata: email.metadata }] }, credentials);
  },
  buildBatch(batch, credentials) {
    return chunk(batch.recipients, this.maxBatch).map((recipients) => mailSend({ ...batch, recipients }, credentials));
  },
  buildTest(credentials) {
    return { kind: 'http', method: 'GET', url: `${API}/v3/scopes`, headers: auth(credentials), body: null, recipients: 0 };
  },
  messageIdFrom(status, headers) {
    return status === 202 ? (headers['x-message-id'] ?? null) : null;
  },
  dnsRecords(domain): DnsRecordSpec[] {
    const user = sendgridUser(domain);
    const id = user.slice(-4);
    return [
      // Automated security: SPF and the return path ride on the em<id> CNAME.
      { kind: 'return_path', type: 'CNAME', name: `em${id}.${domain}`, value: `u${user}.wl.sendgrid.net`, required: true, check: { how: 'cname', match: `u${user}.wl.sendgrid.net` } },
      { kind: 'dkim', type: 'CNAME', name: `s1._domainkey.${domain}`, value: `s1.domainkey.u${user}.wl.sendgrid.net`, required: true, check: { how: 'cname', match: `s1.domainkey.u${user}.wl.sendgrid.net` } },
      { kind: 'dkim', type: 'CNAME', name: `s2._domainkey.${domain}`, value: `s2.domainkey.u${user}.wl.sendgrid.net`, required: true, check: { how: 'cname', match: `s2.domainkey.u${user}.wl.sendgrid.net` } },
      dmarcRecord(domain),
    ];
  },
  async verifyWebhook(request, keys, now) {
    const signature = header(request, SENDGRID_SIGNATURE_HEADER);
    const timestamp = header(request, SENDGRID_TIMESTAMP_HEADER);
    if (!signature || !timestamp || !/^\d{1,12}$/.test(timestamp)) return { ok: false, reason: 'malformed' };
    if (!keys.publicKey) return { ok: false, reason: 'mismatch' };
    let ok = false;
    try {
      ok = verify('sha256', Buffer.from(timestamp + request.rawBody, 'utf8'), publicKeyOf(keys.publicKey), Buffer.from(signature, 'base64'));
    } catch {
      ok = false;
    }
    if (!ok) return { ok: false, reason: 'mismatch' };
    if (Math.abs(now.getTime() / 1000 - Number(timestamp)) > TOLERANCE_SECONDS) return { ok: false, reason: 'too_old' };
    return { ok: true };
  },
  parseWebhook(rawBody): NormalisedEvent[] {
    const list = parseJson(rawBody);
    if (!Array.isArray(list)) return [];
    const out: NormalisedEvent[] = [];
    for (const item of list as Record<string, unknown>[]) {
      const type = EVENT_MAP[String(item?.event)];
      const email = emailOf(item?.email);
      if (!type || !email || typeof item.sg_event_id !== 'string') continue;
      out.push({
        eventId: item.sg_event_id.slice(0, 100),
        type,
        email,
        // "blocked" is SendGrid's temporary refusal; "bounce" is permanent.
        bounce: type === 'bounced' ? (item.type === 'blocked' ? 'soft' : 'hard') : null,
        messageId: cut(typeof item.sg_message_id === 'string' ? item.sg_message_id.split('.')[0] : null, 200),
        occurredAt: isoFrom(item.timestamp),
        url: type === 'clicked' ? cut(item.url, 500) : null,
        reason: cut(item.reason ?? item.response, 200),
        ...(type === 'opened' ? { machineOpen: item.sg_machine_open === true, userAgent: cut(item.useragent, 300), ip: cut(item.ip, 64) } : {}),
      });
    }
    return out;
  },
};
