// M07-09: the WhatsApp and SMS provider adapter interfaces (docs/integrations/messaging-providers.md).
// Like the email adapters (M06-06), adapters are PURE: they build the HTTP requests and parse /
// verify the provider's webhooks; the delivery layer (../delivery.ts) runs the requests. So every
// adapter is tested with recorded fixtures and no network, by one contract suite (contract.ts).
// Every message an adapter sends has passed the Compliance guard first (M07-08): adapters never
// decide what may be sent.

export const MESSAGING_CHANNELS = ['whatsapp', 'sms'] as const;
export type MessagingChannel = (typeof MESSAGING_CHANNELS)[number];

/** Providers per channel. Meta Cloud API is the default WhatsApp adapter; Twilio is the first SMS shape. */
// M20-02 / M20-03: Gupshup and MSG91 (India) for WhatsApp and SMS.
export const PROVIDERS_BY_CHANNEL = { whatsapp: ['mock', 'meta_cloud', 'gupshup', 'msg91'], sms: ['mock', 'twilio', 'msg91', 'gupshup'] } as const satisfies Record<MessagingChannel, readonly string[]>;
export type MessagingProvider = 'mock' | 'meta_cloud' | 'twilio' | 'gupshup' | 'msg91';
export const ROLES = ['primary', 'failover'] as const;
export type ProviderRole = (typeof ROLES)[number];
export type ProviderMode = 'mock' | 'live';

export const isProviderFor = (channel: MessagingChannel, value: unknown): value is MessagingProvider =>
  typeof value === 'string' && (PROVIDERS_BY_CHANNEL[channel] as readonly string[]).includes(value);

/** The normalised event types every provider's webhooks are mapped to. */
export const MESSAGE_EVENT_TYPES = ['sent', 'delivered', 'read', 'failed', 'inbound'] as const;
export type MessageEventType = (typeof MESSAGE_EVENT_TYPES)[number];

export type MessagingEvent = {
  /** Unique per provider (the provider's id, plus the status for status events). */
  eventId: string;
  type: MessageEventType;
  /** The other party's number, E.164 with "+". */
  phone: string | null;
  /** Status events: the provider's id of our message. Inbound: the provider's id of theirs. */
  messageId: string | null;
  occurredAt: string | null;
  /** Failed: the provider's short error. */
  error: string | null;
  /** Inbound only: the text (handed to the STOP keyword check, never stored). */
  text: string | null;
  /** Inbound only: a media id the provider gave (download later, M07-04). */
  mediaId: string | null;
  /** M07-01, inbound only: what came in (a button reply carries its payload), the media type, and our message it answers. */
  inboundKind?: InboundKind;
  payload?: string | null;
  mediaType?: InboundMediaType | null;
  replyTo?: string | null;
  /** The provider's id of our number the message reached (Meta: metadata.phone_number_id). */
  businessNumberId?: string | null;
  /** M08-08, inbound only: the click-to-WhatsApp ad (or post) the person came from (Meta's `referral`). */
  referral?: AdReferral | null;
};

/** M08-08: Meta's referral on a message sent from a click-to-WhatsApp ad: ids and the ad's words only. */
export type AdReferral = { sourceType: string | null; sourceId: string | null; sourceUrl: string | null; headline: string | null; body: string | null; mediaType: string | null; ctwaClid: string | null };

/** Reads Meta's `referral` object (null when there is none). */
export function readReferral(value: unknown): AdReferral | null {
  if (!value || typeof value !== 'object') return null;
  const item = value as Record<string, unknown>;
  const text = (key: string, max: number) => (typeof item[key] === 'string' && (item[key] as string).trim() ? (item[key] as string).trim().slice(0, max) : null);
  const referral = { sourceType: text('source_type', 20), sourceId: text('source_id', 100), sourceUrl: text('source_url', 500), headline: text('headline', 200), body: text('body', 300), mediaType: text('media_type', 20), ctwaClid: text('ctwa_clid', 200) };
  return referral.sourceId || referral.sourceUrl || referral.ctwaClid ? referral : null;
}

export const INBOUND_KINDS = ['text', 'button', 'media', 'other'] as const;
export type InboundKind = (typeof INBOUND_KINDS)[number];
export const INBOUND_MEDIA_TYPES = ['image', 'video', 'document', 'audio', 'sticker'] as const;
export type InboundMediaType = (typeof INBOUND_MEDIA_TYPES)[number];

/** M07-01 / M07-02: a WhatsApp account update from a webhook (not about one message). */
export const QUALITY_RATINGS = ['GREEN', 'YELLOW', 'RED', 'UNKNOWN'] as const;
export type QualityRating = (typeof QUALITY_RATINGS)[number];
export const MESSAGING_LIMITS = ['TIER_50', 'TIER_250', 'TIER_1K', 'TIER_10K', 'TIER_100K', 'TIER_UNLIMITED'] as const;
export type MessagingLimit = (typeof MESSAGING_LIMITS)[number];
export const META_TEMPLATE_STATUSES = ['pending', 'approved', 'rejected', 'paused', 'disabled'] as const;
export type MetaTemplateStatus = (typeof META_TEMPLATE_STATUSES)[number];
export type NameStatus = 'approved' | 'pending_review' | 'declined' | 'none';

export type AccountUpdate =
  | { eventId: string; kind: 'quality'; wabaId: string | null; phone: string | null; phoneNumberId: string | null; quality: QualityRating | null; limit: MessagingLimit | null }
  | { eventId: string; kind: 'name'; wabaId: string | null; phone: string | null; phoneNumberId: string | null; nameStatus: NameStatus; displayName: string | null; reason: string | null }
  | { eventId: string; kind: 'template'; wabaId: string | null; templateId: string | null; name: string | null; language: string | null; status: MetaTemplateStatus; reason: string | null; category: string | null };

/** M07-01: what the provider says about one number (the health check and the signup). */
export type NumberStatus = {
  phoneNumberId: string;
  displayPhone: string | null;
  displayName: string | null;
  nameStatus: NameStatus;
  quality: QualityRating;
  limit: MessagingLimit | null;
};

/** One outgoing message. Exactly one of text, template, media. */
export type OutgoingMessage = {
  channel: MessagingChannel;
  /** E.164 with "+". */
  to: string;
  text?: string;
  /** WhatsApp template (name as approved, language code, body parameters in order). */
  template?: { name: string; language: string; parameters: string[]; /** M20-02: the provider's template id where it sends by id (Gupshup). */ id?: string | null };
  /** WhatsApp media: a public https link or a media id from an upload. */
  media?: { type: 'image' | 'document' | 'video'; link?: string; id?: string; caption?: string; filename?: string };
  /** SMS: the sender name / number and India's DLT ids (sent with the message where the provider takes them). */
  sender?: { senderId?: string; dltEntityId?: string; dltHeaderId?: string; dltTemplateId?: string };
  /** Our message id: echoed back where the provider allows (status callbacks). */
  reference: string;
  /** Where the provider posts status callbacks for this message (Twilio takes it per message). */
  callbackUrl?: string;
};

/** An HTTP request an adapter wants sent (never sent by the adapter itself). */
export type HttpRequestSpec = {
  method: 'GET' | 'POST';
  url: string;
  headers: Record<string, string>;
  body: string | null;
};

/** Non-secret settings (shown on screen). */
export type ProviderSettings = {
  /** Meta: the WhatsApp phone number id and the WhatsApp Business Account id. */
  phoneNumberId?: string;
  wabaId?: string;
  /** Meta: Graph API version, e.g. v21.0. */
  apiVersion?: string;
  /** Twilio: the Account SID (AC…) and, optionally, a Messaging Service SID (MG…). */
  accountSid?: string;
  messagingServiceSid?: string;
  /** M20-02 Gupshup: the app name and id, and the WhatsApp number of the app (source). */
  appName?: string;
  appId?: string;
  sourceNumber?: string;
  /** M20-02 MSG91: the integrated WhatsApp number. M20-03: the SMS route (transactional / promotional) default. */
  integratedNumber?: string;
  /** Mock only: answer every send with a provider error (to try failover). */
  simulateFailure?: boolean;
};

/** Secret values: stored sealed, never returned (only the last 4 characters of the main one). */
export type ProviderSecrets = {
  /** Meta: a system user access token; app secret for X-Hub-Signature-256; our webhook verify token. */
  accessToken?: string;
  appSecret?: string;
  verifyToken?: string;
  /** Twilio: the auth token (also signs Twilio's webhooks). */
  authToken?: string;
  /** M20-02 Gupshup: the app's API key. M20-02/03 MSG91: the auth key. */
  apiKey?: string;
  authKey?: string;
};

export type ProviderCredentials = { settings: ProviderSettings; secrets: ProviderSecrets };

export type WebhookRequest = {
  headers: Record<string, string | undefined>;
  rawBody: string;
  /** The full public address the provider posted to (Twilio signs it). */
  url: string;
};
export type WebhookCheck = { ok: true } | { ok: false; reason: 'malformed' | 'mismatch' | 'too_old' };
export type WebhookKeys = {
  /** Our own generated secret (mock / generic signature). */
  sharedSecret?: string | null;
  appSecret?: string | null;
  authToken?: string | null;
  verifyToken?: string | null;
};

/** How a failed send answer is understood. Only provider-side failures may fail over (WD-42). */
export type SendFailure =
  | 'provider_error' // 5xx, the provider broke: failover allowed
  | 'provider_unreachable' // no answer: failover allowed
  | 'provider_throttled' // 429 / rate limit: failover allowed
  | 'credential_rejected' // 401 / 403, token expired: failover allowed
  | 'recipient_rejected' // invalid / unreachable number, not on WhatsApp, opted out at the provider: no failover
  | 'message_rejected'; // the message itself was refused (template, content): no failover

export const FAILOVER_ON: readonly SendFailure[] = ['provider_error', 'provider_unreachable', 'provider_throttled', 'credential_rejected'];

export type SendAnswer = { status: number; body: string };

interface AdapterBase {
  readonly kind: MessagingProvider;
  /** M20-02: how its webhooks are proven: a signature over the body (default) or our token in the address (WD-304). */
  readonly webhookAuth?: 'signature' | 'token';
  readonly channel: MessagingChannel;
  readonly requiredSettings: readonly (keyof ProviderSettings)[];
  readonly requiredSecrets: readonly (keyof ProviderSecrets)[];
  readonly mainSecret: keyof ProviderSecrets | null;
  buildSend(message: OutgoingMessage, credentials: ProviderCredentials): HttpRequestSpec;
  /** The provider's message id from a successful answer (null: not a success). */
  messageIdFrom(answer: SendAnswer): string | null;
  /** What a failed answer means. */
  failureOf(answer: SendAnswer): SendFailure;
  /** A cheap authenticated read that proves the credentials work (live test only). */
  buildTest(credentials: ProviderCredentials): HttpRequestSpec;
  verifyWebhook(request: WebhookRequest, keys: WebhookKeys, now: Date): WebhookCheck;
  parseWebhook(request: WebhookRequest): MessagingEvent[];
}

export interface SmsAdapter extends AdapterBase {
  readonly channel: 'sms';
}

/** A WhatsApp template as the provider reports it (M07-02 syncs these). */
export type ProviderTemplate = { name: string; language: string; category: string; status: string; id: string | null };

export interface WhatsAppAdapter extends AdapterBase {
  readonly channel: 'whatsapp';
  /** M07-02 seams: list and submit templates, upload media. */
  buildTemplateList(credentials: ProviderCredentials): HttpRequestSpec;
  parseTemplateList(answer: SendAnswer): ProviderTemplate[];
  buildTemplateCreate(template: { name: string; language: string; category: string; components: unknown[] }, credentials: ProviderCredentials): HttpRequestSpec;
  buildMediaUpload(media: { mimeType: string; filename: string; data: Buffer }, credentials: ProviderCredentials, boundary?: string): HttpRequestSpec;
  /** The GET subscription handshake (Meta): the challenge to echo, or null to refuse. */
  webhookChallenge(query: Record<string, unknown>, keys: WebhookKeys): string | null;
  /** M07-02: Meta's id and first status from a template-create answer (null: refused). */
  parseTemplateCreate(answer: SendAnswer): { id: string | null; status: MetaTemplateStatus; category: string | null } | null;
  /** M07-01: account updates in a webhook (quality, display name review, template status). */
  parseAccountUpdates(request: WebhookRequest): AccountUpdate[];
  /** M07-01: one number's status (health check). */
  buildNumberStatus(credentials: ProviderCredentials): HttpRequestSpec;
  parseNumberStatus(answer: SendAnswer): NumberStatus | null;
  /** M07-01: the numbers of a WhatsApp Business Account (embedded signup). */
  buildPhoneNumbers(credentials: ProviderCredentials): HttpRequestSpec;
  parsePhoneNumbers(answer: SendAnswer): NumberStatus[];
  /** M07-01: embedded signup — the code from Meta's popup exchanged for a business token (POST, secret in the body). */
  buildTokenExchange(input: { code: string; appId: string; appSecret: string }): HttpRequestSpec;
  parseTokenExchange(answer: SendAnswer): string | null;
}

export type MessagingAdapter = SmsAdapter | WhatsAppAdapter;

/** Header lookup ignoring case. */
export function header(request: Pick<WebhookRequest, 'headers'>, name: string): string | undefined {
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(request.headers)) if (key.toLowerCase() === wanted) return value;
  return undefined;
}

export function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function cut(value: unknown, length: number): string | null {
  return typeof value === 'string' && value ? value.slice(0, length) : typeof value === 'number' ? String(value).slice(0, length) : null;
}

/** "+<digits>" from "919820012345", "+91 98200 12345" or "whatsapp:+9198…"; null when it is not a number. */
export function e164(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const digits = value.replace(/^whatsapp:/, '').replace(/[\s()-]/g, '').replace(/^\+/, '');
  return /^[1-9][0-9]{6,14}$/.test(digits) ? `+${digits}` : null;
}

export function isoFrom(value: unknown): string | null {
  if (typeof value === 'string' && /^\d{9,11}$/.test(value)) return new Date(Number(value) * 1000).toISOString();
  if (typeof value === 'number' && Number.isFinite(value)) return new Date((value > 1e12 ? value : value * 1000)).toISOString();
  if (typeof value === 'string' && !Number.isNaN(Date.parse(value))) return new Date(value).toISOString();
  return null;
}
