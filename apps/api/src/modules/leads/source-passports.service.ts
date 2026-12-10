// M18-03 (WD-232): a passport per lead source. For every source code that brought leads in the
// last 12 months, or that has a passport: its legal basis (consent / reply to the enquiry only /
// no marketing), the channels it asks consent for and the exact words, where the proof is kept, and
// who owns it. Saving marks it reviewed (who, when); a passport older than 12 months is due for
// review. A passport documents a source: it never gives anyone consent.
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { AuditService } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import { CONSENT_CHANNELS, type ConsentChannel, text } from './manual-person.js';
import { SOURCES } from './pipeline-rules.js';

export const PASSPORT_BASES = ['consent', 'service_reply_only', 'none'] as const;
export type PassportBasis = (typeof PASSPORT_BASES)[number];
export type PassportStatus = 'complete' | 'missing' | 'review_due';
const REVIEW_DAYS = 365;

export type Passport = { basis: PassportBasis; channels: ConsentChannel[]; wording: string | null; proof: string; ownerId: string | null; ownerName: string | null; reviewedAt: string; reviewedByName: string };
export type PassportItem = { source: string; status: PassportStatus; leads90: number; consent90: number; lastLeadAt: string | null; passport: Passport | null };

type PassportRow = { source: string; basis: PassportBasis; channels: ConsentChannel[]; wording: string | null; proof: string; owner_id: string | null; owner_name: string | null; reviewed_at: Date; reviewed_by_name: string };

@Injectable()
export class SourcePassportsService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  private async rows(client: pg.PoolClient, source?: string): Promise<PassportRow[]> {
    return (
      await client.query<PassportRow>(
        `SELECT p.source, p.basis, p.channels, p.wording, p.proof, p.owner_id, u.name AS owner_name, p.reviewed_at, p.reviewed_by_name
           FROM leads.source_passports p LEFT JOIN identity.users u ON u.id = p.owner_id
          WHERE $1::text IS NULL OR p.source = $1`,
        [source ?? null],
      )
    ).rows;
  }

  private static view(row: PassportRow): Passport {
    return { basis: row.basis, channels: row.channels, wording: row.wording, proof: row.proof, ownerId: row.owner_id, ownerName: row.owner_name, reviewedAt: row.reviewed_at.toISOString(), reviewedByName: row.reviewed_by_name };
  }

  private static statusOf(passport: PassportRow | undefined, now: Date): PassportStatus {
    if (!passport) return 'missing';
    return passport.reviewed_at.getTime() < now.getTime() - REVIEW_DAYS * 86_400_000 ? 'review_due' : 'complete';
  }

  /** The passport of one source, for the proof queue (its wording prefills the proof). */
  async passportFor(client: pg.PoolClient, source: string): Promise<Passport | null> {
    const row = (await this.rows(client, source))[0];
    return row ? SourcePassportsService.view(row) : null;
  }

  /** GET /v1/lead-passports: every source with leads in the last 12 months or a passport. */
  async list(company: CompanyContext, now = new Date()) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const counts = (
        await client.query<{ source: string; leads90: number; consent90: number; last_at: Date }>(
          `SELECT source,
                  count(*) FILTER (WHERE created_at > $1::timestamptz - interval '90 days')::int AS leads90,
                  count(*) FILTER (WHERE created_at > $1::timestamptz - interval '90 days' AND consent_basis = 'consent')::int AS consent90,
                  max(created_at) AS last_at
             FROM pipeline.records
            WHERE kind = 'lead' AND sample = false AND created_at > $1::timestamptz - interval '365 days'
              AND ($2::uuid[] IS NULL OR brand_id = ANY($2::uuid[]))
            GROUP BY source`,
          [now, company.brandIds],
        )
      ).rows;
      const passports = new Map((await this.rows(client)).map((row) => [row.source, row]));
      const sources = [...new Set([...counts.map((row) => row.source), ...passports.keys()])];
      const items: PassportItem[] = sources.map((source) => {
        const count = counts.find((row) => row.source === source);
        const passport = passports.get(source);
        return { source, status: SourcePassportsService.statusOf(passport, now), leads90: count?.leads90 ?? 0, consent90: count?.consent90 ?? 0, lastLeadAt: count?.last_at.toISOString() ?? null, passport: passport ? SourcePassportsService.view(passport) : null };
      });
      // Sources that need work first, then the busiest.
      const rank: Record<PassportStatus, number> = { missing: 0, review_due: 1, complete: 2 };
      items.sort((a, b) => rank[a.status] - rank[b.status] || b.leads90 - a.leads90 || a.source.localeCompare(b.source));
      return {
        items,
        // The sources that brought leads in the last 90 days and have no passport (the lead inbox warns).
        missing: items.filter((item) => item.status === 'missing' && item.leads90 > 0).length,
        canEdit: can(company, 'company:edit'),
      };
    });
  }

  /** PUT /v1/lead-passports/:source { basis, channels, wording, proof, ownerId } → the passport, marked reviewed. */
  async save(company: CompanyContext, source: string, body: unknown): Promise<Passport> {
    if (!can(company, 'company:edit')) throw ApiError.forbidden();
    if (!/^[a-z_]{1,40}$/.test(source)) throw new ApiError(404, 'not_found');
    const input = objectWithOnly(body ?? {}, ['basis', 'channels', 'wording', 'proof', 'ownerId']);
    const problems: FieldProblem[] = [];
    const basis = (PASSPORT_BASES as readonly unknown[]).includes(input.basis) ? (input.basis as PassportBasis) : null;
    if (!basis) problems.push({ field: 'basis', code: 'field_required' });
    const channels = (Array.isArray(input.channels) ? [...new Set(input.channels)] : []) as ConsentChannel[];
    if (input.channels !== undefined && (!Array.isArray(input.channels) || channels.some((channel) => !(CONSENT_CHANNELS as readonly unknown[]).includes(channel)))) problems.push({ field: 'channels', code: 'invalid_choice' });
    const wording = text(input.wording, 2001);
    if (wording.length > 2000) problems.push({ field: 'wording', code: 'field_too_long' });
    const proof = text(input.proof, 501);
    if (!proof) problems.push({ field: 'proof', code: 'field_required' });
    else if (proof.length > 500) problems.push({ field: 'proof', code: 'field_too_long' });
    if (basis === 'consent') {
      if (!channels.length) problems.push({ field: 'channels', code: 'field_required' });
      if (!wording) problems.push({ field: 'wording', code: 'field_required' });
    }
    const ownerId = input.ownerId === undefined || input.ownerId === null || input.ownerId === '' ? null : input.ownerId;
    if (ownerId !== null && !isUuid(ownerId)) problems.push({ field: 'ownerId', code: 'invalid_choice' });
    if (problems.length) throw ApiError.invalidFields(problems);

    return this.database.inTenant(company.tenantId, async (client) => {
      // A known source code, or one that brought leads (events, surveys).
      if (!(SOURCES as readonly string[]).includes(source) && !(await client.query(`SELECT 1 FROM pipeline.records WHERE kind = 'lead' AND source = $1 LIMIT 1`, [source])).rowCount) throw new ApiError(404, 'not_found');
      if (ownerId && !(await client.query(`SELECT 1 FROM identity.memberships WHERE tenant_id = current_setting('app.tenant_id')::uuid AND user_id = $1`, [ownerId])).rowCount) {
        throw ApiError.invalidFields([{ field: 'ownerId', code: 'invalid_choice' }]);
      }
      const before = (await this.rows(client, source))[0];
      // Channels and words only mean something for a source relying on consent.
      const keptChannels = basis === 'consent' ? channels : [];
      const keptWording = basis === 'consent' ? wording : wording || null;
      await client.query(
        `INSERT INTO leads.source_passports (source, basis, channels, wording, proof, owner_id, reviewed_at, reviewed_by, reviewed_by_name)
         VALUES ($1, $2, $3, $4, $5, $6, now(), $7, $8)
         ON CONFLICT (tenant_id, source) DO UPDATE SET basis = $2, channels = $3, wording = $4, proof = $5, owner_id = $6, reviewed_at = now(), reviewed_by = $7, reviewed_by_name = $8`,
        [source, basis, keptChannels, keptWording, proof, ownerId, company.userId, company.userName.slice(0, 200)],
      );
      await this.audit.record(client, {
        action: before ? 'update' : 'create',
        record: { type: 'lead_passport', id: null, label: source },
        before: before ? { basis: before.basis, channels: before.channels.join(', '), proof: before.proof, wording: before.wording } : undefined,
        // M18 review R10: every save is a review, so who and when are in the entry (an unchanged save is still logged).
        after: { basis: basis as string, channels: keptChannels.join(', '), proof, wording: keptWording, reviewedBy: company.userName.slice(0, 200), reviewedAt: new Date().toISOString() },
      });
      return SourcePassportsService.view((await this.rows(client, source))[0]!);
    });
  }
}
