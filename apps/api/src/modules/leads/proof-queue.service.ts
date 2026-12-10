// M18-04 (WD-233): no proof means no marketing. A lead source that claims consent without the proof
// needed (a webhook / Zapier / Make delivery without the exact words or the channels; a lead CSV
// row without the uploader's confirmation that they hold the proof) still makes the lead, with no
// marketing consent, and the claim is held here. Someone with contacts:edit then either adds the
// proof (channels, how and when the person agreed, the words — prefilled from the source passport
// — and a reference): the consent is recorded in the ledger with that proof; or dismisses it: the
// lead stays without marketing consent. Both are audited.
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { AuditService } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { ConsentService } from '../contacts/consent.service.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import { CONSENT_CHANNELS, CONSENT_HOW, type ConsentChannel, type ConsentHow, text, withdrawnAfter } from './manual-person.js';
import { SourcePassportsService } from './source-passports.service.js';

export const CLAIM_REASONS = ['no_wording', 'no_channels', 'not_confirmed'] as const;
export type ClaimReason = (typeof CLAIM_REASONS)[number];
const STATUSES = ['pending', 'proved', 'dismissed'] as const;
type ClaimStatus = (typeof STATUSES)[number];

type ClaimRow = {
  id: string;
  lead_id: string;
  contact_id: string;
  brand_id: string;
  brand_name: string;
  source: string;
  channels: ConsentChannel[];
  reason: ClaimReason;
  detail: string | null;
  status: ClaimStatus;
  decided_by_name: string | null;
  decided_at: Date | null;
  created_at: Date;
  display_name: string | null;
  email: string | null;
  phone: string | null;
};

export type HoldInput = { leadId: string; contactId: string; brandId: string; source: string; channels: ConsentChannel[]; reason: ClaimReason; detail: string };

@Injectable()
export class ProofQueueService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ConsentService) private readonly consent: ConsentService,
    @Inject(SourcePassportsService) private readonly passports: SourcePassportsService,
  ) {}

  /** Called by a lead source inside its transaction: holds a consent claim that came without proof. */
  async hold(client: pg.PoolClient, input: HoldInput): Promise<void> {
    await client.query(
      `INSERT INTO leads.consent_claims (lead_id, contact_id, brand_id, source, channels, reason, detail)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (tenant_id, lead_id, source) WHERE status = 'pending'
       DO UPDATE SET channels = (SELECT array(SELECT DISTINCT unnest(leads.consent_claims.channels || EXCLUDED.channels))), detail = EXCLUDED.detail`,
      [input.leadId, input.contactId, input.brandId, input.source, input.channels, input.reason, input.detail.slice(0, 300)],
    );
  }

  private async rows(client: pg.PoolClient, company: CompanyContext, filter: { id?: string; status?: ClaimStatus }, lock = false): Promise<ClaimRow[]> {
    return (
      await client.query<ClaimRow>(
        `SELECT q.id, q.lead_id, q.contact_id, q.brand_id, b.name AS brand_name, q.source, q.channels, q.reason, q.detail, q.status, q.decided_by_name, q.decided_at, q.created_at,
                c.display_name, c.email, c.phone
           FROM leads.consent_claims q JOIN tenant.brands b ON b.id = q.brand_id JOIN contacts.contacts c ON c.id = q.contact_id
          WHERE ($1::uuid IS NULL OR q.id = $1) AND ($2::text IS NULL OR q.status = $2)
            AND ($3::uuid[] IS NULL OR q.brand_id = ANY($3::uuid[]))
          ORDER BY q.created_at DESC
          LIMIT 200${lock ? ' FOR UPDATE OF q' : ''}`,
        [filter.id ?? null, filter.status ?? null, company.brandIds],
      )
    ).rows;
  }

  private static view(row: ClaimRow, wording: string | null) {
    return {
      id: row.id,
      leadId: row.lead_id,
      contactId: row.contact_id,
      brand: { id: row.brand_id, name: row.brand_name },
      name: row.display_name,
      email: row.email,
      phone: row.phone,
      source: row.source,
      channels: row.channels,
      reason: row.reason,
      detail: row.detail,
      status: row.status,
      decidedByName: row.decided_by_name,
      decidedAt: row.decided_at?.toISOString() ?? null,
      createdAt: row.created_at.toISOString(),
      // The source passport's words, to prefill the proof.
      passportWording: wording,
    };
  }

  /** GET /v1/lead-proofs?status=pending|proved|dismissed (default pending): newest first, at most 200. */
  async list(company: CompanyContext, query: Record<string, unknown>) {
    const status = (STATUSES as readonly unknown[]).includes(query.status) ? (query.status as ClaimStatus) : 'pending';
    return this.database.inTenant(company.tenantId, async (client) => {
      const rows = await this.rows(client, company, { status });
      const wording = new Map<string, string | null>();
      for (const source of new Set(rows.map((row) => row.source))) wording.set(source, (await this.passports.passportFor(client, source))?.wording ?? null);
      const pending = status === 'pending' ? rows.length : Number((await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM leads.consent_claims WHERE status = 'pending' AND ($1::uuid[] IS NULL OR brand_id = ANY($1::uuid[]))`, [company.brandIds])).rows[0]!.n);
      return { items: rows.map((row) => ProofQueueService.view(row, wording.get(row.source) ?? null)), status, pending, canEdit: can(company, 'contacts:edit') };
    });
  }

  /** The pending count only (the lead inbox shows it). */
  async pendingCount(company: CompanyContext): Promise<number> {
    if (!can(company, 'contacts:view')) return 0;
    return this.database.inTenant(company.tenantId, async (client) => Number((await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM leads.consent_claims WHERE status = 'pending' AND ($1::uuid[] IS NULL OR brand_id = ANY($1::uuid[]))`, [company.brandIds])).rows[0]!.n));
  }

  private async pendingClaim(client: pg.PoolClient, company: CompanyContext, id: string): Promise<ClaimRow> {
    if (!isUuid(id)) throw new ApiError(404, 'not_found');
    const row = (await this.rows(client, company, { id }, true))[0];
    if (!row) throw new ApiError(404, 'not_found');
    if (row.status !== 'pending') throw new ApiError(409, 'consent_claim_decided');
    return row;
  }

  /**
   * POST /v1/lead-proofs/:id/prove { channels, consentHow, consentAt, wording, reference } → the
   * consent is recorded per channel (ledger source manual) with the proof, and the lead's basis
   * becomes consent.
   */
  async prove(company: CompanyContext, id: string, body: unknown, now = new Date()) {
    if (!can(company, 'contacts:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body ?? {}, ['channels', 'consentHow', 'consentAt', 'wording', 'reference']);
    const problems: FieldProblem[] = [];
    const channels = (Array.isArray(input.channels) ? [...new Set(input.channels)] : []) as ConsentChannel[];
    if (!channels.length) problems.push({ field: 'channels', code: 'field_required' });
    else if (channels.some((channel) => !(CONSENT_CHANNELS as readonly unknown[]).includes(channel))) problems.push({ field: 'channels', code: 'invalid_choice' });
    const how = (CONSENT_HOW as readonly unknown[]).includes(input.consentHow) ? (input.consentHow as ConsentHow) : null;
    if (!how) problems.push({ field: 'consentHow', code: 'field_required' });
    const at = typeof input.consentAt === 'string' ? new Date(input.consentAt) : null;
    // When the person agreed: not in the future, and at most 2 years back (a list can be older than 30 days; M18 review R3).
    if (!at || Number.isNaN(at.getTime()) || at.getTime() > now.getTime() + 5 * 60_000) problems.push({ field: 'consentAt', code: 'field_invalid' });
    else if (at.getTime() < now.getTime() - 730 * 86_400_000) problems.push({ field: 'consentAt', code: 'consent_date_2_years' });
    const wording = text(input.wording, 801);
    if (!wording) problems.push({ field: 'wording', code: 'field_required' });
    else if (wording.length > 800) problems.push({ field: 'wording', code: 'field_too_long' });
    const reference = text(input.reference, 201);
    if (!reference) problems.push({ field: 'reference', code: 'field_required' });
    else if (reference.length > 200) problems.push({ field: 'reference', code: 'field_too_long' });
    if (problems.length) throw ApiError.invalidFields(problems);

    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.pendingClaim(client, company, id);
      // M18 review R3: only the channels the source claimed (any, when it named none).
      if (row.channels.length && channels.some((channel) => !row.channels.includes(channel))) throw ApiError.invalidFields([{ field: 'channels', code: 'invalid_choice' }]);
      // M18 review R4: a withdrawal or objection after that date wins.
      if ((await withdrawnAfter(client, row.contact_id, channels, at!)).length) throw new ApiError(409, 'consent_withdrawn_later');
      if (channels.includes('email') && !row.email) throw ApiError.invalidFields([{ field: 'channels', code: 'invalid_choice' }]);
      if (channels.some((channel) => channel !== 'email') && !row.phone) throw ApiError.invalidFields([{ field: 'channels', code: 'form_consent_needs_phone' }]);
      const proof = `Proof added by ${company.userName} for a ${row.source} lead (${row.detail ?? 'no detail'}): consent given by ${how!.replace('_', ' ')} on ${at!.toISOString()}; proof kept at: ${reference}`;
      for (const channel of channels) {
        await this.consent.record(
          client,
          {
            contactId: row.contact_id,
            purpose: channel,
            status: 'given',
            source: 'manual',
            occurredAt: at!,
            noticeVersionId: null,
            ip: null,
            userAgent: null,
            proof: `${proof} — "${wording}"`.slice(0, 1000),
            recordedBy: { id: company.userId, name: company.userName.slice(0, 200) },
          },
          'Proof needed',
        );
      }
      await client.query(`UPDATE pipeline.records SET consent_basis = 'consent', updated_at = $2 WHERE id = $1`, [row.lead_id, now]);
      await client.query(`UPDATE leads.consent_claims SET status = 'proved', decided_by = $2, decided_by_name = $3, decided_at = $4 WHERE id = $1`, [row.id, company.userId, company.userName.slice(0, 200), now]);
      await this.audit.record(client, {
        action: 'approve',
        record: { type: 'consent_claim', id: row.id, label: row.source },
        before: { status: 'pending' },
        after: { status: 'proved', leadId: row.lead_id, channels: channels.join(', '), consentHow: how, consentAt: at!.toISOString(), reference },
      });
      return { status: 'proved' as const };
    });
  }

  /** POST /v1/lead-proofs/:id/dismiss: the lead stays without marketing consent. */
  async dismiss(company: CompanyContext, id: string, now = new Date()) {
    if (!can(company, 'contacts:edit')) throw ApiError.forbidden();
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.pendingClaim(client, company, id);
      await client.query(`UPDATE leads.consent_claims SET status = 'dismissed', decided_by = $2, decided_by_name = $3, decided_at = $4 WHERE id = $1`, [row.id, company.userId, company.userName.slice(0, 200), now]);
      await this.audit.record(client, { action: 'reject', record: { type: 'consent_claim', id: row.id, label: row.source }, before: { status: 'pending' }, after: { status: 'dismissed', leadId: row.lead_id } });
      return { status: 'dismissed' as const };
    });
  }
}
