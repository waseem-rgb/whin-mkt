// M22-10: signature helpers for partner connectors: HMAC over the raw body, compared in constant
// time, with a time window where the provider's scheme carries a timestamp.
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Verdict } from './define.ts';

/** How far a signed time may be from now (seconds). */
export const TOLERANCE_SECONDS = 300;

export function hmac(algorithm: 'sha1' | 'sha256', secret: string, text: string): Buffer {
  return createHmac(algorithm, secret).update(text, 'utf8').digest();
}

/** Compares a computed MAC with the one given (hex or base64), in constant time. */
export function sameMac(expected: Buffer, given: string | undefined, encoding: 'hex' | 'base64'): boolean {
  if (!given) return false;
  const pattern = encoding === 'hex' ? /^[0-9a-fA-F]+$/ : /^[A-Za-z0-9+/=_-]+$/;
  if (!pattern.test(given)) return false;
  const actual = Buffer.from(given, encoding);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function withinWindow(seconds: number, now: Date, tolerance = TOLERANCE_SECONDS): boolean {
  return Number.isFinite(seconds) && Math.abs(now.getTime() / 1000 - seconds) <= tolerance;
}

/** The plain scheme: HMAC-SHA256 of the body, hex, in one header. */
export function signHex(secret: string, body: string): string {
  return hmac('sha256', secret, body).toString('hex');
}

export function verifyHex(secret: string, body: string, given: string | undefined): Verdict {
  if (!given) return { ok: false, reason: 'malformed' };
  return sameMac(hmac('sha256', secret, body), given, 'hex') ? { ok: true } : { ok: false, reason: 'mismatch' };
}

/** The timestamped scheme ("t=<seconds>,v1=<hex of '<seconds>.<body>'>"): replays are refused after the window. */
export function signTimestamped(secret: string, body: string, now = new Date()): string {
  const seconds = Math.floor(now.getTime() / 1000);
  return `t=${seconds},v1=${hmac('sha256', secret, `${seconds}.${body}`).toString('hex')}`;
}

export function verifyTimestamped(secret: string, body: string, given: string | undefined, now = new Date()): Verdict {
  const parts = Object.fromEntries((given ?? '').split(',').map((part) => part.split('=') as [string, string]));
  const seconds = Number(parts.t);
  if (!parts.t || !parts.v1 || !Number.isInteger(seconds)) return { ok: false, reason: 'malformed' };
  if (!withinWindow(seconds, now)) return { ok: false, reason: 'too_old' };
  return sameMac(hmac('sha256', secret, `${seconds}.${body}`), parts.v1, 'hex') ? { ok: true } : { ok: false, reason: 'mismatch' };
}
