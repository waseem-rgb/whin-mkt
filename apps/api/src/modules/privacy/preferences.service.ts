import { createHmac, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { maskEmail } from '../audit/audit-values.js';
import { AuditService } from '../audit/audit.service.js';
import { currentRequestContext } from '../audit/request-context.js';
import { ConsentService } from '../contacts/consent.service.js';
import { CONTACT_LANGUAGES, type ContactLanguage, isUuid, objectWithOnly, PURPOSES, type Purpose } from '../contacts/contact-input.js';
import { NoticesService } from '../contacts/notices.service.js';
import type { CompanyContext } from '../identity/session-context.js';

/** A preference link's parts: the company and the token row, plus an HMAC so ids cannot be guessed or swapped. */
type TokenParts = { tenantId: string; tokenId: string };

export const uuidToB64 = (id: string) => Buffer.from(id.replaceAll('-', ''), 'hex').toString('base64url');
export const b64ToUuid = (text: string): string | null => {
  if (!/^[A-Za-z0-9_-]{22}$/.test(text)) return null;
  const hex = Buffer.from(text, 'base64url').toString('hex');
  if (hex.length !== 32) return null;
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

export type PreferencePage = {
  companyId: string;
  companyName: string;
  brand: { id: string; name: string };
  language: ContactLanguage;
  greetingName: string | null;
  maskedEmail: string | null;
  purposes: { purpose: Purpose; status: 'given' | 'withdrawn' | 'objected' | null }[];
  noticeUrl: string | null;
};

/**
 * M01-08: the hosted preference centre and one-click unsubscribe. Each contact gets one link per
 * brand: /preferences/<token> (and /u/<token> for List-Unsubscribe). The token names the company
 * and a token row and carries an HMAC of both; the database never stores the link. Revoking marks
 * the row; the next link made for that contact and brand is a new row.
 */
@Injectable()
export class PreferencesService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(ConsentService) private readonly consent: ConsentService,
    @Inject(NoticesService) private readonly notices: NoticesService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  private mac(parts: TokenParts): string {
    return createHmac('sha256', this.config.authSecret).update(`preference-link:${parts.tenantId}:${parts.tokenId}`).digest('base64url').slice(0, 32);
  }

  tokenOf(parts: TokenParts): string {
    return `${uuidToB64(parts.tenantId)}.${uuidToB64(parts.tokenId)}.${this.mac(parts)}`;
  }

  /** The parts of a well-formed, correctly signed token (else null). */
  parse(token: string): TokenParts | null {
    if (typeof token !== 'string' || token.length > 100) return null;
    const [tenant, id, mac, extra] = token.split('.');
    if (extra !== undefined || !tenant || !id || !mac) return null;
    const tenantId = b64ToUuid(tenant);
    const tokenId = b64ToUuid(id);
    if (!tenantId || !tokenId) return null;
    const expected = Buffer.from(this.mac({ tenantId, tokenId }));
    const given = Buffer.from(mac);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
    return { tenantId, tokenId };
  }

  /** The active token for a contact and brand, made when there is none (inside a company transaction). */
  async linkToken(client: pg.PoolClient, tenantId: string, contactId: string, brandId: string): Promise<string> {
    const found = await client.query<{ id: string }>(
      'SELECT id FROM contacts.preference_tokens WHERE contact_id = $1 AND brand_id = $2 AND revoked_at IS NULL',
      [contactId, brandId],
    );
    let tokenId = found.rows[0]?.id;
    if (!tokenId) {
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO contacts.preference_tokens (contact_id, brand_id) VALUES ($1, $2)
         ON CONFLICT (tenant_id, contact_id, brand_id) WHERE revoked_at IS NULL DO UPDATE SET contact_id = EXCLUDED.contact_id RETURNING id`,
        [contactId, brandId],
      );
      tokenId = rows[0]!.id;
    }
    return this.tokenOf({ tenantId, tokenId });
  }

  private urls(token: string) {
    const origin = this.config.webOrigin.replace(/\/+$/, '');
    return { preferences: `${origin}/preferences/${token}`, unsubscribe: `${origin}/u/${token}` };
  }

  /**
   * For M06 (email sends): the List-Unsubscribe headers of one contact and brand (RFC 2369 and
   * RFC 8058 one-click). The URL answers POST "List-Unsubscribe=One-Click" by withdrawing email consent.
   */
  async headersFor(tenantId: string, contactId: string, brandId: string): Promise<{ 'List-Unsubscribe': string; 'List-Unsubscribe-Post': string; preferencesUrl: string }> {
    return this.database.inTenant(tenantId, async (client) => {
      const contact = await client.query(`SELECT 1 FROM contacts.contacts WHERE id = $1 AND erased_at IS NULL AND $2::uuid = ANY(brand_ids)`, [contactId, brandId]);
      if (!contact.rowCount) throw ApiError.notFound();
      const urls = this.urls(await this.linkToken(client, tenantId, contactId, brandId));
      return { 'List-Unsubscribe': `<${urls.unsubscribe}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click', preferencesUrl: urls.preferences };
    });
  }

  /**
   * Staff: the contact's preference link for a brand (contacts:edit), to send or test by hand.
   * "Copy preference link" on the contact page: the link is a key to the person's choices, so every
   * copy is written to the audit log (never the link itself).
   */
  async linkFor(company: CompanyContext, contactId: string, brandId: string | undefined): Promise<{ preferencesUrl: string; unsubscribeUrl: string; brandId: string }> {
    if (!isUuid(contactId)) throw ApiError.notFound();
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<{ brand_ids: string[]; erased_at: Date | null }>('SELECT brand_ids, erased_at FROM contacts.contacts WHERE id = $1', [contactId]);
      const contact = rows[0];
      const visible = contact && (company.brandIds === null || contact.brand_ids.some((id) => company.brandIds!.includes(id)));
      if (!contact || !visible) throw ApiError.notFound();
      if (contact.erased_at) throw new ApiError(409, 'contact_erased');
      const brand = brandId ?? contact.brand_ids.find((id) => company.brandIds === null || company.brandIds.includes(id))!;
      if (!isUuid(brand) || !contact.brand_ids.includes(brand) || (company.brandIds !== null && !company.brandIds.includes(brand))) {
        throw ApiError.invalidFields([{ field: 'brandId', code: 'invalid_choice' }]);
      }
      const urls = this.urls(await this.linkToken(client, company.tenantId, contactId, brand));
      const { rows: named } = await client.query<{ display_name: string }>('SELECT display_name FROM contacts.contacts WHERE id = $1', [contactId]);
      await this.audit.record(client, { action: 'export', record: { type: 'contact', id: contactId, label: named[0]?.display_name ?? null }, after: { preferenceLink: 'copied', brandId: brand } });
      return { preferencesUrl: urls.preferences, unsubscribeUrl: urls.unsubscribe, brandId: brand };
    });
  }

  /** Revokes every link of a contact (e.g. a forwarded email); new links are made on the next send. */
  async revoke(company: CompanyContext, contactId: string): Promise<{ revoked: number }> {
    if (!isUuid(contactId)) throw ApiError.notFound();
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<{ brand_ids: string[] }>('SELECT brand_ids FROM contacts.contacts WHERE id = $1', [contactId]);
      if (!rows[0] || (company.brandIds !== null && !rows[0].brand_ids.some((id) => company.brandIds!.includes(id)))) throw ApiError.notFound();
      const { rowCount } = await client.query('UPDATE contacts.preference_tokens SET revoked_at = now() WHERE contact_id = $1 AND revoked_at IS NULL', [contactId]);
      return { revoked: rowCount ?? 0 };
    });
  }

  /** Runs `work` for the contact a valid, unrevoked token belongs to (else 404 preference_link_invalid). */
  async withToken<T>(token: string, work: (client: pg.PoolClient, found: { tenantId: string; contactId: string; brandId: string; tokenId: string }) => Promise<T>): Promise<T> {
    const parts = this.parse(token);
    if (!parts) throw new ApiError(404, 'preference_link_invalid');
    return this.database.inTenant(parts.tenantId, async (client) => {
      const { rows } = await client.query<{ contact_id: string; brand_id: string }>(
        `SELECT t.contact_id, t.brand_id FROM contacts.preference_tokens t JOIN contacts.contacts c ON c.id = t.contact_id
          WHERE t.id = $1 AND t.revoked_at IS NULL AND c.erased_at IS NULL AND c.merged_into IS NULL`,
        [parts.tokenId],
      );
      if (!rows[0]) throw new ApiError(404, 'preference_link_invalid');
      await client.query('UPDATE contacts.preference_tokens SET last_used_at = now() WHERE id = $1', [parts.tokenId]);
      return work(client, { tenantId: parts.tenantId, contactId: rows[0].contact_id, brandId: rows[0].brand_id, tokenId: parts.tokenId });
    });
  }

  private async page(client: pg.PoolClient, found: { tenantId: string; contactId: string; brandId: string }, language?: string): Promise<PreferencePage> {
    const { rows } = await client.query<{ first_name: string | null; email: string | null; language: ContactLanguage; company: string; brand: string | null }>(
      `SELECT c.first_name, c.email, c.language, (SELECT display_name FROM tenant.companies WHERE id = c.tenant_id) AS company,
              (SELECT name FROM tenant.brands WHERE id = $2) AS brand
         FROM contacts.contacts c WHERE c.id = $1`,
      [found.contactId, found.brandId],
    );
    const contact = rows[0]!;
    const shown = (CONTACT_LANGUAGES as readonly string[]).includes(language ?? '') ? (language as ContactLanguage) : contact.language;
    const summary = (await this.consent.summaries(client, [found.contactId])).get(found.contactId)!;
    const notice = (await this.notices.currentNotice(found.tenantId, shown, client)) ?? (await this.notices.currentNotice(found.tenantId, 'en', client));
    return {
      companyId: found.tenantId,
      companyName: contact.company,
      // A brand without a name (or a missing one) shows the company's name, never an empty or "null" sender.
      brand: { id: found.brandId, name: contact.brand?.trim() || contact.company },
      language: shown,
      greetingName: contact.first_name,
      maskedEmail: contact.email ? maskEmail(contact.email) : null,
      purposes: PURPOSES.map((purpose) => ({ purpose, status: summary[purpose] })),
      noticeUrl: notice ? `/privacy/${found.tenantId}/${notice.language}` : null,
    };
  }

  /** The public page's data (no sign-in). */
  publicPage(token: string, language?: string): Promise<PreferencePage> {
    return this.withToken(token, (client, found) => this.page(client, found, language));
  }

  /**
   * The person's changes: { purposes: { email: true|false, … }, unsubscribeAll?, language? }. Each
   * change is a consent record (source preference_centre, with the address and device as proof).
   */
  async save(token: string, body: unknown, userAgent: string | undefined): Promise<PreferencePage> {
    const input = objectWithOnly(body, ['purposes', 'unsubscribeAll', 'language']);
    const wanted: Partial<Record<Purpose, boolean>> = {};
    if (input.unsubscribeAll === true) for (const purpose of PURPOSES) wanted[purpose] = false;
    else {
      const purposes = input.purposes;
      if (typeof purposes !== 'object' || purposes === null) throw ApiError.invalidFields([{ field: 'purposes', code: 'field_required' }]);
      for (const [purpose, value] of Object.entries(purposes)) {
        if (!(PURPOSES as readonly string[]).includes(purpose) || typeof value !== 'boolean') throw ApiError.invalidFields([{ field: `purposes.${purpose}`, code: 'invalid_choice' }]);
        wanted[purpose as Purpose] = value;
      }
    }
    const language = (CONTACT_LANGUAGES as readonly unknown[]).includes(input.language) ? (input.language as ContactLanguage) : undefined;
    return this.withToken(token, async (client, found) => {
      await this.apply(client, found, wanted, language, userAgent);
      return this.page(client, found, language);
    });
  }

  /** RFC 8058 one-click: withdraws email consent. Answers the same whether or not it was given. */
  async oneClick(token: string, userAgent: string | undefined): Promise<{ unsubscribed: true }> {
    await this.withToken(token, (client, found) => this.apply(client, found, { email: false }, undefined, userAgent ?? 'one-click'));
    return { unsubscribed: true };
  }

  private async apply(
    client: pg.PoolClient,
    found: { tenantId: string; contactId: string; brandId: string },
    wanted: Partial<Record<Purpose, boolean>>,
    language: ContactLanguage | undefined,
    userAgent: string | undefined,
  ): Promise<void> {
    const summary = (await this.consent.summaries(client, [found.contactId])).get(found.contactId)!;
    const { rows } = await client.query<{ language: ContactLanguage }>('SELECT language FROM contacts.contacts WHERE id = $1', [found.contactId]);
    const shown = language ?? rows[0]!.language;
    const ip = currentRequestContext().clientAddress;
    for (const purpose of PURPOSES) {
      const want = wanted[purpose];
      if (want === undefined) continue;
      const now = summary[purpose];
      if (want && now === 'given') continue;
      // A withdrawal is recorded even when nothing was given yet: it is the person's stated wish.
      if (!want && (now === 'withdrawn' || now === 'objected')) continue;
      const notice = want ? ((await this.notices.currentNotice(found.tenantId, shown, client)) ?? null) : null;
      await this.consent.record(client, {
        contactId: found.contactId,
        purpose,
        status: want ? 'given' : 'withdrawn',
        source: 'preference_centre',
        language: shown,
        noticeVersionId: notice?.id ?? null,
        ip: ip?.slice(0, 100) ?? null,
        userAgent: userAgent?.slice(0, 500) ?? null,
        proof: 'Preference centre link',
      });
    }
  }
}
