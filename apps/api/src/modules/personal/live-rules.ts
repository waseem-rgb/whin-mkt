// M26-06: live email content, the pure part (WD-356, WD-390). A {{live_<key>}} variable becomes, per
// message, a picture whose address carries a signed token (company, item, the email message, language
// and the last day it is drawn): the picture is drawn when the email is opened, so a countdown, a stock
// count or the weather is right at that time. The token names the message, never the person: the
// person (for their city) is looked up from the message on the server. A token that does not verify
// is refused (404); nothing in it can be changed or guessed; after its last day it draws a neutral
// picture.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { b64ToUuid, uuidToB64 } from '../privacy/preferences.service.js';
import { Canvas, encodePng, type Rgb } from './png.js';
import type { Weather } from './weather.js';
import type { Language } from './personal-rules.js';

export const LIVE_KINDS = ['countdown', 'stock', 'weather'] as const;
export type LiveKind = (typeof LIVE_KINDS)[number];
/** A live picture is drawn for this many days after the email was sent; then a neutral picture. */
export const LIVE_DAYS = 60;
const DAY_MS = 86_400_000;
export type LiveToken = { tenantId: string; itemId: string; messageId: string | null; language: Language };
export type LiveParts = LiveToken & { expiresAt: Date };

const LANGUAGE_CODE: Record<Language, string> = { en: 'e', ar: 'a', hi: 'h' };
const CODE_LANGUAGE: Record<string, Language> = { e: 'en', a: 'ar', h: 'hi' };
const NO_ONE = 'AAAAAAAAAAAAAAAAAAAAAA';
/** tenant, item, message (22 each), language (1), last day (4, base 36 days since 1970), signature (22). */
export const LIVE_TOKEN_LENGTH = 93;
const TOKEN = /^([A-Za-z0-9_-]{22})([A-Za-z0-9_-]{22})([A-Za-z0-9_-]{22})([eah])([0-9a-z]{4})([A-Za-z0-9_-]{22})$/;

const mac = (secret: string, body: string) => createHmac('sha256', `${secret}:personal-live`).update(body).digest().subarray(0, 16).toString('base64url');

/** The message's token; it is drawn live until LIVE_DAYS after now. */
export function signLive(secret: string, token: LiveToken, now = new Date()): string {
  const lastDay = Math.floor(now.getTime() / DAY_MS) + LIVE_DAYS;
  const body = `${uuidToB64(token.tenantId)}${uuidToB64(token.itemId)}${token.messageId ? uuidToB64(token.messageId) : NO_ONE}${LANGUAGE_CODE[token.language]}${lastDay.toString(36).padStart(4, '0')}`;
  return `${body}${mac(secret, body)}`;
}

/** The parts of a correctly signed token (expired or not: the caller decides), else null. */
export function readLive(secret: string, text: string): LiveParts | null {
  const match = TOKEN.exec(text);
  if (!match) return null;
  const body = text.slice(0, -22);
  // Compare the written characters, not the decoded bytes: the last base64url character carries
  // spare bits, so two spellings decode alike and a changed signature must still be refused.
  const given = Buffer.from(match[6]!, 'utf8');
  const expected = Buffer.from(mac(secret, body), 'utf8');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  const tenantId = b64ToUuid(match[1]!);
  const itemId = b64ToUuid(match[2]!);
  const messageId = match[3] === NO_ONE ? null : b64ToUuid(match[3]!);
  if (!tenantId || !itemId || (match[3] !== NO_ONE && !messageId)) return null;
  const lastDay = parseInt(match[5]!, 36);
  return { tenantId, itemId, messageId, language: CODE_LANGUAGE[match[4]!]!, expiresAt: new Date((lastDay + 1) * DAY_MS) };
}

/** The signature part of a token (used to count an open at most once a minute). */
export const liveSignature = (token: string) => token.slice(-22);

/** The marker a {{live_<key>}} value carries until the email's HTML is finished. */
export const liveMarker = (token: string, caption: string) => `[[whin-live:${token}|${Buffer.from(caption).toString('base64url')}]]`;
const MARKER = /\[\[whin-live:([A-Za-z0-9_-]{93})\|([A-Za-z0-9_-]*)\]\]/g;

const escapeAttr = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Turn the markers into pictures in the HTML and into the caption alone in the text and subject. */
export function finishLive(email: { subject: string; html: string; text: string }, apiUrl: string): { subject: string; html: string; text: string } {
  const caption = (raw: string) => Buffer.from(raw, 'base64url').toString('utf8');
  return {
    subject: email.subject.replace(MARKER, (_, __, text: string) => caption(text)),
    text: email.text.replace(MARKER, (_, __, text: string) => caption(text)),
    html: email.html.replace(MARKER, (_, token: string, text: string) => `<img src="${apiUrl}/v1/public/live/${token}.png" width="${WIDTH}" height="${HEIGHT}" alt="${escapeAttr(caption(text))}" style="display:block;max-width:100%;height:auto;border:0">`),
  };
}

export const WIDTH = 480;
export const HEIGHT = 120;
const INK: Rgb = [17, 24, 39];
const SOFT: Rgb = [107, 114, 128];
const PAPER: Rgb = [255, 255, 255];
const ACCENT: Rgb = [109, 40, 217];
const SUN: Rgb = [245, 158, 11];
const CLOUD: Rgb = [156, 163, 175];
const RAIN: Rgb = [59, 130, 246];

/** What the picture says, as plain parts (tested without drawing). */
export type LiveFace = { big: string; small: string; icon: 'sunny' | 'cloudy' | 'rain' | null };

/** The picture of a paused or archived item: the frame only. */
export const NEUTRAL: LiveFace = { big: '', small: '', icon: null };

export function countdownFace(endsAt: Date, now: Date): LiveFace {
  const left = Math.max(0, Math.floor((endsAt.getTime() - now.getTime()) / 60_000));
  if (left <= 0) return { big: 'ENDED', small: '', icon: null };
  const days = Math.floor(left / 1440);
  const hours = Math.floor((left % 1440) / 60);
  const minutes = left % 60;
  const two = (value: number) => String(value).padStart(2, '0');
  return { big: `${two(days)}:${two(hours)}:${two(minutes)}`, small: 'DAYS  HRS  MIN', icon: null };
}

export function stockFace(stock: number | null, lowAt: number): LiveFace {
  if (stock === null) return { big: 'IN STOCK', small: '', icon: null };
  if (stock <= 0) return { big: 'SOLD OUT', small: '', icon: null };
  return { big: `${stock} LEFT`, small: stock <= lowAt ? 'HURRY' : '', icon: null };
}

export function weatherFace(weather: Weather | null): LiveFace {
  if (!weather) return { big: '', small: '', icon: null };
  return { big: `${weather.temperatureC}°C`, small: weather.city.toUpperCase().slice(0, 24), icon: weather.sky };
}

/** The picture (PNG bytes). */
export function drawFace(face: LiveFace): Buffer {
  const canvas = new Canvas(WIDTH, HEIGHT, PAPER);
  canvas.rect(0, 0, WIDTH, 4, ACCENT);
  let left = 24;
  if (face.icon) {
    const cx = 64;
    const cy = 62;
    if (face.icon === 'sunny') canvas.circle(cx, cy, 26, SUN);
    else {
      canvas.circle(cx - 14, cy, 18, CLOUD);
      canvas.circle(cx + 8, cy - 8, 22, CLOUD);
      canvas.rect(cx - 30, cy, 60, 18, CLOUD);
      if (face.icon === 'rain') for (let drop = 0; drop < 4; drop += 1) canvas.rect(cx - 22 + drop * 14, cy + 26, 4, 10, RAIN);
    }
    left = 120;
  }
  const room = WIDTH - left - 24;
  const bigScale = Math.max(2, Math.min(8, Math.floor(room / Math.max(1, Canvas.textWidth(face.big, 1)))));
  canvas.text(face.big, left, face.small ? 22 : 32, bigScale, INK);
  if (face.small) canvas.text(face.small, left, 22 + 7 * bigScale + 12, 2, SOFT);
  return encodePng(canvas);
}
