// M21-01: the pure rules of the Events API — what a call may carry (types, ids, names, properties,
// sizes), how properties are cleaned (nothing that looks like an email or a phone number is kept),
// and the consent decision (WD-248). No database here.
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { looksPersonal, numberLooksPersonal, readPath } from '../tracking/tracking-rules.js';

export const CDP_PLATFORMS = ['server', 'javascript', 'ios', 'android', 'flutter', 'react_native'] as const;
export type CdpPlatform = (typeof CDP_PLATFORMS)[number];
/** WD-247: server keys are secret; the others sit in a web page or an app and anyone may read them. */
export const isPublicPlatform = (platform: CdpPlatform) => platform !== 'server';

export const EVENT_TYPES = ['track', 'identify', 'page', 'screen'] as const;
export type CdpEventType = (typeof EVENT_TYPES)[number];

/** WD-246: the limits of one request and one event. */
export const CDP_LIMITS = {
  bodyBytes: 500 * 1024,
  batchEvents: 100,
  eventBytes: 32 * 1024,
  properties: 50,
  depth: 3,
  stringChars: 500,
  arrayItems: 50,
  /** Requests per write key per minute. */
  keyPerMinute: 1200,
  /**
   * Fix round 1: events (not requests) per company per minute, with a budget of their own for
   * server keys so website / app traffic can never use up the backend's quota.
   */
  companyPublicEventsPerMinute: 30_000,
  companyServerEventsPerMinute: 120_000,
  /** Events per visitor address per minute, for public (website / app) keys. */
  publicIpEventsPerMinute: 3_000,
  /** Requests per address per minute before the key is even looked up (in memory, no database). */
  ipRequestsPerMinute: 3_000,
} as const;

/**
 * Fix round 1: a cheap fixed-window counter per address, kept in this process's memory, checked
 * before the key lookup so made-up keys cannot hammer the database. Bounded in size.
 */
export class MemoryWindow {
  private readonly windows = new Map<string, { count: number; start: number }>();
  constructor(
    private readonly max: number,
    private readonly ms: number,
    private readonly maxKeys = 50_000,
  ) {}

  /** Counts one request; false when the key is over its limit in the current window. */
  hit(key: string, now = Date.now()): boolean {
    let entry = this.windows.get(key);
    if (!entry || entry.start <= now - this.ms) {
      if (!entry && this.windows.size >= this.maxKeys) this.prune(now);
      entry = { count: 0, start: now };
      this.windows.set(key, entry);
    }
    entry.count += 1;
    return entry.count <= this.max;
  }

  private prune(now: number): void {
    for (const [key, entry] of this.windows) if (entry.start <= now - this.ms) this.windows.delete(key);
    // Still full (a flood of addresses): start over rather than grow without bound.
    if (this.windows.size >= this.maxKeys) this.windows.clear();
  }

  clear(): void {
    this.windows.clear();
  }
}
export const CDP_BODY_LIMIT = '500kb';

/** "whcdp_" and 43 base64url characters (32 random bytes). */
export const WRITE_KEY_FORMAT = /^whcdp_[A-Za-z0-9_-]{43}$/;

export function makeWriteKey(): string {
  return `whcdp_${randomBytes(32).toString('base64url')}`;
}

export function hashWriteKey(key: string): string {
  return createHash('sha256').update(key).digest('hex');
}

/** An anonymous id is kept only as a keyed hash (per company), like the website's visitor id. */
export function anonymousHash(secret: string, tenantId: string, raw: string): string {
  return createHmac('sha256', secret).update(`cdp-anonymous:${tenantId}:${raw}`).digest('hex');
}

const ID = /^[A-Za-z0-9_.:@+-]{1,100}$/;
const ANONYMOUS_ID = /^[A-Za-z0-9_.:-]{8,100}$/;
const MESSAGE_ID = /^[A-Za-z0-9_.:-]{1,100}$/;
const EVENT_NAME = /^[A-Za-z][A-Za-z0-9 _.:/-]{0,79}$/;
const KEY = /^[A-Za-z_$][A-Za-z0-9_ .$-]{0,59}$/;
const CONTROL = /[\u0000-\u001f\u007f]/;

export type CleanEvent = {
  type: CdpEventType;
  messageId: string | null;
  anonymousId: string | null;
  userId: string | null;
  name: string | null;
  properties: Record<string, unknown>;
  traits: Traits;
  context: { page?: { path: string }; screen?: string; app?: { name?: string; version?: string }; library?: { name?: string; version?: string }; deviceId?: string };
  consent: { analytics?: boolean; marketing?: boolean };
  timestamp: Date | null;
  /** Properties dropped or masked because they looked personal or were too long. */
  hidden: number;
};

/** The identify traits WHIN-MKT reads (all others are ignored and never kept). */
export type Traits = { email?: string; phone?: string; firstName?: string; lastName?: string; name?: string; company?: string; city?: string };
const TRAIT_KEYS = ['email', 'phone', 'firstName', 'lastName', 'name', 'company', 'city'] as const;

export type ReadResult = { ok: true; event: CleanEvent } | { ok: false; reason: 'invalid' };

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown, max: number): string | undefined => (typeof value === 'string' && value.trim() && !CONTROL.test(value) ? value.trim().slice(0, max) : undefined);

/** Cleans a properties object: keys checked, depth and counts limited, personal-looking values masked. */
export function cleanProperties(value: unknown, depth = 1, counter = { hidden: 0 }): { ok: boolean; properties: Record<string, unknown>; hidden: number } {
  if (value === undefined || value === null) return { ok: true, properties: {}, hidden: counter.hidden };
  if (!isObject(value)) return { ok: false, properties: {}, hidden: counter.hidden };
  const keys = Object.keys(value);
  if (keys.length > CDP_LIMITS.properties) return { ok: false, properties: {}, hidden: counter.hidden };
  const out: Record<string, unknown> = {};
  for (const key of keys) {
    if (!KEY.test(key) || key === '__proto__' || key === 'constructor' || key === 'prototype') return { ok: false, properties: {}, hidden: counter.hidden };
    const cleaned = cleanValue(value[key], depth, counter);
    if (cleaned === INVALID) return { ok: false, properties: {}, hidden: counter.hidden };
    if (cleaned !== undefined) out[key] = cleaned;
  }
  return { ok: true, properties: out, hidden: counter.hidden };
}

const INVALID = Symbol('invalid');
const HIDDEN = '[hidden]';

function cleanValue(raw: unknown, depth: number, counter: { hidden: number }): unknown {
  if (raw === null || typeof raw === 'boolean') return raw;
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return INVALID;
    if (numberLooksPersonal(raw)) {
      counter.hidden += 1;
      return HIDDEN;
    }
    return raw;
  }
  if (typeof raw === 'string') {
    if (looksPersonal(raw)) {
      counter.hidden += 1;
      return HIDDEN;
    }
    if (raw.length > CDP_LIMITS.stringChars) counter.hidden += 1;
    return raw.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, CDP_LIMITS.stringChars);
  }
  if (Array.isArray(raw)) {
    if (depth >= CDP_LIMITS.depth || raw.length > CDP_LIMITS.arrayItems) return INVALID;
    const items = raw.map((item) => cleanValue(item, depth + 1, counter));
    return items.includes(INVALID) ? INVALID : items;
  }
  if (isObject(raw)) {
    if (depth >= CDP_LIMITS.depth) return INVALID;
    const nested = cleanProperties(raw, depth + 1, counter);
    return nested.ok ? nested.properties : INVALID;
  }
  return INVALID;
}

function readTraits(value: unknown): Traits | null {
  if (value === undefined || value === null) return {};
  if (!isObject(value)) return null;
  const traits: Traits = {};
  for (const key of TRAIT_KEYS) {
    const found = text(value[key], 200);
    if (found) traits[key] = found;
  }
  return traits;
}

function readTimestamp(value: unknown, now: Date): Date | null | 'invalid' {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || value.length > 40) return 'invalid';
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return 'invalid';
  // A clock a little ahead is believed as now; a time well in the future is refused.
  if (at.getTime() > now.getTime() + 5 * 60_000) return 'invalid';
  return at;
}

/** Reads one event of a call (Segment-style JSON). Unknown top-level fields are ignored. */
export function readEvent(raw: unknown, now = new Date()): ReadResult {
  if (!isObject(raw)) return { ok: false, reason: 'invalid' };
  if (Buffer.byteLength(JSON.stringify(raw)) > CDP_LIMITS.eventBytes) return { ok: false, reason: 'invalid' };
  const type = raw.type;
  if (typeof type !== 'string' || !(EVENT_TYPES as readonly string[]).includes(type)) return { ok: false, reason: 'invalid' };
  const anonymousId = raw.anonymousId === undefined || raw.anonymousId === null ? null : typeof raw.anonymousId === 'string' && ANONYMOUS_ID.test(raw.anonymousId) ? raw.anonymousId : undefined;
  const userIdRaw = typeof raw.userId === 'number' && Number.isSafeInteger(raw.userId) ? String(raw.userId) : raw.userId;
  const userId = userIdRaw === undefined || userIdRaw === null ? null : typeof userIdRaw === 'string' && ID.test(userIdRaw) ? userIdRaw : undefined;
  if (anonymousId === undefined || userId === undefined || (!anonymousId && !userId)) return { ok: false, reason: 'invalid' };
  const messageId = raw.messageId === undefined || raw.messageId === null ? null : typeof raw.messageId === 'string' && MESSAGE_ID.test(raw.messageId) ? raw.messageId : undefined;
  if (messageId === undefined) return { ok: false, reason: 'invalid' };

  let name: string | null = null;
  if (type === 'track') {
    if (typeof raw.event !== 'string' || !EVENT_NAME.test(raw.event)) return { ok: false, reason: 'invalid' };
    name = raw.event;
  } else if (type === 'page' || type === 'screen') {
    if (raw.name !== undefined && raw.name !== null && (typeof raw.name !== 'string' || !EVENT_NAME.test(raw.name))) return { ok: false, reason: 'invalid' };
    name = typeof raw.name === 'string' ? raw.name : null;
  }
  const properties = cleanProperties(raw.properties);
  if (!properties.ok) return { ok: false, reason: 'invalid' };
  const traits = type === 'identify' ? readTraits(raw.traits) : {};
  if (traits === null) return { ok: false, reason: 'invalid' };
  const timestamp = readTimestamp(raw.timestamp ?? raw.originalTimestamp, now);
  if (timestamp === 'invalid') return { ok: false, reason: 'invalid' };

  const rawContext = isObject(raw.context) ? raw.context : {};
  const context: CleanEvent['context'] = {};
  if (type === 'page') {
    const page = isObject(rawContext.page) ? rawContext.page : {};
    const rawProperties = isObject(raw.properties) ? raw.properties : {};
    const path = typeof rawProperties.path === 'string' ? rawProperties.path : page.path;
    context.page = { path: readPath(path) };
    delete properties.properties.path;
    // Full addresses and referrers carry queries (and sometimes emails): never kept (WD-142).
    delete properties.properties.url;
    delete properties.properties.referrer;
    delete properties.properties.search;
  }
  if (type === 'screen' && name) context.screen = name;
  for (const part of ['app', 'library'] as const) {
    const value = rawContext[part];
    if (isObject(value)) context[part] = { name: text(value.name, 60), version: text(value.version, 30) };
  }
  const deviceId = rawContext.device && isObject(rawContext.device) ? rawContext.device.id : undefined;
  if (typeof deviceId === 'string' && ANONYMOUS_ID.test(deviceId)) context.deviceId = deviceId;
  const consentRaw = isObject(rawContext.consent) ? rawContext.consent : {};
  const consent: CleanEvent['consent'] = {};
  if (typeof consentRaw.analytics === 'boolean') consent.analytics = consentRaw.analytics;
  if (typeof consentRaw.marketing === 'boolean') consent.marketing = consentRaw.marketing;
  return {
    ok: true,
    event: { type: type as CdpEventType, messageId, anonymousId, userId, name, properties: properties.properties, traits, context, consent, timestamp, hidden: properties.hidden },
  };
}

/** The events of a request body: one event, or { batch: [...] } (at most 100). */
export function readBody(body: unknown): { ok: true; writeKey: string | null; events: unknown[]; batch: boolean } | { ok: false; code: 'cdp_event_invalid' | 'cdp_batch_too_large' } {
  if (!isObject(body)) return { ok: false, code: 'cdp_event_invalid' };
  const writeKey = typeof body.writeKey === 'string' ? body.writeKey : null;
  if (body.batch !== undefined) {
    if (!Array.isArray(body.batch) || body.batch.length === 0) return { ok: false, code: 'cdp_event_invalid' };
    if (body.batch.length > CDP_LIMITS.batchEvents) return { ok: false, code: 'cdp_batch_too_large' };
    return { ok: true, writeKey, events: body.batch, batch: true };
  }
  const { writeKey: _ignored, ...event } = body;
  return { ok: true, writeKey, events: [event], batch: false };
}

/** The key from "Authorization: Bearer <key>" or "Basic base64(<key>:)" (the Segment style), else the body's. */
export function keyFrom(authorization: string | undefined, bodyKey: string | null): string | null {
  if (authorization) {
    const [scheme, value = ''] = authorization.trim().split(/\s+/, 2);
    if (scheme?.toLowerCase() === 'bearer') return value;
    if (scheme?.toLowerCase() === 'basic') {
      try {
        return Buffer.from(value, 'base64').toString('utf8').split(':')[0] ?? null;
      } catch {
        return null;
      }
    }
  }
  return bodyKey;
}

// ------------------------------------------------------------ consent (WD-248)

export type LedgerStatus = 'given' | 'withdrawn' | 'objected' | 'none' | undefined;

export type ConsentInput = {
  /** The country pack's tracking.analyticsConsentRequired. */
  required: boolean;
  flags: { analytics?: boolean; marketing?: boolean };
  /** The known contact's latest site_analytics / site_marketing choice (undefined: no contact yet). */
  ledger?: { analytics: LedgerStatus; marketing: LedgerStatus };
  privacySignal: boolean;
};

/**
 * keep: the event may be kept with its ids; link: it may name a known person (needs marketing
 * consent, as for the website). A withdrawal or objection in the person's ledger always wins; a
 * "false" from the app always wins; with no flag, the ledger's "given" counts.
 */
export function consentDecision(input: ConsentInput): { keep: boolean; link: boolean } {
  if (input.privacySignal) return { keep: false, link: false };
  const refused = (status: LedgerStatus) => status === 'withdrawn' || status === 'objected';
  const analytics =
    input.flags.analytics === false || refused(input.ledger?.analytics)
      ? false
      : input.flags.analytics === true || input.ledger?.analytics === 'given' || !input.required;
  const marketing = analytics && input.flags.marketing !== false && !refused(input.ledger?.marketing) && (input.flags.marketing === true || input.ledger?.marketing === 'given');
  return { keep: analytics, link: marketing };
}

/** An allowed origin as people type it: "https://shop.example" (scheme and host, optional port). */
export function readOrigin(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (url.pathname !== '/' || url.search || url.hash || url.username || url.password) return null;
    return url.origin.toLowerCase();
  } catch {
    return null;
  }
}
