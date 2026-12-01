// M00-10: webhook signing, the same scheme as WHIN-Finance (its Module 8):
//   Whinora-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>" with the secret>
// While a secret is being rolled the header may carry several v1= values. A signature older or
// newer than 5 minutes is refused (replay window); within it, the event id stops replays.
import { createHmac, timingSafeEqual } from 'node:crypto';

export const SIGNATURE_HEADER = 'whinora-signature';
export const SIGNATURE_TOLERANCE_SECONDS = 300;

function digest(secret: string, timestamp: number, body: string): string {
  return createHmac('sha256', secret).update(`${timestamp}.${body}`, 'utf8').digest('hex');
}

/** The header value for a body (what WHIN-MKT sends, and what the mock services send). */
export function signWebhookBody(secrets: readonly string[], body: string, now: Date = new Date()): string {
  const t = Math.floor(now.getTime() / 1000);
  return [`t=${t}`, ...secrets.map((secret) => `v1=${digest(secret, t, body)}`)].join(',');
}

export type SignatureCheck = { ok: true } | { ok: false; reason: 'malformed' | 'mismatch' | 'too_old' };

/** Constant-time check of a header against the raw body. */
export function verifyWebhookSignature(header: string | undefined, body: string, secrets: readonly string[], now: Date = new Date()): SignatureCheck {
  const parts = (header ?? '').split(',').map((part) => part.trim());
  const t = Number(parts.find((part) => part.startsWith('t='))?.slice(2));
  const given = parts.filter((part) => part.startsWith('v1=')).map((part) => part.slice(3));
  if (!Number.isInteger(t) || given.length === 0) return { ok: false, reason: 'malformed' };
  const matches = secrets.some((secret) => {
    const expected = Buffer.from(digest(secret, t, body), 'hex');
    return given.some((candidate) => {
      const actual = Buffer.from(candidate, 'hex');
      return actual.length === expected.length && timingSafeEqual(actual, expected);
    });
  });
  if (!matches) return { ok: false, reason: 'mismatch' };
  if (Math.abs(now.getTime() / 1000 - t) > SIGNATURE_TOLERANCE_SECONDS) return { ok: false, reason: 'too_old' };
  return { ok: true };
}
