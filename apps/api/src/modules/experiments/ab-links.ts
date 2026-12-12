// M27-01: the pure parts of a real A/B message (no database): the signed open and click addresses,
// the email's HTML and text, and the SMS / WhatsApp text. A click address names only the company,
// the message and the link's number: the address it leads to is read again from the test's own
// variant, never from the request (no open redirect). Links in a variant are its https addresses.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { b64ToUuid, uuidToB64 } from '../privacy/preferences.service.js';
import type { Language } from '../../errors/messages.js';

/** At most this many links of a message are tracked (the rest are left as they are). */
export const MAX_LINKS = 10;
const OPEN = 'o';
const TOKEN = /^([A-Za-z0-9_-]{22})([A-Za-z0-9_-]{22})([o0-9])\.([A-Za-z0-9_-]{22})$/;
const LINK = /https:\/\/[^\s<>"'`]+[^\s<>"'`.,;:!?)\]]/g;

const mac = (secret: string, body: string) => createHmac('sha256', `${secret}:ab-message`).update(body).digest().subarray(0, 16).toString('base64url');

/** A token for the message's open pixel (link null) or its n-th link. */
export function signAbToken(secret: string, tenantId: string, messageId: string, link: number | null): string {
  const body = `${uuidToB64(tenantId)}${uuidToB64(messageId)}${link === null ? OPEN : String(link)}`;
  return `${body}.${mac(secret, body)}`;
}

export function readAbToken(secret: string, token: string): { tenantId: string; messageId: string; link: number | null } | null {
  const match = TOKEN.exec(token);
  if (!match) return null;
  const body = `${match[1]}${match[2]}${match[3]}`;
  const given = Buffer.from(match[4]!);
  const expected = Buffer.from(mac(secret, body));
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  const tenantId = b64ToUuid(match[1]!);
  const messageId = b64ToUuid(match[2]!);
  if (!tenantId || !messageId) return null;
  return { tenantId, messageId, link: match[3] === OPEN ? null : Number(match[3]) };
}

/** The distinct https links of a text, in order of first use. */
export function linksIn(text: string): string[] {
  return [...new Set(text.match(LINK) ?? [])];
}

/** Every tracked link replaced by its address (the n-th distinct link → wrap(n)). */
export function wrapLinks(text: string, wrap: (index: number) => string): string {
  return fillLinks(marked(text).body, wrap);
}

const MARK = /\u0001(\d+)\u0001/g;

/** The tracked links of a text as numbered marks (\u0001n\u0001), and the links in that order. */
function marked(text: string): { body: string; targets: string[] } {
  const links = linksIn(text).slice(0, MAX_LINKS);
  return { body: text.replace(LINK, (url) => (links.includes(url) ? `\u0001${links.indexOf(url)}\u0001` : url)), targets: links };
}

/**
 * Fix round 1 (WD-391): a variant's message for one person. The links are numbered on the variant AS
 * WRITTEN (so a filled-in https value never shifts the numbers or becomes a tracked link), then the
 * merge fields are filled — in the text, and in each link (values URL-encoded) to give the address
 * that link leads to for this person. The body keeps the links as marks for abEmail / fillLinks.
 */
export function personalBody(raw: string, fill: (text: string) => string, fillUrl: (url: string) => string): { body: string; targets: string[] } {
  const { body, targets } = marked(raw);
  const parts = body.split(MARK);
  // split with one group: text, index, text, index, …; only the text parts are filled.
  const filled = parts.map((part, index) => (index % 2 === 1 ? `\u0001${part}\u0001` : fill(part).replaceAll('\u0001', ''))).join('');
  return { body: filled, targets: targets.map(fillUrl) };
}

/** Every link mark replaced by its tracked address. */
export function fillLinks(body: string, wrap: (index: number) => string): string {
  return body.replace(MARK, (_, index: string) => wrap(Number(index)));
}

/** The checks' language for a text: Arabic or Devanagari letters, else English. */
export const languageOf = (text: string): Language => (/[؀-ۿ]/.test(text) ? 'ar' : /[ऀ-ॿ]/.test(text) ? 'hi' : 'en');

const FOOTER: Record<Language, { unsubscribe: string; preferences: string; why: string }> = {
  en: { unsubscribe: 'Unsubscribe', preferences: 'Your preferences', why: 'You get this email from {brand} because you agreed to hear from us.' },
  ar: { unsubscribe: 'إلغاء الاشتراك', preferences: 'تفضيلاتك', why: 'تصلك هذه الرسالة من {brand} لأنك وافقت على تلقي رسائلنا.' },
  hi: { unsubscribe: 'सदस्यता छोड़ें', preferences: 'आपकी पसंद', why: 'आपको यह ईमेल {brand} से मिल रहा है क्योंकि आपने हमसे सुनने की सहमति दी है।' },
};

const escape = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');

/** The variant's message as text: the content, then the offer on its own line. */
export function messageText(content: string, offer: string): string {
  return [content.trim(), offer.trim()].filter(Boolean).join('\n\n');
}

/** body: plain text (its links are found here), or — with targets — a personalBody with link marks. */
export type EmailParts = { body: string; targets?: string[]; brand: string; unsubscribe: string; preferences: string; pixel: string; click: (index: number) => string };

/** The email of a real A/B test: escaped text in paragraphs, tracked links, the footer and the open pixel. */
export function abEmail(parts: EmailParts): { html: string; text: string; language: Language } {
  // The links are marks before escaping (their number is the message's, not the paragraph's).
  const { body, targets: links } = parts.targets ? { body: parts.body, targets: parts.targets } : marked(parts.body);
  const language = languageOf(body);
  const words = FOOTER[language];
  const dir = language === 'ar' ? 'rtl' : 'ltr';
  const paragraphs = body
    .split(/\n{2,}/)
    .map((paragraph) => {
      const linked = escape(paragraph).replace(MARK, (_, index: string) => `<a href="${escape(parts.click(Number(index)))}">${escape(links[Number(index)] ?? '')}</a>`);
      return `<p style="margin:0 0 16px">${linked.replaceAll('\n', '<br>')}</p>`;
    })
    .join('');
  const why = escape(words.why.replace('{brand}', parts.brand));
  const html =
    `<!doctype html><html lang="${language}" dir="${dir}"><body style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#1f2933">` +
    `<div dir="${dir}" style="max-width:600px;margin:0 auto;padding:16px">${paragraphs}` +
    `<hr style="border:0;border-top:1px solid #d9dee5;margin:24px 0"><p style="font-size:12px;color:#52606d;margin:0">${why}<br>` +
    `<a href="${escape(parts.unsubscribe)}">${escape(words.unsubscribe)}</a> · <a href="${escape(parts.preferences)}">${escape(words.preferences)}</a></p>` +
    `<img src="${escape(parts.pixel)}" width="1" height="1" alt="" style="display:block;border:0"></div></body></html>`;
  const text = `${fillLinks(body, parts.click)}\n\n--\n${words.why.replace('{brand}', parts.brand)}\n${words.unsubscribe}: ${parts.unsubscribe}\n${words.preferences}: ${parts.preferences}`;
  return { html, text, language };
}

/**
 * A stable order of people for a test: each person's place comes from a hash of the test and the
 * person, so the same audience always splits the same way (the same person, the same group).
 */
export function rankOf(testId: string, contactId: string): string {
  return createHash('sha256').update(`ab:${testId}:${contactId}`).digest('hex');
}

/**
 * The test group and its variants from an audience: the first floor(n × test %) people in hash order
 * form the test group, split in that order by the shares (whole people, as groupSizes counts them);
 * everyone else is the rest. Returns the label per person in the test group.
 */
export function splitAudience(testId: string, contactIds: readonly string[], perVariant: readonly number[], labels: readonly string[]): Map<string, string> {
  const ordered = [...contactIds].sort((a, b) => {
    const ra = rankOf(testId, a);
    const rb = rankOf(testId, b);
    return ra < rb ? -1 : ra > rb ? 1 : a < b ? -1 : 1;
  });
  const out = new Map<string, string>();
  let at = 0;
  perVariant.forEach((count, index) => {
    for (let n = 0; n < count && at < ordered.length; n += 1) out.set(ordered[at++]!, labels[index]!);
  });
  return out;
}
