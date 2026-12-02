// M06-06: the generic SMTP adapter (any SMTP server or relay) and the local mock adapter (which
// delivers to this copy's Mailpit). Both build nodemailer message options; delivery.ts sends them.
// Their webhooks use the generic signed format (generic.ts).
import { parseGeneric, verifyGeneric } from './generic.js';
import {
  addressLine,
  type DnsRecordSpec,
  type EmailProviderAdapter,
  type OutgoingBatch,
  type OutgoingEmail,
  type ProviderSettings,
  safeHeaders,
  type SmtpMessageSpec,
} from './types.js';

function smtpMessage(email: OutgoingEmail): SmtpMessageSpec {
  const headers = safeHeaders(email.headers);
  for (const [key, value] of Object.entries(email.metadata ?? {})) {
    if (/^[a-z0-9_]{1,40}$/i.test(key)) headers[`X-Whin-${key}`] = value.replace(/[\r\n]+/g, ' ');
  }
  return {
    kind: 'smtp',
    envelope: { from: email.from.email, to: [email.to.email] },
    message: {
      from: addressLine(email.from),
      to: addressLine(email.to),
      ...(email.replyTo ? { replyTo: email.replyTo } : {}),
      subject: email.subject,
      text: email.text,
      html: email.html,
      headers,
    },
    recipients: 1,
  };
}

/** One message per recipient: SMTP has no batch with per-recipient headers. */
function smtpBatch(batch: OutgoingBatch): SmtpMessageSpec[] {
  return batch.recipients.map((recipient) =>
    smtpMessage({ ...batch, to: { email: recipient.email, name: recipient.name }, headers: recipient.headers, metadata: recipient.metadata }),
  );
}

export function dmarcRecord(domain: string): DnsRecordSpec {
  return {
    kind: 'dmarc',
    type: 'TXT',
    name: `_dmarc.${domain}`,
    value: `v=DMARC1; p=none; rua=mailto:dmarc-reports@${domain}`,
    required: true,
    check: { how: 'txt_starts', match: 'v=DMARC1' },
  };
}

export function spfRecord(domain: string, include: string): DnsRecordSpec {
  return { kind: 'spf', type: 'TXT', name: domain, value: `v=spf1 include:${include} ~all`, required: true, check: { how: 'txt_contains', match: `include:${include}` } };
}

export const smtpAdapter: EmailProviderAdapter = {
  kind: 'smtp',
  supportsDedicatedIp: false,
  dkimType: 'TXT',
  maxBatch: 1,
  requiredSettings: ['host', 'port'],
  requiredSecrets: ['password'],
  mainSecret: 'password',
  buildSend: (email) => smtpMessage(email),
  buildBatch: (batch) => smtpBatch(batch),
  // The live test opens a connection and logs in (nodemailer verify()); nothing is sent.
  buildTest: () => ({ kind: 'smtp', envelope: { from: '', to: [] }, message: { from: '', to: '', subject: '', text: '', html: '', headers: {} }, recipients: 0 }),
  messageIdFrom: (_status, headers) => headers['message-id'] ?? null,
  dnsRecords(domain: string, settings: ProviderSettings): DnsRecordSpec[] {
    const selector = settings.dkimSelector || 'default';
    return [
      settings.spfInclude
        ? spfRecord(domain, settings.spfInclude)
        : { kind: 'spf', type: 'TXT', name: domain, value: 'v=spf1 a mx ~all', required: true, check: { how: 'txt_starts', match: 'v=spf1' } },
      // We cannot know your server's key: any DKIM key published at the selector counts.
      { kind: 'dkim', type: 'TXT', name: `${selector}._domainkey.${domain}`, value: 'v=DKIM1; k=rsa; p=<your server’s public key>', required: true, check: { how: 'txt_starts', match: 'v=DKIM1' } },
      dmarcRecord(domain),
    ];
  },
  verifyWebhook: async (request, keys, now) => verifyGeneric(request, keys, now),
  parseWebhook: parseGeneric,
};

/** Where the mock pretends its servers are (reserved .example names: RFC 2606). */
export const MOCK_DNS_HOST = 'mock-esp.whin-mkt.example';

/** The DKIM selector the mock signs with. */
const MOCK_SELECTOR = 'whin1';

export const mockAdapter: EmailProviderAdapter = {
  kind: 'mock',
  // Informational in the mock: there is no real IP.
  supportsDedicatedIp: true,
  dkimType: 'CNAME',
  maxBatch: 1,
  requiredSettings: [],
  requiredSecrets: [],
  mainSecret: null,
  buildSend: (email) => smtpMessage(email),
  buildBatch: (batch) => smtpBatch(batch),
  buildTest: () => ({ kind: 'smtp', envelope: { from: '', to: [] }, message: { from: '', to: '', subject: '', text: '', html: '', headers: {} }, recipients: 0 }),
  messageIdFrom: (_status, headers) => headers['message-id'] ?? null,
  dnsRecords(domain: string): DnsRecordSpec[] {
    return [
      spfRecord(domain, `spf.${MOCK_DNS_HOST}`),
      { kind: 'dkim', type: 'CNAME', name: `${MOCK_SELECTOR}._domainkey.${domain}`, value: `${MOCK_SELECTOR}.dkim.${MOCK_DNS_HOST}`, required: true, check: { how: 'cname', match: `${MOCK_SELECTOR}.dkim.${MOCK_DNS_HOST}` } },
      { kind: 'return_path', type: 'CNAME', name: `bounces.${domain}`, value: `return.${MOCK_DNS_HOST}`, required: true, check: { how: 'cname', match: `return.${MOCK_DNS_HOST}` } },
      dmarcRecord(domain),
    ];
  },
  verifyWebhook: async (request, keys, now) => verifyGeneric(request, keys, now),
  parseWebhook: parseGeneric,
};
