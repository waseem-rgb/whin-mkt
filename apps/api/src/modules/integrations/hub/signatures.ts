// M22-01: each provider's webhook signature, checked in constant time over the exact bytes received.
// Where the scheme signs a timestamp (Stripe, Slack, HubSpot, Zendesk, WHIN's own) a signature older
// or newer than 5 minutes is refused. Schemes without a signed time (Shopify, WooCommerce, Razorpay,
// Intercom, Segment, Teams) rely on the event id being accepted once and on every record being kept
// once per provider id (WD-258). `sign` makes the same headers: the local mocks and the partner SDK
// use it, so the mock path goes through exactly the check a real provider's call does.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { signWebhookBody, verifyWebhookSignature } from '../webhook-signature.js';

export const SIGNATURE_SCHEMES = ['whinora', 'hubspot', 'shopify', 'woocommerce', 'magento', 'razorpay', 'stripe', 'zendesk', 'intercom', 'segment', 'slack', 'teams'] as const;
export type SignatureScheme = (typeof SIGNATURE_SCHEMES)[number];

export const TOLERANCE_SECONDS = 300;

export type HeaderReader = (name: string) => string | undefined;
export type RequestShape = { method: string; url: string };
export type Verdict = { ok: true } | { ok: false; reason: 'malformed' | 'mismatch' | 'too_old' };

function hmac(algorithm: 'sha256' | 'sha1', secret: string | Buffer, data: string | Buffer): Buffer {
  return createHmac(algorithm, secret).update(data).digest();
}

/** Constant-time: the given text (in `encoding`) is the expected digest. */
function same(expected: Buffer, given: string | undefined, encoding: 'hex' | 'base64'): boolean {
  if (!given) return false;
  const pattern = encoding === 'hex' ? /^[0-9a-fA-F]+$/ : /^[A-Za-z0-9+/=_-]+$/;
  if (!pattern.test(given)) return false;
  const actual = Buffer.from(given, encoding);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function within(seconds: number, now: Date): boolean {
  return Number.isFinite(seconds) && Math.abs(now.getTime() / 1000 - seconds) <= TOLERANCE_SECONDS;
}

/** Teams outgoing webhooks give the secret base64-encoded. */
function teamsKey(secret: string): Buffer {
  return /^[A-Za-z0-9+/]+={0,2}$/.test(secret) && secret.length % 4 === 0 ? Buffer.from(secret, 'base64') : Buffer.from(secret, 'utf8');
}

export function verifySignature(scheme: SignatureScheme, secret: string, body: Buffer, header: HeaderReader, request: RequestShape, now = new Date()): Verdict {
  const text = body.toString('utf8');
  switch (scheme) {
    case 'whinora': {
      const check = verifyWebhookSignature(header('whinora-signature'), text, [secret], now);
      return check.ok ? { ok: true } : { ok: false, reason: check.reason };
    }
    case 'hubspot': {
      const given = header('x-hubspot-signature-v3');
      const at = Number(header('x-hubspot-request-timestamp'));
      if (!given || !Number.isFinite(at)) return { ok: false, reason: 'malformed' };
      if (!same(hmac('sha256', secret, `${request.method}${request.url}${text}${at}`), given, 'base64')) return { ok: false, reason: 'mismatch' };
      return within(at / 1000, now) ? { ok: true } : { ok: false, reason: 'too_old' };
    }
    case 'shopify':
      return check(same(hmac('sha256', secret, body), header('x-shopify-hmac-sha256'), 'base64'), header('x-shopify-hmac-sha256'));
    case 'woocommerce':
      return check(same(hmac('sha256', secret, body), header('x-wc-webhook-signature'), 'base64'), header('x-wc-webhook-signature'));
    case 'magento':
      return check(same(hmac('sha256', secret, body), header('x-magento-webhook-signature'), 'hex'), header('x-magento-webhook-signature'));
    case 'razorpay':
      return check(same(hmac('sha256', secret, body), header('x-razorpay-signature'), 'hex'), header('x-razorpay-signature'));
    case 'stripe': {
      const parts = (header('stripe-signature') ?? '').split(',').map((part) => part.trim());
      const t = Number(parts.find((part) => part.startsWith('t='))?.slice(2));
      const given = parts.filter((part) => part.startsWith('v1=')).map((part) => part.slice(3));
      if (!Number.isInteger(t) || !given.length) return { ok: false, reason: 'malformed' };
      const expected = hmac('sha256', secret, `${t}.${text}`);
      if (!given.some((candidate) => same(expected, candidate, 'hex'))) return { ok: false, reason: 'mismatch' };
      return within(t, now) ? { ok: true } : { ok: false, reason: 'too_old' };
    }
    case 'zendesk': {
      const given = header('x-zendesk-webhook-signature');
      const at = header('x-zendesk-webhook-signature-timestamp');
      if (!given || !at || Number.isNaN(Date.parse(at))) return { ok: false, reason: 'malformed' };
      if (!same(hmac('sha256', secret, `${at}${text}`), given, 'base64')) return { ok: false, reason: 'mismatch' };
      return within(Date.parse(at) / 1000, now) ? { ok: true } : { ok: false, reason: 'too_old' };
    }
    case 'intercom': {
      const given = header('x-hub-signature');
      if (!given?.startsWith('sha1=')) return { ok: false, reason: 'malformed' };
      return check(same(hmac('sha1', secret, body), given.slice(5), 'hex'), given);
    }
    case 'segment':
      return check(same(hmac('sha1', secret, body), header('x-signature'), 'hex'), header('x-signature'));
    case 'slack': {
      const given = header('x-slack-signature');
      const at = Number(header('x-slack-request-timestamp'));
      if (!given?.startsWith('v0=') || !Number.isInteger(at)) return { ok: false, reason: 'malformed' };
      // The time first (Slack's own advice): an old request is refused before any work.
      if (!within(at, now)) return { ok: false, reason: 'too_old' };
      return same(hmac('sha256', secret, `v0:${at}:${text}`), given.slice(3), 'hex') ? { ok: true } : { ok: false, reason: 'mismatch' };
    }
    case 'teams': {
      const given = header('authorization');
      if (!given?.startsWith('HMAC ')) return { ok: false, reason: 'malformed' };
      return check(same(hmac('sha256', teamsKey(secret), body), given.slice(5), 'base64'), given);
    }
  }
}

function check(matches: boolean, given: string | undefined): Verdict {
  if (!given) return { ok: false, reason: 'malformed' };
  return matches ? { ok: true } : { ok: false, reason: 'mismatch' };
}

/** The headers a provider would send with this body (the mocks, the SDK and the tests). */
export function signatureHeaders(scheme: SignatureScheme, secret: string, body: string, request: RequestShape, now = new Date()): Record<string, string> {
  const seconds = Math.floor(now.getTime() / 1000);
  switch (scheme) {
    case 'whinora':
      return { 'whinora-signature': signWebhookBody([secret], body, now) };
    case 'hubspot': {
      const at = now.getTime();
      return { 'x-hubspot-signature-v3': hmac('sha256', secret, `${request.method}${request.url}${body}${at}`).toString('base64'), 'x-hubspot-request-timestamp': String(at) };
    }
    case 'shopify':
      return { 'x-shopify-hmac-sha256': hmac('sha256', secret, body).toString('base64') };
    case 'woocommerce':
      return { 'x-wc-webhook-signature': hmac('sha256', secret, body).toString('base64') };
    case 'magento':
      return { 'x-magento-webhook-signature': hmac('sha256', secret, body).toString('hex') };
    case 'razorpay':
      return { 'x-razorpay-signature': hmac('sha256', secret, body).toString('hex') };
    case 'stripe':
      return { 'stripe-signature': `t=${seconds},v1=${hmac('sha256', secret, `${seconds}.${body}`).toString('hex')}` };
    case 'zendesk': {
      const at = now.toISOString();
      return { 'x-zendesk-webhook-signature': hmac('sha256', secret, `${at}${body}`).toString('base64'), 'x-zendesk-webhook-signature-timestamp': at };
    }
    case 'intercom':
      return { 'x-hub-signature': `sha1=${hmac('sha1', secret, body).toString('hex')}` };
    case 'segment':
      return { 'x-signature': hmac('sha1', secret, body).toString('hex') };
    case 'slack':
      return { 'x-slack-signature': `v0=${hmac('sha256', secret, `v0:${seconds}:${body}`).toString('hex')}`, 'x-slack-request-timestamp': String(seconds) };
    case 'teams':
      return { authorization: `HMAC ${hmac('sha256', teamsKey(secret), body).toString('base64')}` };
  }
}
