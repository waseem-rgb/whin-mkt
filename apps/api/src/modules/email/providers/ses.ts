// M06-06: Amazon SES (API v2). Sends with SendEmail (POST /v2/email/outbound-emails, SigV4);
// events come from a configuration set's event destination through Amazon SNS (HTTPS
// subscription). SNS messages are verified with the SNS signing certificate (SignatureVersion 1:
// SHA1withRSA, 2: SHA256withRSA) over the documented string to sign, the certificate address must
// be an sns.<region>.amazonaws.com .pem, and the topic must be the one configured.
import { createHash, createVerify } from 'node:crypto';
import { signRequest } from './sigv4.js';
import { dmarcRecord } from './smtp.js';
import {
  addressLine,
  cut,
  type DnsRecordSpec,
  type EmailProviderAdapter,
  emailOf,
  type HttpRequestSpec,
  isoFrom,
  type NormalisedEvent,
  type OutgoingEmail,
  parseJson,
  type ProviderCredentials,
  type ProviderSettings,
  safeHeaders,
} from './types.js';

const host = (settings: ProviderSettings) => `email.${settings.region || 'us-east-1'}.amazonaws.com`;

function signed(method: 'GET' | 'POST', url: string, body: string, credentials: ProviderCredentials, now: Date, recipients: number): HttpRequestSpec {
  const headers: Record<string, string> = method === 'POST' ? { 'content-type': 'application/json' } : {};
  return {
    kind: 'http',
    method,
    url,
    body: method === 'POST' ? body : null,
    recipients,
    headers: signRequest({
      method,
      url,
      headers,
      body,
      accessKeyId: credentials.secrets.accessKeyId ?? '',
      secretAccessKey: credentials.secrets.secretAccessKey ?? '',
      region: credentials.settings.region || 'us-east-1',
      service: 'ses',
      now,
    }),
  };
}

function sendBody(email: OutgoingEmail, settings: ProviderSettings): string {
  const headers = Object.entries(safeHeaders(email.headers)).map(([Name, Value]) => ({ Name, Value }));
  return JSON.stringify({
    FromEmailAddress: addressLine(email.from),
    Destination: { ToAddresses: [addressLine(email.to)] },
    ...(email.replyTo ? { ReplyToAddresses: [email.replyTo] } : {}),
    Content: {
      Simple: {
        Subject: { Data: email.subject, Charset: 'UTF-8' },
        Body: { Text: { Data: email.text, Charset: 'UTF-8' }, Html: { Data: email.html, Charset: 'UTF-8' } },
        ...(headers.length ? { Headers: headers } : {}),
      },
    },
    ...(settings.configurationSet ? { ConfigurationSetName: settings.configurationSet } : {}),
    ...(email.metadata && Object.keys(email.metadata).length
      ? { EmailTags: Object.entries(email.metadata).map(([Name, Value]) => ({ Name, Value: Value.replace(/[^A-Za-z0-9_.@-]/g, '_').slice(0, 256) })) }
      : {}),
  });
}

/** Stand-in Easy DKIM tokens (the real ones come from SES when the identity is created). */
export function sesDkimTokens(domain: string): string[] {
  const hash = createHash('sha256').update(`ses-dkim:${domain}`).digest('hex');
  return [hash.slice(0, 32), hash.slice(32, 64), createHash('sha256').update(hash).digest('hex').slice(0, 32)];
}

const SNS_CERT_URL = /^https:\/\/sns\.[a-z0-9-]+\.amazonaws\.com(\.cn)?\/[A-Za-z0-9/_.-]+\.pem$/;

/** The SNS "string to sign" (Notification and the two confirmation types). */
export function snsStringToSign(message: Record<string, unknown>): string | null {
  const type = message.Type;
  const keys =
    type === 'Notification'
      ? ['Message', 'MessageId', ...(message.Subject !== undefined ? ['Subject'] : []), 'Timestamp', 'TopicArn', 'Type']
      : type === 'SubscriptionConfirmation' || type === 'UnsubscribeConfirmation'
        ? ['Message', 'MessageId', 'SubscribeURL', 'Timestamp', 'Token', 'TopicArn', 'Type']
        : null;
  if (!keys) return null;
  let out = '';
  for (const key of keys) {
    if (typeof message[key] !== 'string') return null;
    out += `${key}\n${message[key] as string}\n`;
  }
  return out;
}

export const sesAdapter: EmailProviderAdapter = {
  kind: 'ses',
  supportsDedicatedIp: true,
  dkimType: 'CNAME',
  // SES v2 SendEmail takes one message per call for simple content: a batch is many calls.
  maxBatch: 1,
  requiredSettings: ['region'],
  requiredSecrets: ['accessKeyId', 'secretAccessKey'],
  mainSecret: 'secretAccessKey',
  buildSend(email, credentials, now = new Date()) {
    return signed('POST', `https://${host(credentials.settings)}/v2/email/outbound-emails`, sendBody(email, credentials.settings), credentials, now, 1);
  },
  buildBatch(batch, credentials, now = new Date()) {
    return batch.recipients.map((recipient) =>
      this.buildSend({ ...batch, to: { email: recipient.email, name: recipient.name }, headers: recipient.headers, metadata: recipient.metadata }, credentials, now),
    );
  },
  buildTest(credentials, now = new Date()) {
    return signed('GET', `https://${host(credentials.settings)}/v2/email/account`, '', credentials, now, 0);
  },
  messageIdFrom(status, _headers, body) {
    const parsed = parseJson(body) as { MessageId?: unknown } | null;
    return status < 300 && typeof parsed?.MessageId === 'string' ? parsed.MessageId : null;
  },
  dnsRecords(domain, settings): DnsRecordSpec[] {
    const region = settings.region || 'us-east-1';
    return [
      ...sesDkimTokens(domain).map(
        (token): DnsRecordSpec => ({
          kind: 'dkim',
          type: 'CNAME',
          name: `${token}._domainkey.${domain}`,
          value: `${token}.dkim.amazonses.com`,
          required: true,
          check: { how: 'cname', match: `${token}.dkim.amazonses.com` },
        }),
      ),
      // Custom MAIL FROM (return path) so SPF aligns with the From domain.
      { kind: 'mx', type: 'MX', name: `bounce.${domain}`, value: `feedback-smtp.${region}.amazonses.com`, priority: 10, required: true, check: { how: 'mx', match: `feedback-smtp.${region}.amazonses.com` } },
      { kind: 'spf', type: 'TXT', name: `bounce.${domain}`, value: 'v=spf1 include:amazonses.com ~all', required: true, check: { how: 'txt_contains', match: 'include:amazonses.com' } },
      dmarcRecord(domain),
    ];
  },
  async verifyWebhook(request, keys) {
    const message = parseJson(request.rawBody) as Record<string, unknown> | null;
    if (!message || typeof message !== 'object') return { ok: false, reason: 'malformed' };
    const toSign = snsStringToSign(message);
    const certUrl = message.SigningCertURL;
    const signature = message.Signature;
    if (!toSign || typeof certUrl !== 'string' || !SNS_CERT_URL.test(certUrl) || typeof signature !== 'string') return { ok: false, reason: 'malformed' };
    if (!keys.snsTopicArn || message.TopicArn !== keys.snsTopicArn) return { ok: false, reason: 'wrong_topic' };
    if (!keys.fetchCertificate) return { ok: false, reason: 'mismatch' };
    const algorithm = message.SignatureVersion === '2' ? 'RSA-SHA256' : message.SignatureVersion === '1' ? 'RSA-SHA1' : null;
    if (!algorithm) return { ok: false, reason: 'malformed' };
    try {
      const certificate = await keys.fetchCertificate(certUrl);
      const ok = createVerify(algorithm).update(toSign, 'utf8').verify(certificate, signature, 'base64');
      return ok ? { ok: true } : { ok: false, reason: 'mismatch' };
    } catch {
      return { ok: false, reason: 'mismatch' };
    }
  },
  parseWebhook(rawBody): NormalisedEvent[] {
    const envelope = parseJson(rawBody) as Record<string, unknown> | null;
    if (!envelope || envelope.Type !== 'Notification' || typeof envelope.MessageId !== 'string' || typeof envelope.Message !== 'string') return [];
    const event = parseJson(envelope.Message) as Record<string, any> | null;
    if (!event || typeof event !== 'object') return [];
    const kind = String(event.eventType ?? event.notificationType ?? '');
    const mail = (event.mail ?? {}) as Record<string, any>;
    const messageId = cut(mail.messageId, 200);
    const base = envelope.MessageId;
    const out: NormalisedEvent[] = [];
    const add = (index: number, email: unknown, rest: Partial<NormalisedEvent> & Pick<NormalisedEvent, 'type'>) => {
      const address = emailOf(email);
      if (!address) return;
      out.push({ eventId: `${base}:${index}`, email: address, bounce: null, messageId, occurredAt: null, url: null, reason: null, ...rest });
    };
    if (kind === 'Bounce') {
      const bounce = event.bounce ?? {};
      const hard = bounce.bounceType === 'Permanent';
      (bounce.bouncedRecipients ?? []).forEach((recipient: Record<string, unknown>, index: number) =>
        add(index, recipient.emailAddress, { type: 'bounced', bounce: hard ? 'hard' : 'soft', occurredAt: isoFrom(bounce.timestamp), reason: cut(recipient.diagnosticCode ?? bounce.bounceSubType, 200) }),
      );
    } else if (kind === 'Complaint') {
      const complaint = event.complaint ?? {};
      (complaint.complainedRecipients ?? []).forEach((recipient: Record<string, unknown>, index: number) =>
        add(index, recipient.emailAddress, { type: 'complained', occurredAt: isoFrom(complaint.timestamp), reason: cut(complaint.complaintFeedbackType, 200) }),
      );
    } else if (kind === 'Delivery') {
      const delivery = event.delivery ?? {};
      (delivery.recipients ?? []).forEach((email: unknown, index: number) => add(index, email, { type: 'delivered', occurredAt: isoFrom(delivery.timestamp) }));
    } else if (kind === 'DeliveryDelay') {
      const delay = event.deliveryDelay ?? {};
      (delay.delayedRecipients ?? []).forEach((recipient: Record<string, unknown>, index: number) =>
        add(index, recipient.emailAddress, { type: 'deferred', occurredAt: isoFrom(delay.timestamp), reason: cut(delay.delayType, 200) }),
      );
    } else if (kind === 'Open' || kind === 'Click') {
      const detail = (kind === 'Open' ? event.open : event.click) ?? {};
      (mail.destination ?? []).forEach((email: unknown, index: number) =>
        add(index, email, {
          type: kind === 'Open' ? 'opened' : 'clicked',
          occurredAt: isoFrom(detail.timestamp),
          url: kind === 'Click' ? cut(detail.link, 500) : null,
          ...(kind === 'Open' ? { userAgent: cut(detail.userAgent, 300), ip: cut(detail.ipAddress, 64) } : {}),
        }),
      );
    } else if (kind === 'Subscription') {
      // SES subscription management: the person unsubscribed through SES's own link.
      (mail.destination ?? []).forEach((email: unknown, index: number) => add(index, email, { type: 'unsubscribed', occurredAt: isoFrom(event.subscription?.timestamp) }));
    }
    return out;
  },
};
