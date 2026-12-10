// M19-04: a person's profile summary, the hot read for decisions (who they are, where, which
// brands, their consent, lead score and last activity), through the cache. Any change to the
// contact or its consent clears it (CacheService, NOTIFY mkt_cache).
import { Inject, Injectable } from '@nestjs/common';
import { CacheService } from '../../cache/cache.service.js';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import type { CompanyContext } from '../identity/session-context.js';
import { ConsentService, type ConsentSummary } from './consent.service.js';

export type ContactProfile = {
  id: string;
  displayName: string;
  country: string | null;
  language: string;
  status: string;
  erased: boolean;
  brandIds: string[];
  tags: string[];
  consent: ConsentSummary;
  leadScore: number | null;
  lastActivityAt: string | null;
};

const PROFILE_TTL_MS = 60_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class ContactProfileService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(CacheService) private readonly cache: CacheService,
    @Inject(ConsentService) private readonly consent: ConsentService,
  ) {}

  /** The profile summary (null: no such contact in this company). */
  async summary(tenantId: string, contactId: string): Promise<ContactProfile | null> {
    if (!UUID.test(contactId)) return null;
    return this.cache.wrap(tenantId, `contact:${contactId}:profile`, PROFILE_TTL_MS, () => this.load(tenantId, contactId));
  }

  /** GET /v1/contacts/:id/profile: the summary, for people who may see this contact's brands. */
  async forCompany(company: CompanyContext, contactId: string): Promise<ContactProfile> {
    const profile = await this.summary(company.tenantId, contactId);
    if (!profile) throw ApiError.notFound();
    if (company.brandIds !== null && !profile.brandIds.some((brand) => company.brandIds!.includes(brand))) throw ApiError.notFound();
    return profile;
  }

  private load(tenantId: string, contactId: string): Promise<ContactProfile | null> {
    return this.database.inTenant(tenantId, async (client) => {
      const { rows } = await client.query<{
        id: string; display_name: string; country: string | null; language: string; status: string; erased_at: Date | null; brand_ids: string[]; tags: string[];
        lead_score: number | null; last_activity: Date | null;
      }>(
        `SELECT c.id, c.display_name, c.country, c.language, c.status, c.erased_at, c.brand_ids, c.tags,
                (SELECT max(s.score) FROM scoring.scores s WHERE s.contact_id = c.id) AS lead_score,
                (SELECT max(e.occurred_at) FROM contacts.events e WHERE e.contact_id = c.id) AS last_activity
           FROM contacts.contacts c WHERE c.id = $1`,
        [contactId],
      );
      const row = rows[0];
      if (!row) return null;
      const consent = (await this.consent.summaries(client, [row.id])).get(row.id)!;
      return {
        id: row.id,
        displayName: row.display_name,
        country: row.country,
        language: row.language,
        status: row.status,
        erased: row.erased_at !== null,
        brandIds: row.brand_ids,
        tags: row.tags,
        consent,
        leadScore: row.lead_score,
        lastActivityAt: row.last_activity?.toISOString() ?? null,
      };
    });
  }
}
