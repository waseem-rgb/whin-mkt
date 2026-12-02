// M06-05: the pure rules of email reports (WD-40), tested without a database:
// - machine opens (Apple Mail Privacy Protection and similar proxies);
// - tracked links: every https link in a sent email is rewritten to a signed per-message, per-link
//   address; the signature names the company, the recipient row and the link, so the redirect can
//   only go to the address recorded for that link of that send;
// - rates with a stated denominator, worked out in integers (never floating-point percentages);
// - order attribution (last email click within 7 days) and revenue per currency in decimal units.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { BlockList, isIP } from 'node:net';
import { normaliseAmount, toUnits } from '../identity/decimal-amount.js';
import { b64ToUuid, uuidToB64 } from '../privacy/preferences.service.js';

// ------------------------------------------------------------ machine opens

/**
 * Apple's Mail Privacy Protection proxies fetch every picture through Apple's network (17.0.0.0/8
 * and Apple's IPv6 blocks) with a bare "Mozilla/5.0" user agent, whether or not the person opened
 * the email. Providers that know it say so (SendGrid `sg_machine_open`); otherwise these signs do.
 */
const APPLE_NETWORKS = new BlockList();
APPLE_NETWORKS.addSubnet('17.0.0.0', 8, 'ipv4');
APPLE_NETWORKS.addSubnet('2620:149::', 32, 'ipv6');
APPLE_NETWORKS.addSubnet('2a01:b740::', 32, 'ipv6');
APPLE_NETWORKS.addSubnet('2403:300::', 32, 'ipv6');

export function isMachineOpen(input: { providerFlag?: boolean | null; userAgent?: string | null; ip?: string | null }): boolean {
  if (input.providerFlag === true) return true;
  const agent = (input.userAgent ?? '').trim();
  if (agent === 'Mozilla/5.0') return true;
  const ip = (input.ip ?? '').trim().replace(/^::ffff:/i, '');
  const family = isIP(ip);
  if (family === 4 && APPLE_NETWORKS.check(ip, 'ipv4')) return true;
  if (family === 6 && APPLE_NETWORKS.check(ip, 'ipv6')) return true;
  return false;
}

// ------------------------------------------------------------ tracked links

const HREF = /href="(https:\/\/[^"]*)"/g;

function decodeAttr(text: string): string {
  return text.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

/** The https links of an email, in order of first appearance (decoded, deduplicated). */
export function trackableLinks(html: string, skip: (url: string) => boolean = () => false): string[] {
  const out: string[] = [];
  for (const match of html.matchAll(HREF)) {
    const url = decodeAttr(match[1]!);
    if (url.length > 2000 || /[\s<>"]/.test(url) || skip(url) || out.includes(url)) continue;
    out.push(url);
  }
  return out;
}

/** The email with each tracked link's href replaced by its redirect address (others untouched). */
export function rewriteLinks(html: string, addressOf: (url: string) => string | null): string {
  return html.replace(HREF, (whole, raw: string) => {
    const address = addressOf(decodeAttr(raw));
    return address ? `href="${address}"` : whole;
  });
}

const clickMac = (secret: string, tenantId: string, messageId: string, linkId: string) =>
  createHmac('sha256', secret).update(`email-click:${tenantId}:${messageId}:${linkId}`).digest('base64url').slice(0, 24);

export function clickToken(secret: string, tenantId: string, messageId: string, linkId: string): string {
  return `${uuidToB64(tenantId)}.${uuidToB64(messageId)}.${uuidToB64(linkId)}.${clickMac(secret, tenantId, messageId, linkId)}`;
}

export function readClickToken(secret: string, token: unknown): { tenantId: string; messageId: string; linkId: string } | null {
  if (typeof token !== 'string' || token.length > 120) return null;
  const [tenant, message, link, given, extra] = token.split('.');
  if (extra !== undefined || !tenant || !message || !link || !given) return null;
  const tenantId = b64ToUuid(tenant);
  const messageId = b64ToUuid(message);
  const linkId = b64ToUuid(link);
  if (!tenantId || !messageId || !linkId) return null;
  const expected = Buffer.from(clickMac(secret, tenantId, messageId, linkId));
  const got = Buffer.from(given);
  if (expected.length !== got.length || !timingSafeEqual(expected, got)) return null;
  return { tenantId, messageId, linkId };
}

/** The recorded address with the click id the shop can pass back (wmc=), fragment kept. */
export function landingAddress(url: string, clickId: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
  parsed.searchParams.set('wmc', clickId);
  return parsed.toString();
}

// ------------------------------------------------------------ rates

/** part / whole as a percentage with one decimal ("12.3"), rounded half up; null when whole is 0. */
export function rate(part: number, whole: number): string | null {
  if (!whole) return null;
  const tenths = Math.floor((part * 2000 + whole) / (2 * whole)); // round(part * 1000 / whole)
  return `${Math.floor(tenths / 10)}.${tenths % 10}`;
}

// ------------------------------------------------------------ attribution and revenue

/** WD-40: an order counts for an email when the person clicked it at most this many days before. */
export const ATTRIBUTION_DAYS = 7;

export type OrderForAttribution = { id: string; brandId: string; contactId: string | null; email: string | null; clickId: string | null; orderedAt: Date };
export type ClickForAttribution = { id: string; sendId: string; brandId: string; contactId: string | null; email: string; at: Date };
export type Attribution = { orderId: string; sendId: string; clickId: string; rule: 'click_id' | 'last_click' };

/**
 * Each order to at most one email send:
 * 1. the click id the shop passed back, when that click is of the same brand, before the order and
 *    within the window;
 * 2. otherwise the person's (same contact, or same address) LAST email click of the same brand in
 *    the window before the order.
 * Opens never count (machine opens make them unreliable).
 */
export function attributeOrders(orders: OrderForAttribution[], clicks: ClickForAttribution[], days = ATTRIBUTION_DAYS): Attribution[] {
  const window = days * 86_400_000;
  const byId = new Map(clicks.map((click) => [click.id, click]));
  const inWindow = (order: OrderForAttribution, click: ClickForAttribution) =>
    click.brandId === order.brandId && click.at.getTime() <= order.orderedAt.getTime() && order.orderedAt.getTime() - click.at.getTime() <= window;
  const out: Attribution[] = [];
  for (const order of orders) {
    const given = order.clickId ? byId.get(order.clickId) : undefined;
    if (given && inWindow(order, given)) {
      out.push({ orderId: order.id, sendId: given.sendId, clickId: given.id, rule: 'click_id' });
      continue;
    }
    const email = order.email?.toLowerCase() ?? null;
    let last: ClickForAttribution | null = null;
    for (const click of clicks) {
      const samePerson = (order.contactId !== null && click.contactId === order.contactId) || (email !== null && click.email === email);
      if (!samePerson || !inWindow(order, click)) continue;
      if (!last || click.at.getTime() > last.at.getTime() || (click.at.getTime() === last.at.getTime() && click.id > last.id)) last = click;
    }
    if (last) out.push({ orderId: order.id, sendId: last.sendId, clickId: last.id, rule: 'last_click' });
  }
  return out;
}

export type CurrencyTotal = { currency: string; orders: number; revenue: string; perRecipient: string | null };

/**
 * Revenue per currency (never mixed, never converted), summed in ten-thousandths (BigInt) and shown
 * with 2 decimals; per recipient = revenue / recipients (rounded half up to 2 decimals).
 */
export function revenueByCurrency(orders: { currency: string; amount: string }[], recipients: number): CurrencyTotal[] {
  const totals = new Map<string, { units: bigint; orders: number }>();
  for (const order of orders) {
    const current = totals.get(order.currency) ?? { units: 0n, orders: 0 };
    current.units += toUnits(normaliseAmount(order.amount));
    current.orders += 1;
    totals.set(order.currency, current);
  }
  return [...totals.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, total]) => ({
      currency,
      orders: total.orders,
      revenue: twoDecimals(total.units),
      perRecipient: recipients > 0 ? twoDecimals(divideRounded(total.units, BigInt(recipients))) : null,
    }));
}

function divideRounded(units: bigint, by: bigint): bigint {
  return (units * 2n + by) / (2n * by);
}

/** Ten-thousandths → "1234.50" (rounded half up to cents). */
export function twoDecimals(units: bigint): string {
  const cents = (units + 50n) / 100n;
  return `${cents / 100n}.${(cents % 100n).toString().padStart(2, '0')}`;
}
