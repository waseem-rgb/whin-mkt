// M06-06: the generic email event format, for the local mock and for SMTP set-ups (a bounce
// processor or relay posts events to us). Signed like every WHIN webhook (M00-10):
//   Whinora-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">
// Body: { "id": "...", "type": "delivered|bounced|complained|opened|clicked|unsubscribed|deferred",
//         "createdAt": ISO, "data": { "email", "bounce": "hard|soft", "messageId", "url", "reason" } }
// One event or { "events": [ ... ] }.
import { signWebhookBody, verifyWebhookSignature } from '../../integrations/webhook-signature.js';
import { cut, emailOf, EVENT_TYPES, type EventType, header, isoFrom, type NormalisedEvent, parseJson, type WebhookCheck, type WebhookKeys, type WebhookRequest } from './types.js';

export const GENERIC_SIGNATURE_HEADER = 'whinora-signature';

export function verifyGeneric(request: WebhookRequest, keys: WebhookKeys, now: Date): WebhookCheck {
  if (!keys.sharedSecret) return { ok: false, reason: 'mismatch' };
  return verifyWebhookSignature(header(request, GENERIC_SIGNATURE_HEADER), request.rawBody, [keys.sharedSecret], now);
}

export function parseGeneric(rawBody: string): NormalisedEvent[] {
  const parsed = parseJson(rawBody) as Record<string, unknown> | null;
  if (!parsed || typeof parsed !== 'object') return [];
  const list = Array.isArray(parsed.events) ? parsed.events : [parsed];
  const out: NormalisedEvent[] = [];
  for (const item of list as Record<string, unknown>[]) {
    if (!item || typeof item !== 'object') continue;
    const data = (item.data && typeof item.data === 'object' ? item.data : {}) as Record<string, unknown>;
    const email = emailOf(data.email);
    const type = item.type as EventType;
    if (typeof item.id !== 'string' || !/^[A-Za-z0-9._:-]{1,100}$/.test(item.id) || !email || !(EVENT_TYPES as readonly string[]).includes(type)) continue;
    out.push({
      eventId: item.id,
      type,
      email,
      bounce: type === 'bounced' ? (data.bounce === 'soft' ? 'soft' : 'hard') : null,
      messageId: cut(data.messageId, 200),
      occurredAt: isoFrom(item.createdAt),
      url: type === 'clicked' ? cut(data.url, 500) : null,
      reason: cut(data.reason, 200),
      ...(type === 'opened' ? { machineOpen: data.machineOpen === true, userAgent: cut(data.userAgent, 300), ip: cut(data.ip, 64) } : {}),
    });
  }
  return out;
}

/** A signed generic event (the mock's "simulate" button, and test fixtures). */
export function signedGenericEvent(
  secret: string,
  event: { id: string; type: EventType; email: string; bounce?: 'hard' | 'soft'; messageId?: string; url?: string; reason?: string; machineOpen?: boolean; userAgent?: string; ip?: string },
  now: Date = new Date(),
): WebhookRequest {
  const body = JSON.stringify({
    id: event.id,
    type: event.type,
    createdAt: now.toISOString(),
    data: { email: event.email, bounce: event.bounce, messageId: event.messageId, url: event.url, reason: event.reason, machineOpen: event.machineOpen, userAgent: event.userAgent, ip: event.ip },
  });
  return { headers: { 'content-type': 'application/json', [GENERIC_SIGNATURE_HEADER]: signWebhookBody([secret], body, now) }, rawBody: body };
}
