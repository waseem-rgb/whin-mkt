// M06-06: the email provider adapter interface (docs/integrations/email-providers.md). One adapter
// per provider (Amazon SES, SendGrid, Brevo, Mailgun), a generic SMTP adapter and the local mock.
// Adapters are pure: they BUILD requests and PARSE / VERIFY webhooks; the delivery layer
// (delivery.ts) runs the requests. So every adapter is tested with fixtures and no network.

export const PROVIDERS = ['mock', 'ses', 'sendgrid', 'brevo', 'mailgun', 'smtp', 'resend'] as const;
export type ProviderKind = (typeof PROVIDERS)[number];
export const isProvider = (value: unknown): value is ProviderKind => typeof value === 'string' && (PROVIDERS as readonly string[]).includes(value);

/** mock = delivered to this copy's Mailpit, webhooks simulated; live = the real provider. */
export const MODES = ['mock', 'live'] as const;
export type ProviderMode = (typeof MODES)[number];

/** The normalised event types every provider's webhooks are mapped to. */
export const EVENT_TYPES = ['delivered', 'bounced', 'complained', 'opened', 'clicked', 'unsubscribed', 'deferred'] as const;
export type EventType = (typeof EVENT_TYPES)[number];
export type BounceKind = 'hard' | 'soft';

export type NormalisedEvent = {
  /** Unique per provider (the provider's own id, or a stable hash where it has none). */
  eventId: string;
  type: EventType;
  /** Recipient, lower case. */
  email: string;
  bounce: BounceKind | null;
  /** The provider's message id, when given. */
  messageId: string | null;
  occurredAt: string | null;
  /** Clicked link (clicks only), cut to 500 characters. */
  url: string | null;
  /** The provider's short reason (bounces), cut to 200 characters. */
  reason: string | null;
  /** M06-05, opens only: the provider says a machine opened it (e.g. SendGrid sg_machine_open). */
  machineOpen?: boolean | null;
  /** M06-05, opens only: the reader's user agent and IP address, used only to flag machine opens (not kept). */
  userAgent?: string | null;
  ip?: string | null;
};

/** One outgoing email. Headers carry List-Unsubscribe etc.; tags/metadata go back in webhooks. */
export type OutgoingEmail = {
  from: { email: string; name?: string };
  to: { email: string; name?: string };
  replyTo?: string;
  subject: string;
  html: string;
  text: string;
  headers?: Record<string, string>;
  /** Small key/values the provider echoes in its webhooks (e.g. our message id). */
  metadata?: Record<string, string>;
  /**
   * M14-01: small files sent with the email (an event's calendar invite, its ticket QR). Only the
   * mock and SMTP adapters carry them today; the HTTP providers send the email without (the email
   * always links to the same file: KNOWN_GAPS).
   */
  attachments?: EmailAttachment[];
};

export type EmailAttachment = { filename: string; contentType: string; content: string | Buffer; cid?: string };

/** A batch: the same content to many recipients, each with its own headers and metadata. */
export type OutgoingBatch = Omit<OutgoingEmail, 'to' | 'headers' | 'metadata'> & {
  recipients: { email: string; name?: string; headers?: Record<string, string>; metadata?: Record<string, string> }[];
};

/** An HTTP request an adapter wants sent (never sent by the adapter itself). */
export type HttpRequestSpec = {
  kind: 'http';
  method: 'GET' | 'POST';
  url: string;
  headers: Record<string, string>;
  body: string | null;
  /** How many recipients this request carries (1 for a single send). */
  recipients: number;
};

/** An SMTP message (generic SMTP adapter): nodemailer's message options. */
export type SmtpMessageSpec = {
  kind: 'smtp';
  envelope: { from: string; to: string[] };
  message: {
    from: string;
    to: string;
    replyTo?: string;
    subject: string;
    text: string;
    html: string;
    headers: Record<string, string>;
    attachments?: EmailAttachment[];
  };
  recipients: number;
};

export type RequestSpec = HttpRequestSpec | SmtpMessageSpec;

/** Non-secret settings per provider (shown on screen). */
export type ProviderSettings = {
  /** SES: AWS region (e.g. ap-south-1). */
  region?: string;
  /** SES: configuration set whose event destination is the SNS topic. */
  configurationSet?: string;
  /** SES: the SNS topic allowed to post webhooks (its ARN). */
  snsTopicArn?: string;
  /** Mailgun: us or eu API host. */
  apiRegion?: 'us' | 'eu';
  /** Mailgun: the sending domain registered with Mailgun. */
  mailgunDomain?: string;
  /** SendGrid: the Event Webhook's verification key (public, base64 DER). */
  webhookPublicKey?: string;
  /** SMTP: host and port, TLS. */
  host?: string;
  port?: number;
  secure?: boolean;
  /** SMTP: what to include in SPF (e.g. "_spf.mail.example"). */
  spfInclude?: string;
  /** SMTP: the DKIM selector your server signs with. */
  dkimSelector?: string;
};

/** Secret values per provider: stored sealed, never returned (only the last 4 of the main one). */
export type ProviderSecrets = {
  apiKey?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  username?: string;
  password?: string;
  /** Mailgun: the HTTP webhook signing key. */
  webhookSigningKey?: string;
};

export type ProviderCredentials = { settings: ProviderSettings; secrets: ProviderSecrets };

/** A DNS record the domain needs for this provider. */
export type DnsRecordKind = 'spf' | 'dkim' | 'dmarc' | 'return_path' | 'mx' | 'verification' | 'tracking';
export type DnsRecordSpec = {
  kind: DnsRecordKind;
  type: 'TXT' | 'CNAME' | 'MX';
  /** Full name, e.g. s1._domainkey.mail.example.com */
  name: string;
  /** What to publish. For SPF: the whole suggested TXT; the check looks for `match`. */
  value: string;
  /** MX only. */
  priority?: number;
  /** Required for "verified"; optional ones are shown but do not block. */
  required: boolean;
  /**
   * How the check decides (dns.ts): exact CNAME target, a TXT containing a part, or an MX host.
   * `presence` means any TXT starting with `match` (DKIM keys we cannot know in advance).
   */
  check: { how: 'cname' | 'txt_contains' | 'txt_starts' | 'mx'; match: string };
};

export type WebhookRequest = { headers: Record<string, string | undefined>; rawBody: string };
export type WebhookCheck = { ok: true } | { ok: false; reason: 'malformed' | 'mismatch' | 'too_old' | 'wrong_topic' };

/** The secret material a webhook is checked with (from the config: sealed secrets + settings). */
export type WebhookKeys = {
  /** Our own generated secret (generic HMAC, Brevo bearer token). */
  sharedSecret?: string | null;
  /** Mailgun signing key. */
  webhookSigningKey?: string | null;
  /** SendGrid public key (base64 DER SPKI or PEM). */
  publicKey?: string | null;
  /** SES: the allowed SNS topic. */
  snsTopicArn?: string | null;
  /** SES: fetches the SNS signing certificate (injected; tests pass a fake). */
  fetchCertificate?: (url: string) => Promise<string>;
};

export interface EmailProviderAdapter {
  readonly kind: ProviderKind;
  /** Whether a dedicated IP can be chosen (informational for the mock). */
  readonly supportsDedicatedIp: boolean;
  /** How the provider publishes DKIM. */
  readonly dkimType: 'CNAME' | 'TXT';
  /** Most recipients one batch request may carry. */
  readonly maxBatch: number;
  /** Settings and secrets this provider needs (for the form and the input check). */
  readonly requiredSettings: readonly (keyof ProviderSettings)[];
  readonly requiredSecrets: readonly (keyof ProviderSecrets)[];
  /** The secret shown as its last 4 characters. */
  readonly mainSecret: keyof ProviderSecrets | null;

  buildSend(email: OutgoingEmail, credentials: ProviderCredentials, now?: Date): RequestSpec;
  buildBatch(batch: OutgoingBatch, credentials: ProviderCredentials, now?: Date): RequestSpec[];
  /** A cheap authenticated read that proves the credentials work (live test only). */
  buildTest(credentials: ProviderCredentials, now?: Date): RequestSpec;
  /** The provider message id from a successful send answer. */
  messageIdFrom(status: number, headers: Record<string, string>, body: string): string | null;
  dnsRecords(domain: string, settings: ProviderSettings): DnsRecordSpec[];
  verifyWebhook(request: WebhookRequest, keys: WebhookKeys, now: Date): Promise<WebhookCheck>;
  parseWebhook(rawBody: string): NormalisedEvent[];
}

/** Cuts text to a length (provider reasons and URLs are stored short). */
export function cut(value: unknown, length: number): string | null {
  return typeof value === 'string' && value ? value.slice(0, length) : null;
}

/** Lower-case address, or null when it does not look like one. */
export function emailOf(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const match = /<([^>]+)>/.exec(value);
  const address = (match ? match[1]! : value).trim().toLowerCase();
  return /^[^\s@]{1,64}@[^\s@]{1,253}$/.test(address) ? address : null;
}

export function isoFrom(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    // Seconds (SendGrid, Mailgun, Brevo ts_event) or milliseconds.
    const ms = value > 1e12 ? value : value * 1000;
    return new Date(ms).toISOString();
  }
  if (typeof value === 'string' && !Number.isNaN(Date.parse(value))) return new Date(value).toISOString();
  return null;
}

/** "Name <email>" with the name quoted when needed. */
export function addressLine(address: { email: string; name?: string }): string {
  if (!address.name) return address.email;
  return `"${address.name.replace(/["\\\r\n]/g, '')}" <${address.email}>`;
}

/** Same headers, minus anything that could split a header (CR/LF) and the ones a provider sets. */
export function safeHeaders(headers: Record<string, string> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers ?? {})) {
    if (!/^[A-Za-z0-9-]{1,76}$/.test(name)) continue;
    if (/^(from|to|cc|bcc|subject|content-type|mime-version|date|message-id)$/i.test(name)) continue;
    out[name] = value.replace(/[\r\n]+/g, ' ');
  }
  return out;
}

/**
 * Metadata as an X-Whin- header: whin_message_id → X-Whin-Message-Id (the whin_ prefix is not
 * repeated); null for a key that cannot be a header name.
 */
export function metadataHeaderName(key: string): string | null {
  if (!/^[a-z0-9_]{1,40}$/i.test(key)) return null;
  const words = key.replace(/^whin_/i, '').split('_').filter(Boolean);
  if (!words.length) return null;
  return `X-Whin-${words.map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()).join('-')}`;
}

/** Metadata added to headers as X-Whin-… (values on one line). */
export function addMetadataHeaders(headers: Record<string, string>, metadata: Record<string, string> | undefined): Record<string, string> {
  for (const [key, value] of Object.entries(metadata ?? {})) {
    const name = metadataHeaderName(key);
    if (name) headers[name] = value.replace(/[\r\n]+/g, ' ');
  }
  return headers;
}

export function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let index = 0; index < items.length; index += size) out.push(items.slice(index, index + size));
  return out;
}

export function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/** Header lookup ignoring case. */
export function header(request: WebhookRequest, name: string): string | undefined {
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(request.headers)) if (key.toLowerCase() === wanted) return value;
  return undefined;
}
