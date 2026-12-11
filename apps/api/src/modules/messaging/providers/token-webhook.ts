// M20-02: webhooks of providers that do not sign their bodies (Gupshup, MSG91). The callback address
// we give them carries a per-connection token (?token=…, or the x-whin-token header where the
// provider lets us add headers); it is derived from the connection's sealed webhook secret and
// compared in constant time (WD-304). The body's integrity rests on HTTPS.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { header, type WebhookCheck, type WebhookKeys, type WebhookRequest } from './types.js';

export const TOKEN_HEADER = 'x-whin-token';

/** The token in the callback address: 32 url-safe characters from the connection's webhook secret. */
export function webhookToken(sharedSecret: string): string {
  return createHmac('sha256', sharedSecret).update('whin-mkt/webhook-token/v1').digest('base64url').slice(0, 32);
}

/** The token from the header, else from the address's ?token= (the controller copies it into the header). */
export function verifyToken(request: WebhookRequest, keys: WebhookKeys): WebhookCheck {
  const given = header(request, TOKEN_HEADER) ?? (URL.canParse(request.url) ? new URL(request.url).searchParams.get('token') ?? undefined : undefined);
  if (!given || !/^[A-Za-z0-9_-]{32}$/.test(given)) return { ok: false, reason: 'malformed' };
  if (!keys.sharedSecret) return { ok: false, reason: 'mismatch' };
  const expected = Buffer.from(webhookToken(keys.sharedSecret));
  const actual = Buffer.from(given);
  return actual.length === expected.length && timingSafeEqual(actual, expected) ? { ok: true } : { ok: false, reason: 'mismatch' };
}

/** Status words both providers use, to our types. */
export function statusType(value: unknown): 'sent' | 'delivered' | 'read' | 'failed' | null {
  const word = typeof value === 'string' ? value.toLowerCase() : '';
  if (word === 'sent' || word === 'submitted') return 'sent';
  if (word === 'delivered') return 'delivered';
  if (word === 'read') return 'read';
  if (word === 'failed' || word === 'undelivered' || word === 'rejected') return 'failed';
  return null;
}

/** How a failed answer of a REST provider is understood (status code first, then the words). */
export function httpFailure(answer: { status: number; body: string }, recipientWords: RegExp): 'provider_unreachable' | 'provider_error' | 'provider_throttled' | 'credential_rejected' | 'recipient_rejected' | 'message_rejected' {
  if (answer.status === 0) return 'provider_unreachable';
  if (answer.status >= 500) return 'provider_error';
  if (answer.status === 429) return 'provider_throttled';
  if (answer.status === 401 || answer.status === 403) return 'credential_rejected';
  return recipientWords.test(answer.body) ? 'recipient_rejected' : 'message_rejected';
}
