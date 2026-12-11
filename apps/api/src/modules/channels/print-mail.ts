// M20-10: direct mail through a print API — Lob and PostGrid (requests built here, answers read
// here; no network in tests) and the practice partner. A piece is a postcard (front and back) or a
// letter (one page of text). Addresses are checked before a piece is made: Lob's and PostGrid's
// verification, or in practice the postal code format of the country.
import { createHmac, timingSafeEqual } from 'node:crypto';

export type PostalAddress = { name: string; line1: string; line2: string | null; city: string; region: string | null; postalCode: string | null; country: string };
export type MailFormat = 'postcard' | 'letter';
export type MailStatus = 'rendered' | 'mailed' | 'in_transit' | 'delivered' | 'returned' | 'failed';
export type BuiltRequest = { method: 'POST'; url: string; headers: Record<string, string>; body: string };
export type AddressCheck = { ok: true } | { ok: false; reason: 'address_undeliverable' | 'address_incomplete' | 'country_not_served' };

/** Where each partner prints and posts (Lob and PostGrid: North America and the UK; India and UAE need a local partner, WD-310). */
export const SERVED: Record<'practice' | 'lob' | 'postgrid', readonly string[]> = {
  practice: ['IN', 'AE', 'US', 'GB', 'CA'],
  lob: ['US'],
  postgrid: ['US', 'CA', 'GB'],
};

/** Postal code formats (practice address check). The UAE has no postal codes. */
const POSTAL: Record<string, RegExp | null> = {
  IN: /^[1-9]\d{5}$/,
  AE: null,
  US: /^\d{5}(-\d{4})?$/,
  GB: /^[A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2}$/i,
  CA: /^[A-Z]\d[A-Z] ?\d[A-Z]\d$/i,
};

/** Complete enough to post: line 1, city, country, and a postal code where the country has them. */
export function addressProblems(address: Partial<PostalAddress> | null): string[] {
  if (!address) return ['line1', 'city', 'country'];
  const missing: string[] = [];
  if (!address.line1?.trim()) missing.push('line1');
  if (!address.city?.trim()) missing.push('city');
  if (!address.country || !/^[A-Z]{2}$/.test(address.country)) missing.push('country');
  else if (POSTAL[address.country] !== null && !address.postalCode?.trim()) missing.push('postalCode');
  return missing;
}

/** The practice partner's check: complete, a served country, the postal code's format. */
export function practiceCheck(address: PostalAddress): AddressCheck {
  if (addressProblems(address).length) return { ok: false, reason: 'address_incomplete' };
  if (!SERVED.practice.includes(address.country)) return { ok: false, reason: 'country_not_served' };
  const format = POSTAL[address.country];
  if (format && !format.test((address.postalCode ?? '').trim())) return { ok: false, reason: 'address_undeliverable' };
  return { ok: true };
}

/** {{firstName}}, {{lastName}}, {{city}}, {{brand}}: the merge fields of a piece (unknown ones stay empty). */
export function merge(text: string, values: Record<string, string | null | undefined>): string {
  return text.replace(/\{\{\s*([a-zA-Z]+)\s*\}\}/g, (_, name: string) => values[name] ?? '');
}

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
/** The printed side: the text, escaped, in a plain page (right to left for Arabic). */
export function sideHtml(text: string, rtl: boolean): string {
  return `<html><body dir="${rtl ? 'rtl' : 'ltr'}" style="font-family:sans-serif;font-size:14pt;margin:0.4in">${escapeHtml(text).replace(/\n/g, '<br>')}</body></html>`;
}

const basic = (key: string) => `Basic ${Buffer.from(`${key}:`).toString('base64')}`;
const lobAddress = (address: PostalAddress) => ({ name: address.name.slice(0, 40), address_line1: address.line1, address_line2: address.line2 ?? undefined, address_city: address.city, address_state: address.region ?? undefined, address_zip: address.postalCode ?? undefined, address_country: address.country });
const postgridAddress = (address: PostalAddress) => ({ firstName: address.name.slice(0, 40), addressLine1: address.line1, addressLine2: address.line2 ?? undefined, city: address.city, provinceOrState: address.region ?? undefined, postalOrZip: address.postalCode ?? undefined, countryCode: address.country });

/** Lob: the US address check. */
export function lobVerifyRequest(key: string, address: PostalAddress): BuiltRequest {
  return { method: 'POST', url: 'https://api.lob.com/v1/us_verifications', headers: { Authorization: basic(key), 'Content-Type': 'application/json' }, body: JSON.stringify({ primary_line: address.line1, secondary_line: address.line2 ?? '', city: address.city, state: address.region ?? '', zip_code: address.postalCode ?? '' }) };
}
export function lobVerifyAnswer(status: number, text: string): AddressCheck | { ok: false; reason: 'provider_rejected' | 'provider_unreachable' } {
  if (status === 401 || status === 403) return { ok: false, reason: 'provider_rejected' };
  if (status >= 500 || status === 429) return { ok: false, reason: 'provider_unreachable' };
  try {
    const json = JSON.parse(text) as { deliverability?: string };
    return json.deliverability && json.deliverability.startsWith('deliverable') ? { ok: true } : { ok: false, reason: 'address_undeliverable' };
  } catch {
    return { ok: false, reason: 'provider_unreachable' };
  }
}

/** PostGrid: the address check. */
export function postgridVerifyRequest(key: string, address: PostalAddress): BuiltRequest {
  return { method: 'POST', url: 'https://api.postgrid.com/v1/addver/verifications', headers: { 'x-api-key': key, 'Content-Type': 'application/json' }, body: JSON.stringify({ address: { line1: address.line1, line2: address.line2 ?? undefined, city: address.city, provinceOrState: address.region ?? undefined, postalOrZip: address.postalCode ?? undefined, country: address.country.toLowerCase() } }) };
}
export function postgridVerifyAnswer(status: number, text: string): AddressCheck | { ok: false; reason: 'provider_rejected' | 'provider_unreachable' } {
  if (status === 401 || status === 403) return { ok: false, reason: 'provider_rejected' };
  if (status >= 500 || status === 429) return { ok: false, reason: 'provider_unreachable' };
  try {
    const json = JSON.parse(text) as { status?: string; data?: { status?: string } };
    return json.status === 'success' && (json.data?.status === 'verified' || json.data?.status === 'corrected') ? { ok: true } : { ok: false, reason: 'address_undeliverable' };
  } catch {
    return { ok: false, reason: 'provider_unreachable' };
  }
}

export type PieceInput = { key: string; format: MailFormat; to: PostalAddress; from: PostalAddress; front: string; back: string; rtl: boolean; reference: string };

/** Lob: a 4x6 postcard or a one-page black-and-white letter. */
export function lobPieceRequest(input: PieceInput): BuiltRequest {
  const common = { to: lobAddress(input.to), from: lobAddress(input.from), metadata: { whin: input.reference } };
  const body = input.format === 'postcard' ? { ...common, size: '4x6', front: sideHtml(input.front, input.rtl), back: sideHtml(input.back, input.rtl) } : { ...common, file: sideHtml(`${input.front}\n\n${input.back}`, input.rtl), color: false, use_type: 'marketing' };
  return { method: 'POST', url: `https://api.lob.com/v1/${input.format === 'postcard' ? 'postcards' : 'letters'}`, headers: { Authorization: basic(input.key), 'Content-Type': 'application/json', 'Idempotency-Key': input.reference }, body: JSON.stringify(body) };
}

/** PostGrid: a 6x4 postcard or a letter. */
export function postgridPieceRequest(input: PieceInput): BuiltRequest {
  const common = { to: postgridAddress(input.to), from: postgridAddress(input.from), metadata: { whin: input.reference } };
  const body = input.format === 'postcard' ? { ...common, size: '6x4', frontHTML: sideHtml(input.front, input.rtl), backHTML: sideHtml(input.back, input.rtl) } : { ...common, html: sideHtml(`${input.front}\n\n${input.back}`, input.rtl) };
  return { method: 'POST', url: `https://api.postgrid.com/print-mail/v1/${input.format === 'postcard' ? 'postcards' : 'letters'}`, headers: { 'x-api-key': input.key, 'Content-Type': 'application/json', 'Idempotency-Key': input.reference }, body: JSON.stringify(body) };
}

/** Both partners answer with the piece's id ("psc_…", "ltr_…", "postcard_…", "letter_…"). */
export function pieceAnswer(status: number, text: string): { ok: true; id: string } | { ok: false; failure: string } {
  if (status === 401 || status === 403) return { ok: false, failure: 'credential_rejected' };
  if (status === 429 || status >= 500) return { ok: false, failure: 'provider_unreachable' };
  try {
    const json = JSON.parse(text) as { id?: string };
    if (status < 300 && typeof json.id === 'string' && /^[A-Za-z0-9_]{3,100}$/.test(json.id)) return { ok: true, id: json.id };
  } catch {
    // fall through
  }
  return { ok: false, failure: 'provider_rejected' };
}

/** Lob-Signature: hex HMAC-SHA256 of "<Lob-Signature-Timestamp>.<raw body>" with the webhook secret; at most 5 minutes old. */
export function lobSignature(secret: string, timestamp: string, raw: Buffer | string): string {
  return createHmac('sha256', secret).update(`${timestamp}.${raw.toString()}`).digest('hex');
}
export function verifyLob(secret: string, timestamp: string | undefined, signature: string | undefined, raw: Buffer, now: Date): boolean {
  if (!timestamp || !signature || !/^\d{10,13}$/.test(timestamp)) return false;
  const at = Number(timestamp.length === 13 ? timestamp : `${timestamp}000`);
  if (Math.abs(now.getTime() - at) > 5 * 60_000) return false;
  const expected = Buffer.from(lobSignature(secret, timestamp, raw));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

const LOB_EVENTS: Record<string, MailStatus> = { rendered_pdf: 'rendered', mailed: 'mailed', in_transit: 'in_transit', in_local_area: 'in_transit', processed_for_delivery: 'in_transit', delivered: 'delivered', returned_to_sender: 'returned', re_routed: 'in_transit' };
/** A Lob tracking event: { id: "evt_…", event_type: { id: "postcard.mailed" }, body: { id: "psc_…" } }. */
export function readLob(raw: Buffer): { eventId: string; pieceId: string; status: MailStatus } | null {
  try {
    const json = JSON.parse(raw.toString('utf8')) as { id?: string; event_type?: { id?: string }; body?: { id?: string } };
    const kind = /^(postcard|letter)\.([a-z_]+)$/.exec(json.event_type?.id ?? '')?.[2];
    const status = kind ? LOB_EVENTS[kind] : undefined;
    if (!json.id || !json.body?.id || !status) return null;
    return { eventId: json.id.slice(0, 200), pieceId: json.body.id.slice(0, 200), status };
  } catch {
    return null;
  }
}

const POSTGRID_STATUS: Record<string, MailStatus> = { printing: 'rendered', processed_for_delivery: 'mailed', in_transit: 'in_transit', completed: 'delivered', returned_to_sender: 'returned', cancelled: 'failed' };
/** A PostGrid event: { id, type: "postcard.updated", data: { id: "postcard_…", status } } (the address carries our token). */
export function readPostgrid(raw: Buffer): { eventId: string; pieceId: string; status: MailStatus } | null {
  try {
    const json = JSON.parse(raw.toString('utf8')) as { id?: string; type?: string; data?: { id?: string; status?: string } };
    const status = POSTGRID_STATUS[json.data?.status ?? ''];
    if (!json.data?.id || !status) return null;
    return { eventId: (json.id ?? `${json.data.id}:${json.data.status}`).slice(0, 200), pieceId: json.data.id.slice(0, 200), status };
  } catch {
    return null;
  }
}
