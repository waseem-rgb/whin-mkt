// M08-08: missed-call providers behind one interface (no database; unit-tested). Only the mock
// provider is built: it signs like every WHIN-MKT webhook (Whinora-Signature: t=…,v1=HMAC-SHA256
// over "<t>.<raw body>", 5-minute window). Real providers (candidates: Exotel, Knowlarity, Ozonetel
// in India; the UAE provider to be confirmed) implement the same two methods once chosen (WD-83).
import { signWebhookBody, verifyWebhookSignature } from '../integrations/webhook-signature.js';

export const MISSED_CALL_PROVIDERS = ['mock'] as const;
export type MissedCallProviderKind = (typeof MISSED_CALL_PROVIDERS)[number];

/** One missed call as every provider's webhook is read into. */
export type MissedCallEvent = { callId: string; from: string; to: string | null; calledAt: string | null };

export type MissedCallRequest = { headers: Record<string, string | undefined>; rawBody: string };

export interface MissedCallProvider {
  readonly kind: MissedCallProviderKind;
  verify(request: MissedCallRequest, secret: string, now: Date): { ok: true } | { ok: false; reason: 'malformed' | 'mismatch' | 'too_old' };
  parse(rawBody: string): MissedCallEvent[];
  /** The mock telephony provider: a signed missed-call webhook. */
  signedCall(call: MissedCallEvent, secret: string, now: Date): MissedCallRequest;
}

const cut = (value: unknown, max = 200): string | null => (typeof value === 'string' || typeof value === 'number' ? String(value).trim().slice(0, max) || null : null);

export const mockMissedCallProvider: MissedCallProvider = {
  kind: 'mock',
  verify(request, secret, now) {
    return verifyWebhookSignature(request.headers['whinora-signature'], request.rawBody, [secret], now);
  },
  parse(rawBody) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawBody);
    } catch {
      return [];
    }
    if (!parsed || typeof parsed !== 'object') return [];
    const list = (Array.isArray((parsed as { calls?: unknown }).calls) ? (parsed as { calls: unknown[] }).calls : [parsed]) as Record<string, unknown>[];
    const out: MissedCallEvent[] = [];
    for (const item of list.slice(0, 50)) {
      const callId = cut(item?.callId);
      const from = cut(item?.from, 40);
      if (!callId || !/^[A-Za-z0-9._:-]{1,200}$/.test(callId) || !from) continue;
      out.push({ callId, from, to: cut(item.to, 40), calledAt: cut(item.calledAt, 40) });
    }
    return out;
  },
  signedCall(call, secret, now) {
    const body = JSON.stringify(call);
    return { headers: { 'content-type': 'application/json', 'whinora-signature': signWebhookBody([secret], body, now) }, rawBody: body };
  },
};

export const MISSED_CALL_PROVIDER: Record<MissedCallProviderKind, MissedCallProvider> = { mock: mockMissedCallProvider };
