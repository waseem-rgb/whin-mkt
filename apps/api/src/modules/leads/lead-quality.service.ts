// M18-06 (WD-234): the lead quality check, run on every new lead inside the intake's transaction
// (a lead hook) and again on demand ("Check again"). It gathers the facts — the contact's email and
// phone, a DNS lookup for the email domain's mail server (nothing else leaves the system), the
// lead's history and how many leads came from the same address in the last hour (public answers
// only, the address kept as a hash) — and stores the grade, score and checks on the lead.
// M18-07: a grade D lead from an automatic source waits for a person (quality_review = pending):
// its automatic reply is held until someone marks it fine.
import { createHash } from 'node:crypto';
import { promises as dns } from 'node:dns';
import { Inject, Injectable, type OnModuleInit, Optional } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { isUuid } from '../contacts/contact-input.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import { LeadIntakeService } from './lead-intake.service.js';
import { checkQuality, emailDomain, KNOWN_MAIL_DOMAINS, type QualityOutcome } from './quality-rules.js';

/** Sources a person typed in themselves: never held for review. */
export const STAFF_SOURCES = ['manual', 'business_finder', 'conversation', 'social', 'event'];

/** Does this email domain have a mail server? true / false, or null when the lookup failed. */
export interface MailServerLookup {
  has(domain: string): Promise<boolean | null>;
}
export const MAIL_SERVER_LOOKUP = Symbol('MAIL_SERVER_LOOKUP');

/** DNS: an MX record, else an address record (mail falls back to it); 1.5 s at most; cached a day. */
export class DnsMailServerLookup implements MailServerLookup {
  private readonly cache = new Map<string, { value: boolean | null; at: number }>();

  async has(domain: string): Promise<boolean | null> {
    if (KNOWN_MAIL_DOMAINS.has(domain)) return true;
    const cached = this.cache.get(domain);
    if (cached && Date.now() - cached.at < 86_400_000) return cached.value;
    const value = await this.lookup(domain);
    if (this.cache.size > 5000) this.cache.clear();
    if (value !== null) this.cache.set(domain, { value, at: Date.now() });
    return value;
  }

  private async lookup(domain: string): Promise<boolean | null> {
    const timeout = new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), 1500).unref());
    const ask = async (): Promise<boolean | null> => {
      try {
        const records = await dns.resolveMx(domain);
        if (records.some((record) => record.exchange && record.exchange !== '.')) return true;
        // A "null MX" (RFC 7505): the domain says it takes no mail.
        if (records.length) return false;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === 'ENOTFOUND' || code === 'NXDOMAIN') return false;
        if (code !== 'ENODATA') return null;
      }
      try {
        return (await dns.resolve4(domain)).length > 0;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        return code === 'ENOTFOUND' || code === 'ENODATA' ? false : null;
      }
    };
    const answer = await Promise.race([ask(), timeout]);
    return answer === 'timeout' ? null : answer;
  }
}

/** Tests: no network. A domain with "nomail" has no mail server; every other one has. */
export class FakeMailServerLookup implements MailServerLookup {
  async has(domain: string): Promise<boolean | null> {
    return !domain.includes('nomail');
  }
}

export type LeadQuality = { grade: string; score: number; checks: QualityOutcome['checks']; checkedAt: string; review: string | null; reviewedByName: string | null; reviewedAt: string | null };

@Injectable()
export class LeadQualityService implements OnModuleInit {
  private readonly lookup: MailServerLookup;

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(LeadIntakeService) private readonly intake: LeadIntakeService,
    @Optional() @Inject(MAIL_SERVER_LOOKUP) lookup?: MailServerLookup,
  ) {
    this.lookup = lookup ?? (process.env.VITEST ? new FakeMailServerLookup() : new DnsMailServerLookup());
  }

  onModuleInit(): void {
    this.intake.onLead(async (client, tenantId, lead, now) => {
      if (lead.created) await this.check(client, tenantId, lead.leadId, now, lead.ip ?? null, true);
    });
  }

  /** Works the quality out for one lead and stores it; `fresh`: a new lead (a D waits for a person). */
  async check(client: pg.PoolClient, tenantId: string, leadId: string, now: Date, ip: string | null, fresh: boolean): Promise<QualityOutcome | null> {
    const row = (
      await client.query<{ brand_id: string; contact_id: string | null; source: string; consent_basis: string; details: Record<string, string> | null; email: string | null; phone: string | null; whatsapp: string | null; display_name: string | null; first_name: string | null; ip_hash: string | null; created_at: Date; country: string }>(
        `SELECT r.brand_id, r.contact_id, r.source, r.consent_basis, r.details, c.email, c.phone, c.whatsapp, c.display_name, c.first_name, r.ip_hash, r.created_at, co.country
           FROM pipeline.records r LEFT JOIN contacts.contacts c ON c.id = r.contact_id JOIN tenant.companies co ON co.id = r.tenant_id
          WHERE r.id = $1 AND r.kind = 'lead'`,
        [leadId],
      )
    ).rows[0];
    if (!row) return null;
    const ipHash = ip ? createHash('sha256').update(`${tenantId}:${ip}`).digest('hex') : row.ip_hash;
    const history = row.contact_id
      ? (
          await client.query<{ repeat: boolean; junk: boolean }>(
            `SELECT bool_or(brand_id = $2 AND created_at > $3::timestamptz - interval '30 days') AS repeat, bool_or(quality_review = 'junk') AS junk
               FROM pipeline.records WHERE kind = 'lead' AND contact_id = $1 AND id <> $4`,
            [row.contact_id, row.brand_id, row.created_at, leadId],
          )
        ).rows[0]
      : undefined;
    const sameAddress = ipHash
      ? Number(
          (await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM pipeline.records WHERE ip_hash = $1 AND created_at > $2::timestamptz - interval '1 hour' AND id <> $3`, [ipHash, row.created_at, leadId])).rows[0]!.n,
        ) + 1
      : 0;
    const details = row.details ?? {};
    const outcome = checkQuality({
      email: row.email,
      phone: row.phone ?? row.whatsapp,
      name: row.display_name ?? row.first_name,
      country: row.country,
      mailServer: row.email ? await this.lookup.has(emailDomain(row.email)) : null,
      repeatLead: history?.repeat === true,
      earlierJunk: history?.junk === true,
      sameAddressLastHour: sameAddress,
      needGiven: !!(details.need?.trim() || details.message?.trim()),
      consentBasis: row.consent_basis,
    });
    // M18-07: a doubtful new lead from an automatic source waits for a person.
    const hold = fresh && outcome.grade === 'D' && !STAFF_SOURCES.includes(row.source);
    await client.query(
      `UPDATE pipeline.records SET quality_grade = $2, quality_score = $3, quality_checks = $4, quality_checked_at = $5, ip_hash = $6,
         quality_review = CASE WHEN $7 THEN 'pending' ELSE quality_review END WHERE id = $1`,
      [leadId, outcome.grade, outcome.score, JSON.stringify(outcome.checks), now, ipHash, hold],
    );
    return outcome;
  }

  /** POST /v1/leads/:id/quality: check again (contacts:edit). */
  async recheck(company: CompanyContext, id: string, now = new Date()): Promise<void> {
    if (!can(company, 'contacts:edit')) throw ApiError.forbidden();
    if (!isUuid(id)) throw ApiError.notFound();
    await this.database.inTenant(company.tenantId, async (client) => {
      const found = await client.query<{ brand_id: string }>(`SELECT brand_id FROM pipeline.records WHERE id = $1 AND kind = 'lead' FOR UPDATE`, [id]);
      const lead = found.rows[0];
      if (!lead || (company.brandIds !== null && !company.brandIds.includes(lead.brand_id))) throw ApiError.notFound();
      await this.check(client, company.tenantId, id, now, null, false);
    });
  }
}
