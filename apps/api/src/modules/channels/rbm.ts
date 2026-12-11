// M20-05: Google RCS Business Messaging (RBM) requests and webhooks, built without any network so
// they are tested with recorded answers:
// - an OAuth access token from the agent's service account (RS256 JWT for the RBM scope);
// - the capability check (GET …/phones/<number>/capabilities): 404 means the number cannot get RCS;
// - an agent message: text, or a standalone rich card (title, text, image, up to 4 suggestions:
//   suggested replies or "open link" actions);
// - the webhook: Pub/Sub-style { message: { data: base64(JSON) } } signed with
//   X-Goog-Signature = base64(HMAC-SHA512(client token, decoded data)); Google's first call carries
//   { clientToken, secret } and expects the secret back.
// The practice agent uses the same message shapes and the same webhook signature.
import { createHmac, createSign, timingSafeEqual } from 'node:crypto';
import type { ServiceAccount } from '../push/app-push.js';

export const RBM_SCOPE = 'https://www.googleapis.com/auth/rcsbusinessmessaging';
export const RBM_API = 'https://rcsbusinessmessaging.googleapis.com/v1';

export type RcsButton = { type: 'reply' | 'url'; text: string; url?: string | null };
export type RcsContent = { kind: 'text' | 'card'; text: string; title?: string | null; imageUrl?: string | null; buttons: RcsButton[] };
export type BuiltRequest = { method: 'GET' | 'POST'; url: string; headers: Record<string, string>; body: Buffer | null };

const b64url = (value: Buffer | string) => Buffer.from(value).toString('base64url');

/** The service-account JWT Google exchanges for an access token (one hour). */
export function rbmTokenRequest(account: ServiceAccount, now: Date): BuiltRequest {
  const iat = Math.floor(now.getTime() / 1000);
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(JSON.stringify({ iss: account.clientEmail, scope: RBM_SCOPE, aud: account.tokenUri, iat, exp: iat + 3600 }));
  const signer = createSign('RSA-SHA256');
  signer.update(`${head}.${claims}`);
  const assertion = `${head}.${claims}.${b64url(signer.sign(account.privateKey))}`;
  const body = new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString();
  return { method: 'POST', url: account.tokenUri, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: Buffer.from(body) };
}

/** E.164 without spaces, as RBM wants it in the path. */
const msisdn = (phone: string) => encodeURIComponent(phone.replace(/[^\d+]/g, ''));

export function capabilityRequest(agentId: string, phone: string, accessToken: string, requestId: string): BuiltRequest {
  return { method: 'GET', url: `${RBM_API}/phones/${msisdn(phone)}/capabilities?requestId=${encodeURIComponent(requestId)}&agentId=${encodeURIComponent(agentId)}`, headers: { Authorization: `Bearer ${accessToken}` }, body: null };
}

/** 200 with features: capable; 404: the number cannot get RCS from this agent; anything else: unknown. */
export function capabilityAnswer(status: number): 'capable' | 'not_capable' | 'unknown' {
  if (status === 200) return 'capable';
  if (status === 404) return 'not_capable';
  return 'unknown';
}

function suggestions(buttons: RcsButton[]) {
  return buttons.slice(0, 4).map((button, index) =>
    button.type === 'url' && button.url
      ? { action: { text: button.text, postbackData: `whin_button_${index + 1}`, openUrlAction: { url: button.url } } }
      : { reply: { text: button.text, postbackData: `whin_reply_${index + 1}` } },
  );
}

export function agentMessageBody(content: RcsContent): Record<string, unknown> {
  const chips = suggestions(content.buttons);
  if (content.kind === 'text') return { contentMessage: { text: content.text, ...(chips.length ? { suggestions: chips } : {}) } };
  return {
    contentMessage: {
      richCard: {
        standaloneCard: {
          cardOrientation: 'VERTICAL',
          cardContent: {
            ...(content.title ? { title: content.title } : {}),
            description: content.text,
            ...(content.imageUrl ? { media: { height: 'MEDIUM', contentInfo: { fileUrl: content.imageUrl, forceRefresh: false } } } : {}),
            ...(chips.length ? { suggestions: chips } : {}),
          },
        },
      },
    },
  };
}

export function sendRequest(agentId: string, phone: string, accessToken: string, messageId: string, content: RcsContent): BuiltRequest {
  return {
    method: 'POST',
    url: `${RBM_API}/phones/${msisdn(phone)}/agentMessages?messageId=${encodeURIComponent(messageId)}&agentId=${encodeURIComponent(agentId)}`,
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: Buffer.from(JSON.stringify(agentMessageBody(content))),
  };
}

export function sendAnswer(status: number, text: string): { ok: true; id: string } | { ok: false; failure: 'rcs_not_capable' | 'provider_rejected' | 'provider_unreachable' | 'credential_rejected' } {
  if (status >= 200 && status < 300) {
    try {
      const name = (JSON.parse(text) as { name?: unknown }).name;
      if (typeof name === 'string') return { ok: true, id: name.slice(0, 200) };
    } catch {
      // fall through
    }
    return { ok: true, id: 'rbm' };
  }
  if (status === 404) return { ok: false, failure: 'rcs_not_capable' };
  if (status === 401 || status === 403) return { ok: false, failure: 'credential_rejected' };
  if (status === 429 || status >= 500) return { ok: false, failure: 'provider_unreachable' };
  return { ok: false, failure: 'provider_rejected' };
}

export type RcsEvent =
  | { kind: 'verify'; secret: string }
  | { kind: 'status'; eventId: string; messageId: string; status: 'delivered' | 'read'; at: Date | null }
  | { kind: 'reply'; eventId: string; phone: string; text: string; postback: string | null; at: Date | null }
  | { kind: 'ignored' };

/** The webhook signature: base64(HMAC-SHA512(client token, the decoded message data)). */
export function webhookSignature(clientToken: string, data: Buffer): string {
  return createHmac('sha512', clientToken).update(data).digest('base64');
}

/** Reads a webhook body. Null: not signed with this client token (or not a webhook body at all). */
export function readWebhook(raw: Buffer, signature: string | undefined, clientToken: string): RcsEvent | null {
  let body: { clientToken?: unknown; secret?: unknown; message?: { data?: unknown } };
  try {
    body = JSON.parse(raw.toString('utf8'));
  } catch {
    return null;
  }
  if (typeof body.clientToken === 'string' && typeof body.secret === 'string') {
    // Google's verification call: its client token must be ours.
    const given = Buffer.from(body.clientToken);
    const ours = Buffer.from(clientToken);
    return given.length === ours.length && timingSafeEqual(given, ours) ? { kind: 'verify', secret: body.secret.slice(0, 200) } : null;
  }
  if (typeof body.message?.data !== 'string' || !signature) return null;
  const data = Buffer.from(body.message.data, 'base64');
  const expected = Buffer.from(webhookSignature(clientToken, data));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  let event: Record<string, unknown>;
  try {
    event = JSON.parse(data.toString('utf8'));
  } catch {
    return null;
  }
  const at = typeof event.sendTime === 'string' && !Number.isNaN(Date.parse(event.sendTime)) ? new Date(event.sendTime) : null;
  if (typeof event.eventType === 'string' && typeof event.messageId === 'string' && typeof event.eventId === 'string') {
    if (event.eventType === 'DELIVERED') return { kind: 'status', eventId: event.eventId, messageId: event.messageId, status: 'delivered', at };
    if (event.eventType === 'READ') return { kind: 'status', eventId: event.eventId, messageId: event.messageId, status: 'read', at };
    return { kind: 'ignored' };
  }
  const phone = typeof event.senderPhoneNumber === 'string' ? event.senderPhoneNumber : '';
  const eventId = typeof event.messageId === 'string' ? event.messageId : '';
  const response = event.suggestionResponse as { postbackData?: unknown; text?: unknown } | undefined;
  const text = typeof event.text === 'string' ? event.text : typeof response?.text === 'string' ? response.text : null;
  if (phone && eventId && text !== null) return { kind: 'reply', eventId, phone, text: text.slice(0, 1000), postback: typeof response?.postbackData === 'string' ? response.postbackData.slice(0, 100) : null, at };
  return { kind: 'ignored' };
}

/** A webhook body as Google sends it (used by the practice agent and the tests). */
export function webhookBody(event: Record<string, unknown>, clientToken: string): { body: string; signature: string } {
  const data = Buffer.from(JSON.stringify(event));
  return { body: JSON.stringify({ message: { data: data.toString('base64'), messageId: String(event.eventId ?? event.messageId ?? 'm'), publishTime: new Date().toISOString() }, subscription: 'projects/rbm/subscriptions/agent' }), signature: webhookSignature(clientToken, data) };
}

/** STOP words (EN, AR, HI) in a reply withdraw RCS consent. */
export const STOP_WORDS = /^\s*(stop|unsubscribe|stop all|إيقاف|الغاء|إلغاء|रोकें|बंद)\s*$/i;

/** Practice agent: a number ending in 9 cannot receive RCS. */
export function practiceCapable(phone: string): boolean {
  return !/9$/.test(phone.replace(/\D/g, ''));
}
