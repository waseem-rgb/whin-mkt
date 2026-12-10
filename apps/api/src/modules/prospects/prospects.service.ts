// M18-01 (WD-230): the Google Maps business finder and the prospects it saves.
//  - search: official Google Places API (or the local practice finder), counted per company with a
//    daily cap (a rolling 24 hours); results say which are already saved.
//  - save: keeps the place ID and our own work only (brand, campaign, owner, status, notes, the
//    search words). Names, phones, addresses and websites are read from Google when shown.
//  - Prospects are not contacts: nothing here creates a contact, consent or lead (M18-02 converts).
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { mocksAllowed } from '../../mocks.js';
import { AuditService } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import { finderConfigFromEnv, type FinderConfig, GooglePlacesClient, MockPlacesClient, type PhoneType, type Place, type PlacesClient } from './places-provider.js';

export const PLACES_CLIENT = Symbol('PLACES_CLIENT');
export const FINDER_CONFIG = Symbol('FINDER_CONFIG');

export function placesClientFor(config: FinderConfig): PlacesClient | null {
  if (config.mode === 'google' && config.key) return new GooglePlacesClient(config.key);
  if (config.mode === 'mock') return new MockPlacesClient();
  return null;
}
export function finderConfigFor(app: AppConfig, env: NodeJS.ProcessEnv = process.env): FinderConfig {
  return finderConfigFromEnv(env, mocksAllowed(app));
}

export const PROSPECT_STATUSES = ['new', 'contacted', 'interested', 'not_interested', 'do_not_contact', 'converted'] as const;
export type ProspectStatus = (typeof PROSPECT_STATUSES)[number];

type Row = {
  id: string;
  brand_id: string | null;
  brand_name: string | null;
  place_id: string;
  provider: 'google' | 'mock';
  campaign_id: string | null;
  campaign_name: string | null;
  owner_id: string | null;
  owner_name: string | null;
  status: ProspectStatus;
  lead_id: string | null;
  notes: string | null;
  search_text: string | null;
  created_at: Date;
  last_call?: string | null;
  reached?: boolean;
};

/** Call outcomes that mean someone answered on this number. */
const REACHED = ['call_back', 'interested', 'not_interested', 'do_not_contact'];
/** Is the number right? A call says for sure; until then, what the number looks like. */
export type PhoneCheck = 'confirmed' | 'wrong_number' | PhoneType | 'unknown';
export function phoneCheckOf(place: Place | null, outcomes: readonly string[]): PhoneCheck {
  // Newest first: the latest wrong-number call wins over an older answered one.
  const latest = outcomes[0];
  if (latest === 'wrong_number') return 'wrong_number';
  if (outcomes.some((outcome) => REACHED.includes(outcome))) return 'confirmed';
  return place ? place.phoneType : 'unknown';
}

export type FinderStatus = { mode: 'google' | 'mock' | 'off'; dailyCap: number | null; usedToday: number; canSearch: boolean };
export type SearchResult = Place & { savedId: string | null };
export type Prospect = {
  id: string;
  placeId: string;
  provider: 'google' | 'mock';
  brand: { id: string; name: string } | null;
  campaign: { id: string; name: string } | null;
  owner: { id: string; name: string } | null;
  status: ProspectStatus;
  leadId: string | null;
  notes: string | null;
  searchText: string | null;
  createdAt: string;
  /** Read from Google now; null when Google no longer has it (or the read failed). */
  place: Place | null;
  phoneCheck: PhoneCheck;
};

const SEARCH_MAX = 200;
const PAGE = 25;

@Injectable()
export class ProspectsService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(FINDER_CONFIG) private readonly config: FinderConfig,
    @Inject(PLACES_CLIENT) private readonly places: PlacesClient | null,
  ) {}

  private async usedToday(client: pg.PoolClient): Promise<number> {
    return (await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM prospects.searches WHERE created_at > now() - interval '24 hours'`)).rows[0]!.n;
  }

  /** GET /v1/prospects/finder: whether the finder is on, and today's searches against the cap. */
  async status(company: CompanyContext): Promise<FinderStatus> {
    const usedToday = await this.database.inTenant(company.tenantId, (client) => this.usedToday(client));
    return { mode: this.places ? this.config.mode : 'off', dailyCap: this.config.dailyCap, usedToday, canSearch: !!this.places && can(company, 'campaigns:edit') && (this.config.dailyCap === null || usedToday < this.config.dailyCap) };
  }

  /** POST /v1/prospects/search { what, where, pageToken? } → businesses from Google Maps. */
  async search(company: CompanyContext, language: string, body: unknown): Promise<{ provider: 'google' | 'mock'; results: SearchResult[]; nextPageToken: string | null; usedToday: number; dailyCap: number | null }> {
    if (!can(company, 'campaigns:edit')) throw ApiError.forbidden();
    if (!this.places) throw new ApiError(409, 'business_finder_off');
    const input = objectWithOnly(body ?? {}, ['what', 'where', 'pageToken']);
    const what = typeof input.what === 'string' ? input.what.replace(/\s+/g, ' ').trim() : '';
    const where = typeof input.where === 'string' ? input.where.replace(/\s+/g, ' ').trim() : '';
    const problems: FieldProblem[] = [];
    if (what.length < 2) problems.push({ field: 'what', code: 'field_required' });
    else if (what.length > 100) problems.push({ field: 'what', code: 'field_too_long' });
    if (where.length < 2) problems.push({ field: 'where', code: 'field_required' });
    else if (where.length > 100) problems.push({ field: 'where', code: 'field_too_long' });
    const pageToken = typeof input.pageToken === 'string' && input.pageToken.length <= 1000 ? input.pageToken : null;
    if (problems.length) throw ApiError.invalidFields(problems);
    const text = `${what} in ${where}`.slice(0, SEARCH_MAX);

    const { country, used, searchId } = await this.database.inTenant(company.tenantId, async (client) => {
      // One search at a time per company, so the cap cannot be passed by searching in parallel.
      await client.query(`SELECT pg_advisory_xact_lock(hashtext('prospects.search:' || $1))`, [company.tenantId]);
      const used = await this.usedToday(client);
      if (this.config.dailyCap !== null && used >= this.config.dailyCap) throw new ApiError(429, 'business_finder_cap_reached', [], {}, { dailyCap: this.config.dailyCap });
      const searchId = (await client.query<{ id: string }>('INSERT INTO prospects.searches (user_id, search_text, provider, results) VALUES ($1, $2, $3, 0) RETURNING id', [company.userId, text, this.places!.provider])).rows[0]!.id;
      const country = (await client.query<{ country: string }>('SELECT country FROM tenant.companies')).rows[0]?.country ?? 'IN';
      return { country, used: used + 1, searchId };
    });

    let answer;
    try {
      answer = await this.places.search({ text, regionCode: country, language, pageToken });
    } catch {
      throw new ApiError(502, 'business_finder_failed');
    }
    const saved = await this.database.inTenant(company.tenantId, async (client) => {
      await client.query('UPDATE prospects.searches SET results = $2 WHERE id = $1', [searchId, answer.places.length]);
      const ids = answer.places.map((place) => place.placeId);
      return new Map((await client.query<{ id: string; place_id: string }>('SELECT id, place_id FROM prospects.places WHERE place_id = ANY($1::text[])', [ids])).rows.map((row) => [row.place_id, row.id]));
    });
    return {
      provider: this.places.provider,
      results: answer.places.map((place) => ({ ...place, savedId: saved.get(place.placeId) ?? null })),
      nextPageToken: answer.nextPageToken,
      usedToday: used,
      dailyCap: this.config.dailyCap,
    };
  }

  /** POST /v1/prospects { placeIds, brandId?, campaignId?, ownerId?, searchText? } → saves the chosen businesses. */
  async save(company: CompanyContext, body: unknown): Promise<{ saved: number; already: number }> {
    if (!can(company, 'campaigns:edit')) throw ApiError.forbidden();
    if (!this.places) throw new ApiError(409, 'business_finder_off');
    const input = objectWithOnly(body ?? {}, ['placeIds', 'brandId', 'campaignId', 'ownerId', 'searchText']);
    const problems: FieldProblem[] = [];
    const placeIds = Array.isArray(input.placeIds) ? [...new Set(input.placeIds.filter((id): id is string => typeof id === 'string' && /^[A-Za-z0-9_-]{1,300}$/.test(id)))] : [];
    if (!placeIds.length || placeIds.length > 50 || (Array.isArray(input.placeIds) && placeIds.length !== new Set(input.placeIds).size)) problems.push({ field: 'placeIds', code: 'field_invalid' });
    const provider = this.places.provider;
    // A practice ID is never saved as a Google one (and the reverse).
    if (placeIds.some((id) => id.startsWith('mock_') !== (provider === 'mock'))) problems.push({ field: 'placeIds', code: 'field_invalid' });
    const brandId = input.brandId === undefined || input.brandId === null || input.brandId === '' ? null : input.brandId;
    const campaignId = input.campaignId === undefined || input.campaignId === null || input.campaignId === '' ? null : input.campaignId;
    const ownerId = input.ownerId === undefined || input.ownerId === null || input.ownerId === '' ? company.userId : input.ownerId;
    for (const [field, value] of [['brandId', brandId], ['campaignId', campaignId], ['ownerId', ownerId]] as const) if (value !== null && !isUuid(value)) problems.push({ field, code: 'field_invalid' });
    // An Agency member saves for one of their own brands.
    if (company.brandIds !== null && (brandId === null || !company.brandIds.includes(brandId as string))) problems.push({ field: 'brandId', code: brandId === null ? 'field_required' : 'field_invalid' });
    const searchText = typeof input.searchText === 'string' ? input.searchText.trim().slice(0, SEARCH_MAX) || null : null;
    if (problems.length) throw ApiError.invalidFields(problems);

    return this.database.inTenant(company.tenantId, async (client) => {
      if (brandId && !(await client.query(`SELECT 1 FROM tenant.brands WHERE id = $1 AND status = 'active'`, [brandId])).rowCount) problems.push({ field: 'brandId', code: 'field_invalid' });
      if (campaignId && !(await client.query(`SELECT 1 FROM campaigns.campaigns WHERE id = $1 AND status <> 'archived' AND ($2::uuid IS NULL OR brand_id IS NULL OR brand_id = $2)`, [campaignId, brandId])).rowCount) problems.push({ field: 'campaignId', code: 'field_invalid' });
      if (!(await client.query(`SELECT 1 FROM identity.memberships WHERE user_id = $1 AND role <> 'viewer'`, [ownerId])).rowCount) problems.push({ field: 'ownerId', code: 'field_invalid' });
      if (problems.length) throw ApiError.invalidFields(problems);
      const inserted = await client.query<{ id: string; place_id: string }>(
        `INSERT INTO prospects.places (brand_id, place_id, provider, campaign_id, owner_id, search_text, created_by)
         SELECT $1::uuid, id, $2, $3::uuid, $4::uuid, $5, $6::uuid FROM unnest($7::text[]) AS id
         ON CONFLICT (tenant_id, place_id) DO NOTHING RETURNING id, place_id`,
        [brandId, provider, campaignId, ownerId, searchText, company.userId, placeIds],
      );
      if (inserted.rowCount) {
        await this.audit.record(client, {
          action: 'create',
          record: { type: 'prospect', id: inserted.rows[0]!.id, label: searchText ?? 'Business finder' },
          after: { saved: inserted.rowCount, placeIds: inserted.rows.map((row) => row.place_id).join(', ').slice(0, 1000), provider, brandId, campaignId, ownerId },
        });
      }
      return { saved: inserted.rowCount ?? 0, already: placeIds.length - (inserted.rowCount ?? 0) };
    });
  }

  /** GET /v1/prospects?status=&q=&page= → saved prospects with their details read from Google now. */
  async list(company: CompanyContext, language: string, query: Record<string, unknown>): Promise<{ items: Prospect[]; total: number; page: number; pageSize: number; mode: FinderStatus['mode'] }> {
    const status = typeof query.status === 'string' && (PROSPECT_STATUSES as readonly string[]).includes(query.status) ? query.status : null;
    const page = Math.max(1, Math.min(1000, Number.parseInt(String(query.page ?? '1'), 10) || 1));
    const params: unknown[] = [];
    const where: string[] = [];
    if (company.brandIds !== null) {
      params.push(company.brandIds);
      where.push(`p.brand_id = ANY($${params.length}::uuid[])`);
    }
    if (status) {
      params.push(status);
      where.push(`p.status = $${params.length}`);
    }
    const { rows, total } = await this.database.inTenant(company.tenantId, async (client) => {
      const sql = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const total = (await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM prospects.places p ${sql}`, params)).rows[0]!.n;
      const rows = (
        await client.query<Row>(
          `SELECT p.id, p.brand_id, b.name AS brand_name, p.place_id, p.provider, p.campaign_id, c.name AS campaign_name, p.owner_id, u.name AS owner_name,
                  p.status, p.lead_id, p.notes, p.search_text, p.created_at,
                  (SELECT k.outcome FROM prospects.calls k WHERE k.prospect_id = p.id ORDER BY k.created_at DESC LIMIT 1) AS last_call,
                  EXISTS (SELECT 1 FROM prospects.calls k WHERE k.prospect_id = p.id AND k.outcome = ANY($${params.length + 1}::text[])) AS reached
             FROM prospects.places p
             LEFT JOIN tenant.brands b ON b.id = p.brand_id
             LEFT JOIN campaigns.campaigns c ON c.id = p.campaign_id
             LEFT JOIN identity.users u ON u.id = p.owner_id
             ${sql} ORDER BY p.created_at DESC, p.id LIMIT ${PAGE} OFFSET ${(page - 1) * PAGE}`,
          [...params, REACHED],
        )
      ).rows;
      return { rows, total };
    });
    // Details from Google now (WD-230: nothing but the place ID is kept). A finder that is off shows none.
    const clientFor = (provider: 'google' | 'mock') => (this.places?.provider === provider ? this.places : provider === 'mock' && this.config.mode !== 'off' ? new MockPlacesClient() : null);
    const details = new Map<string, Place>();
    for (const provider of ['google', 'mock'] as const) {
      const ids = rows.filter((row) => row.provider === provider).map((row) => row.place_id);
      const reader = clientFor(provider);
      if (ids.length && reader) for (const [id, place] of await reader.details(ids, language).catch(() => new Map<string, Place>())) details.set(id, place);
    }
    return {
      items: rows.map((row) => ({
        id: row.id,
        placeId: row.place_id,
        provider: row.provider,
        brand: row.brand_id ? { id: row.brand_id, name: row.brand_name ?? '' } : null,
        campaign: row.campaign_id ? { id: row.campaign_id, name: row.campaign_name ?? '' } : null,
        owner: row.owner_id ? { id: row.owner_id, name: row.owner_name ?? '' } : null,
        status: row.status,
        leadId: row.lead_id,
        notes: row.notes,
        searchText: row.search_text,
        createdAt: row.created_at.toISOString(),
        place: details.get(row.place_id) ?? null,
        phoneCheck: phoneCheckOf(details.get(row.place_id) ?? null, [...(row.last_call ? [row.last_call] : []), ...(row.reached ? ['interested'] : [])]),
      })),
      total,
      page,
      pageSize: PAGE,
      mode: this.places ? this.config.mode : 'off',
    };
  }

  /** DELETE /v1/prospects/:id: forget a saved business (not one that became a lead). */
  async remove(company: CompanyContext, id: string): Promise<void> {
    if (!can(company, 'campaigns:edit')) throw ApiError.forbidden();
    if (!isUuid(id)) throw ApiError.notFound();
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = (await client.query<{ id: string; brand_id: string | null; place_id: string; status: string; search_text: string | null }>('SELECT id, brand_id, place_id, status, search_text FROM prospects.places WHERE id = $1 FOR UPDATE', [id])).rows[0];
      if (!row || (company.brandIds !== null && (!row.brand_id || !company.brandIds.includes(row.brand_id)))) throw ApiError.notFound();
      if (row.status === 'converted') throw new ApiError(409, 'prospect_converted');
      // M18 review R2: "Do not contact" is kept: removing would let the business be saved again as New.
      if (row.status === 'do_not_contact') throw new ApiError(409, 'prospect_do_not_contact');
      await client.query('DELETE FROM prospects.places WHERE id = $1', [id]);
      await this.audit.record(client, { action: 'delete', record: { type: 'prospect', id, label: row.search_text ?? row.place_id }, before: { placeId: row.place_id, status: row.status } });
    });
  }
}
