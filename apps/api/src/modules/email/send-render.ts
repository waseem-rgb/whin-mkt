// M06-03: turns an approved email template version into the email one recipient gets. Block emails
// are drawn again with the recipient's values (renderDocument escapes every value); plain-text
// emails use renderEmailHtml with the brand kit's footer. The unsubscribe and preference links are
// the ones WHIN-MKT made for this recipient (never typed by people).
import { createHmac, timingSafeEqual } from 'node:crypto';
import type pg from 'pg';
import type { BrandKitRendering } from '../content/brand-kits.service.js';
import { type EmailDocument, EMAIL_WORDS, type RenderContext, type RenderImage, renderDocument } from '../content/email-blocks.js';
import { renderEmailHtml, renderText, sampleValues, type TemplateBody, type VariableName } from '../content/template-rules.js';
import type { Language } from '../../errors/messages.js';
import { b64ToUuid, uuidToB64 } from '../privacy/preferences.service.js';

/** What a send renders from: the version's body, the brand kit and the library pictures. */
export type RenderKit = {
  language: Language;
  body: TemplateBody;
  document: EmailDocument | null;
  brand: BrandKitRendering;
  images: Record<string, RenderImage>;
  /** Where this app's own picture addresses are served from (absolute). */
  apiPublicUrl: string;
};

export type Recipient = { first_name?: string | null; last_name?: string | null; display_name?: string | null; company_name?: string | null; city?: string | null };

/** The person's values; offer values come from the send; links from WHIN-MKT. */
export function valuesFor(kit: RenderKit, recipient: Recipient | null, offer: Record<string, string>, links: { unsubscribe: string; preferences: string }): Partial<Record<VariableName, string>> {
  const base: Partial<Record<VariableName, string>> = recipient
    ? {
        first_name: recipient.first_name ?? '',
        last_name: recipient.last_name ?? '',
        name: recipient.display_name ?? '',
        company: recipient.company_name ?? '',
        city: recipient.city ?? '',
      }
    : sampleValues(kit.language, kit.brand.brandName);
  return {
    ...base,
    brand_name: kit.brand.brandName,
    offer_code: offer.offer_code ?? '',
    offer_end_date: offer.offer_end_date ?? '',
    store_link: offer.store_link ?? '',
    unsubscribe_link: links.unsubscribe,
    preferences_link: links.preferences,
  };
}

const absolute = (kit: RenderKit, url: string) => (url.startsWith('/') ? `${kit.apiPublicUrl}${url}` : url);

/** The email for one recipient: subject, html, text. */
export function renderFor(kit: RenderKit, values: Partial<Record<VariableName, string>>, links: { unsubscribe: string; preferences: string }): { subject: string; html: string; text: string } {
  const subject = renderText(kit.body.subject ?? '', values).replace(/[\r\n]+/g, ' ').trim();
  const footer = kit.brand.footer;
  if (kit.document) {
    const logo = (which: 'light' | 'dark') => {
      const found = kit.brand.logos[which];
      return found ? { url: absolute(kit, found.url), width: found.width, height: found.height, alt: found.alt } : null;
    };
    const images = Object.fromEntries(Object.entries(kit.images).map(([id, image]) => [id, { ...image, url: absolute(kit, image.url) }]));
    const ctx: RenderContext = {
      language: kit.language,
      direction: kit.brand.direction,
      subject: kit.body.subject ?? '',
      preheader: kit.body.preheader ?? '',
      brandName: kit.brand.brandName,
      colours: kit.brand.colours,
      fonts: { heading: kit.brand.fonts.heading.stack, body: kit.brand.fonts.body.stack },
      logo: logo('light'),
      darkLogo: logo('dark'),
      footer,
      values,
      images,
      scheme: 'auto',
      links: { unsubscribe_link: links.unsubscribe, preferences_link: links.preferences },
    };
    const out = renderDocument(kit.document, ctx);
    return { subject, html: out.html, text: out.text };
  }
  // A plain-text email: the brand kit's footer (sender, postal address, unsubscribe line), and the
  // unsubscribe link even when the kit's line lacks it.
  const lines = footer ? [footer.senderName, footer.address, footer.registration, footer.unsubscribeLine, footer.legal].filter(Boolean) : [];
  if (!lines.some((line) => line.includes('{{unsubscribe_link}}'))) lines.push(`${EMAIL_WORDS[kit.language].unsubscribe}: {{unsubscribe_link}}`);
  const footerText = lines.join('\n');
  const html = renderEmailHtml(kit.body, values, { direction: kit.brand.direction, language: kit.language, footer: footerText });
  const text = `${renderText(kit.body.body, values)}\n\n—————\n${renderText(footerText, values)}`;
  return { subject, html, text };
}

// ------------------------------------------------------------ the per-message unsubscribe link

const mac = (secret: string, tenantId: string, messageId: string) => createHmac('sha256', secret).update(`email-unsubscribe:${tenantId}:${messageId}`).digest('base64url').slice(0, 32);

/** A link token naming the company and the message row, signed (it cannot be guessed or swapped). */
export function unsubscribeToken(secret: string, tenantId: string, messageId: string): string {
  return `${uuidToB64(tenantId)}.${uuidToB64(messageId)}.${mac(secret, tenantId, messageId)}`;
}

export function readUnsubscribeToken(secret: string, token: unknown): { tenantId: string; messageId: string } | null {
  if (typeof token !== 'string' || token.length > 100) return null;
  const [tenant, message, given, extra] = token.split('.');
  if (extra !== undefined || !tenant || !message || !given) return null;
  const tenantId = b64ToUuid(tenant);
  const messageId = b64ToUuid(message);
  if (!tenantId || !messageId) return null;
  const expected = Buffer.from(mac(secret, tenantId, messageId));
  const got = Buffer.from(given);
  if (expected.length !== got.length || !timingSafeEqual(expected, got)) return null;
  return { tenantId, messageId };
}

/** The library pictures a block email uses, from the email rendition (inactive ones are left out). */
export async function documentImages(client: pg.PoolClient, brandId: string, assetIds: string[]): Promise<Record<string, RenderImage>> {
  if (!assetIds.length) return {};
  const { rows } = await client.query<{ id: string; brand_id: string | null; variant: string | null; width: number | null; height: number | null }>(
    `SELECT a.id, a.brand_id, f.variant, f.width, f.height FROM content.assets a LEFT JOIN content.asset_files f ON f.asset_id = a.id AND f.variant = 'email'
      WHERE a.id = ANY($1::uuid[]) AND a.status = 'active' AND a.kind = 'image'`,
    [assetIds],
  );
  const out: Record<string, RenderImage> = {};
  for (const row of rows) {
    if (row.brand_id !== null && row.brand_id !== brandId) continue;
    out[row.id] = { url: `/v1/assets/${row.id}/file?variant=${row.variant ? 'email' : 'original'}&inline=1`, width: row.width, height: row.height };
  }
  return out;
}
