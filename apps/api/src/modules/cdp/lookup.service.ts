// M21-08: a profile lookup by any identifier — email, phone (or WhatsApp), the app's user id or a
// browser / device's anonymous id — answered from indexes (contacts' unique email / phone indexes,
// cdp.identifiers' (tenant, kind, value) key) with the cached profile summary in front (M19-04).
// Target: under 50 ms at the 95th percentile on a company with 100,000 profiles (qa/load).
import { Inject, Injectable } from '@nestjs/common';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { normaliseEmail, toE164 } from '../contacts/contact-input.js';
import { type ContactProfile, ContactProfileService } from '../contacts/contact-profile.service.js';
import type { CompanyContext } from '../identity/session-context.js';
import { CdpIngestService } from './ingest.service.js';

export const LOOKUP_KINDS = ['email', 'phone', 'userId', 'anonymousId'] as const;
export type LookupKind = (typeof LOOKUP_KINDS)[number];

@Injectable()
export class CdpLookupService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(ContactProfileService) private readonly profiles: ContactProfileService,
    @Inject(CdpIngestService) private readonly ingest: CdpIngestService,
  ) {}

  /** The contact an identifier names in this company (null: nobody). Merged people lead to the survivor. */
  async contactId(tenantId: string, kind: LookupKind, raw: string, country: string | null = null): Promise<string | null> {
    return this.database.inTenant(tenantId, async (client) => {
      let id: string | null = null;
      if (kind === 'email') {
        const email = normaliseEmail(raw);
        if (!email) return null;
        id = (await client.query<{ id: string }>(`SELECT id FROM contacts.contacts WHERE email = $1 AND status = 'active' LIMIT 1`, [email])).rows[0]?.id ?? null;
      } else if (kind === 'phone') {
        const company = country ?? (await client.query<{ country: string }>(`SELECT country FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`)).rows[0]?.country ?? null;
        const phone = toE164(raw, company);
        if (!phone) return null;
        id =
          (await client.query<{ id: string }>(`SELECT id FROM contacts.contacts WHERE phone = $1 AND status = 'active' LIMIT 1`, [phone])).rows[0]?.id ??
          (await client.query<{ id: string }>(`SELECT id FROM contacts.contacts WHERE whatsapp = $1 AND status = 'active' ORDER BY seq LIMIT 1`, [phone])).rows[0]?.id ??
          null;
      } else {
        const value = kind === 'userId' ? raw.trim() : this.ingest.hashAnonymous(tenantId, raw.trim());
        if (!value || value.length > 500) return null;
        id = (await client.query<{ contact_id: string | null }>(`SELECT contact_id FROM cdp.identifiers WHERE kind = $1 AND value = $2`, [kind === 'userId' ? 'user_id' : 'anonymous_id', value])).rows[0]?.contact_id ?? null;
      }
      if (!id) return null;
      // A merged or archived person leads to the active survivor (at most a few hops).
      for (let hop = 0; hop < 5; hop += 1) {
        const row: { id: string; merged_into: string | null; status: string; erased_at: Date | null } | undefined = (await client.query<{ id: string; merged_into: string | null; status: string; erased_at: Date | null }>('SELECT id, merged_into, status, erased_at FROM contacts.contacts WHERE id = $1', [id])).rows[0];
        if (!row || row.erased_at) return null;
        if (!row.merged_into) return row.status === 'active' ? row.id : null;
        id = row.merged_into;
      }
      return null;
    });
  }

  /** The lookup for code paths (the load test, later modules): the cached profile summary, or null. */
  async lookup(tenantId: string, kind: LookupKind, raw: string, country: string | null = null): Promise<ContactProfile | null> {
    const id = await this.contactId(tenantId, kind, raw, country);
    return id ? this.profiles.summary(tenantId, id) : null;
  }

  /** GET /v1/identity/lookup?email=|phone=|userId=|anonymousId= (exactly one): the person's profile summary. */
  async forCompany(company: CompanyContext, query: Record<string, unknown>): Promise<{ contactId: string; profile: ContactProfile }> {
    const given = LOOKUP_KINDS.filter((kind) => typeof query[kind] === 'string' && (query[kind] as string).trim() !== '');
    if (given.length !== 1) throw ApiError.invalidFields([{ field: 'identifier', code: 'field_invalid' }]);
    const kind = given[0]!;
    const id = await this.contactId(company.tenantId, kind, query[kind] as string);
    if (!id) throw ApiError.notFound();
    const profile = await this.profiles.forCompany(company, id);
    return { contactId: id, profile };
  }
}
