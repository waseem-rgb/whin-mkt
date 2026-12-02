// M06-06: Mailgun (API v3). Sends with POST /v3/<domain>/messages (form-encoded, Basic api:<key>);
// a batch is one call with up to 1000 "to" and recipient-variables, so each recipient keeps its own
// List-Unsubscribe header and variables. Events: webhooks post JSON
// { signature: { timestamp, token, signature }, "event-data": {...} }; the signature is the hex
// HMAC-SHA256 of timestamp + token with the HTTP webhook signing key.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { dmarcRecord, spfRecord } from './smtp.js';
import {
  addressLine,
  chunk,
  cut,
  type DnsRecordSpec,
  type EmailProviderAdapter,
  emailOf,
  type HttpRequestSpec,
  isoFrom,
  type NormalisedEvent,
  type OutgoingBatch,
  parseJson,
  type ProviderCredentials,
  safeHeaders,
} from './types.js';

const TOLERANCE_SECONDS = 300;

const api = (credentials: ProviderCredentials) => (credentials.settings.apiRegion === 'eu' ? 'https://api.eu.mailgun.net' : 'https://api.mailgun.net');
const basic = (credentials: ProviderCredentials) => ({ authorization: `Basic ${Buffer.from(`api:${credentials.secrets.apiKey ?? ''}`).toString('base64')}` });

function messages(batch: OutgoingBatch, credentials: ProviderCredentials, sendingDomain: string): HttpRequestSpec {
  const form = new URLSearchParams();
  form.append('from', addressLine(batch.from));
  for (const recipient of batch.recipients) form.append('to', addressLine(recipient));
  form.append('subject', batch.subject);
  form.append('text', batch.text);
  form.append('html', batch.html);
  if (batch.replyTo) form.append('h:Reply-To', batch.replyTo);
  if (batch.recipients.length === 1) {
    const [only] = batch.recipients;
    for (const [name, value] of Object.entries(safeHeaders(only!.headers))) form.append(`h:${name}`, value);
    for (const [key, value] of Object.entries(only!.metadata ?? {})) form.append(`v:${key}`, value);
  } else {
    // Per-recipient values through recipient-variables (%recipient.x%).
    const headerNames = [...new Set(batch.recipients.flatMap((recipient) => Object.keys(safeHeaders(recipient.headers))))];
    const metaNames = [...new Set(batch.recipients.flatMap((recipient) => Object.keys(recipient.metadata ?? {})))];
    headerNames.forEach((name, index) => form.append(`h:${name}`, `%recipient.h${index}%`));
    metaNames.forEach((name, index) => form.append(`v:${name}`, `%recipient.v${index}%`));
    const variables: Record<string, Record<string, string>> = {};
    for (const recipient of batch.recipients) {
      const headers = safeHeaders(recipient.headers);
      const entry: Record<string, string> = {};
      headerNames.forEach((name, index) => (entry[`h${index}`] = headers[name] ?? ''));
      metaNames.forEach((name, index) => (entry[`v${index}`] = recipient.metadata?.[name] ?? ''));
      variables[recipient.email] = entry;
    }
    form.append('recipient-variables', JSON.stringify(variables));
  }
  return {
    kind: 'http',
    method: 'POST',
    url: `${api(credentials)}/v3/${encodeURIComponent(sendingDomain)}/messages`,
    headers: { ...basic(credentials), 'content-type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
    recipients: batch.recipients.length,
  };
}

const domainOf = (credentials: ProviderCredentials, from: string) => credentials.settings.mailgunDomain || from.split('@')[1] || '';

/** Stand-in DKIM public key (the real one comes from Mailgun when the domain is added). */
export function mailgunDkimKey(domain: string): string {
  return `MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQ${createHash('sha256').update(`mg:${domain}`).digest('base64').replace(/[^A-Za-z0-9]/g, '').slice(0, 40)}`;
}

export const mailgunAdapter: EmailProviderAdapter = {
  kind: 'mailgun',
  supportsDedicatedIp: true,
  dkimType: 'TXT',
  maxBatch: 1000,
  requiredSettings: [],
  requiredSecrets: ['apiKey', 'webhookSigningKey'],
  mainSecret: 'apiKey',
  buildSend(email, credentials) {
    return messages({ ...email, recipients: [{ ...email.to, headers: email.headers, metadata: email.metadata }] }, credentials, domainOf(credentials, email.from.email));
  },
  buildBatch(batch, credentials) {
    return chunk(batch.recipients, this.maxBatch).map((recipients) => messages({ ...batch, recipients }, credentials, domainOf(credentials, batch.from.email)));
  },
  buildTest(credentials) {
    const domain = credentials.settings.mailgunDomain ?? '';
    return { kind: 'http', method: 'GET', url: `${api(credentials)}/v3/domains/${encodeURIComponent(domain)}`, headers: basic(credentials), body: null, recipients: 0 };
  },
  messageIdFrom(status, _headers, body) {
    const parsed = parseJson(body) as { id?: unknown } | null;
    return status < 300 && typeof parsed?.id === 'string' ? parsed.id.replace(/^<|>$/g, '') : null;
  },
  dnsRecords(domain): DnsRecordSpec[] {
    const key = mailgunDkimKey(domain);
    return [
      spfRecord(domain, 'mailgun.org'),
      { kind: 'dkim', type: 'TXT', name: `mx._domainkey.${domain}`, value: `k=rsa; p=${key}`, required: true, check: { how: 'txt_contains', match: `p=${key}` } },
      dmarcRecord(domain),
      // Only for receiving replies and for click/open tracking: shown, not required.
      { kind: 'mx', type: 'MX', name: domain, value: 'mxa.mailgun.org', priority: 10, required: false, check: { how: 'mx', match: 'mxa.mailgun.org' } },
      { kind: 'tracking', type: 'CNAME', name: `email.${domain}`, value: 'mailgun.org', required: false, check: { how: 'cname', match: 'mailgun.org' } },
    ];
  },
  async verifyWebhook(request, keys, now) {
    const body = parseJson(request.rawBody) as { signature?: Record<string, unknown> } | null;
    const signature = body?.signature;
    const timestamp = signature?.timestamp;
    const token = signature?.token;
    const given = signature?.signature;
    if (typeof timestamp !== 'string' || !/^\d{1,12}$/.test(timestamp) || typeof token !== 'string' || typeof given !== 'string' || !/^[0-9a-f]{64}$/i.test(given)) {
      return { ok: false, reason: 'malformed' };
    }
    if (!keys.webhookSigningKey) return { ok: false, reason: 'mismatch' };
    const expected = createHmac('sha256', keys.webhookSigningKey).update(timestamp + token).digest();
    if (!timingSafeEqual(expected, Buffer.from(given, 'hex'))) return { ok: false, reason: 'mismatch' };
    if (Math.abs(now.getTime() / 1000 - Number(timestamp)) > TOLERANCE_SECONDS) return { ok: false, reason: 'too_old' };
    return { ok: true };
  },
  parseWebhook(rawBody): NormalisedEvent[] {
    const body = parseJson(rawBody) as Record<string, unknown> | null;
    const data = body?.['event-data'] as Record<string, any> | undefined;
    if (!data || typeof data !== 'object' || typeof data.id !== 'string') return [];
    const email = emailOf(data.recipient);
    const kind = String(data.event);
    const type: NormalisedEvent['type'] | null =
      kind === 'delivered' ? 'delivered' : kind === 'failed' ? 'bounced' : kind === 'opened' ? 'opened' : kind === 'clicked' ? 'clicked' : kind === 'unsubscribed' ? 'unsubscribed' : kind === 'complained' ? 'complained' : null;
    if (!type || !email) return [];
    return [
      {
        eventId: data.id.slice(0, 100),
        type,
        email,
        bounce: type === 'bounced' ? (data.severity === 'permanent' ? 'hard' : 'soft') : null,
        messageId: cut(data.message?.headers?.['message-id'], 200),
        occurredAt: isoFrom(data.timestamp),
        url: type === 'clicked' ? cut(data.url, 500) : null,
        reason: cut(data.reason ?? data['delivery-status']?.description, 200),
        ...(type === 'opened' ? { userAgent: cut(data['client-info']?.['user-agent'], 300), ip: cut(data.ip, 64) } : {}),
      },
    ];
  },
};
