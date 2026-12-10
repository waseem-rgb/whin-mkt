// M13-02: ad audiences. A list or segment is sent to a connected ad account as a customer list:
//  - only people with the consent the country pack asks for (`ads.audiences`, WD-173), and only
//    the SHA-256 hashes of their normalised email / phone — never a plain identifier, never logged;
//  - refreshed every day from 05:00 company time (people who joined are added, who left or lost
//    consent are removed), or on "Refresh now" (WD-174);
//  - a withdrawal or objection recorded in the consent ledger, a contact erased or merged away
//    marks their memberships (database triggers); the ads job removes them from the platform
//    within a minute or two (WD-174);
//  - look-alikes where the platform has them (WD-175).
// Who may: segments:view reads; segments:edit creates, refreshes, removes and makes look-alikes —
// never Agency users (sending people to an ad platform is a transfer of contacts, which Agency may
// not export; WD-176). Every change is audited (counts only, never a person).
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { CountryPacksService } from '../country-packs/country-packs.service.js';
import { BRAND_SCOPED_ROLES } from '../identity/permissions.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { SegmentsService } from '../segments/segments.service.js';
import { AD_ACCOUNT_SELECT, type AdAccountRow, AdsAccountsService } from './ads-accounts.service.js';
import type { AudienceFailure } from './ads-providers.js';
import {
  type AdPlatform,
  AUDIENCE_REFRESH_HOUR,
  type AudienceConsentRule,
  audienceDiff,
  type ConsentState,
  eligibility,
  localDayHour,
  type MemberHashes,
  memberHashList,
  sameHashes,
  MOCK_LOOKALIKE_MIN,
  PLATFORM_RULES,
  STRICT_AUDIENCE_RULE,
} from './ads-rules.js';
import { adsPlatformLocation, processingAllowed, REGION_REFUSED, regionSettings } from '../tenant/data-region.js';

const BATCH = 1000;

type AudienceRow = {
  id: string;
  tenant_id: string;
  account_id: string;
  brand_id: string;
  kind: 'customer_list' | 'lookalike';
  name: string;
  segment_id: string | null;
  source_audience_id: string | null;
  lookalike_country: string | null;
  lookalike_percent: number | null;
  platform_audience_id: string | null;
  status: 'ready' | 'failed' | 'removed';
  auto_refresh: boolean;
  members: number;
  excluded_no_consent: number;
  excluded_no_identifier: number;
  pending_removals: number;
  platform_size: number | null;
  last_error: string | null;
  last_refreshed_at: Date | null;
  created_by_name: string;
  created_at: Date;
  sample: boolean;
  // joined
  account_name: string;
  platform: AdPlatform;
  account_status: string;
  brand_name: string;
  segment_name: string | null;
  segment_kind: string | null;
  source_name: string | null;
};

const AUDIENCE_SELECT = `SELECT au.*, a.name AS account_name, a.platform, a.status AS account_status, b.name AS brand_name, s.name AS segment_name, s.kind AS segment_kind, src.name AS source_name
  FROM ads.audiences au JOIN ads.accounts a ON a.id = au.account_id JOIN tenant.brands b ON b.id = au.brand_id
  LEFT JOIN segments.segments s ON s.id = au.segment_id LEFT JOIN ads.audiences src ON src.id = au.source_audience_id`;

type Trigger = 'person' | 'daily' | 'consent' | 'erasure' | 'system';

@Injectable()
export class AdsAudiencesService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(AdsAccountsService) private readonly accounts: AdsAccountsService,
    @Inject(SegmentsService) private readonly segments: SegmentsService,
    @Inject(CountryPacksService) private readonly packs: CountryPacksService,
  ) {}

  private mayEdit(company: CompanyContext): boolean {
    return can(company, 'segments:edit') && !BRAND_SCOPED_ROLES.includes(company.role);
  }

  private refuseUnlessEditor(company: CompanyContext): void {
    if (!can(company, 'segments:edit')) throw ApiError.forbidden();
  }

  /** Agency members have segments:edit but may not send people to an ad platform (WD-176); checked
   *  once the request is known to be about a real audience (an unknown one is still 404). */
  private refuseAgency(company: CompanyContext): void {
    if (BRAND_SCOPED_ROLES.includes(company.role)) throw new ApiError(403, 'ads_audience_agency');
  }

  private async rule(client: pg.PoolClient): Promise<AudienceConsentRule> {
    const country = (await client.query<{ country: string }>('SELECT country FROM tenant.companies')).rows[0]?.country ?? '';
    try {
      return this.packs.get(country).ads?.audiences ?? STRICT_AUDIENCE_RULE;
    } catch {
      return STRICT_AUDIENCE_RULE;
    }
  }

  private view(row: AudienceRow, company: CompanyContext) {
    const lookalike = PLATFORM_RULES[row.platform].lookalike;
    return {
      id: row.id,
      kind: row.kind,
      name: row.name,
      account: { id: row.account_id, name: row.account_name, platform: row.platform, status: row.account_status },
      brand: { id: row.brand_id, name: row.brand_name },
      segment: row.segment_id ? { id: row.segment_id, name: row.segment_name ?? '', kind: row.segment_kind } : null,
      source: row.source_audience_id ? { id: row.source_audience_id, name: row.source_name ?? '' } : null,
      lookalike: row.kind === 'lookalike' ? { country: row.lookalike_country, percent: row.lookalike_percent, kind: lookalike?.kind ?? 'lookalike' } : null,
      platformAudienceId: row.platform_audience_id,
      status: row.status,
      autoRefresh: row.auto_refresh,
      members: row.members,
      excludedNoConsent: row.excluded_no_consent,
      excludedNoIdentifier: row.excluded_no_identifier,
      pendingRemovals: row.pending_removals,
      platformSize: row.platform_size,
      lastError: row.last_error,
      lastRefreshedAt: row.last_refreshed_at?.toISOString() ?? null,
      createdBy: row.created_by_name,
      createdAt: row.created_at.toISOString(),
      canEdit: this.mayEdit(company) && row.status !== 'removed',
      canLookalike: this.mayEdit(company) && row.kind === 'customer_list' && row.status === 'ready' && lookalike !== null,
      sample: row.sample,
    };
  }

  private async audienceRow(client: pg.PoolClient, company: CompanyContext | null, id: string, lock = false): Promise<AudienceRow> {
    if (!isUuid(id)) throw ApiError.notFound();
    const row = (await client.query<AudienceRow>(`${AUDIENCE_SELECT} WHERE au.id = $1${lock ? ' FOR UPDATE OF au' : ''}`, [id])).rows[0];
    if (!row || (company && !mayUseBrand(company, row.brand_id))) throw ApiError.notFound();
    return row;
  }

  /** GET /v1/ads/audiences: audiences of the visible accounts, and what a new one can be made from. */
  async list(company: CompanyContext) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<AudienceRow>(`${AUDIENCE_SELECT} WHERE au.status <> 'removed' ORDER BY b.name, au.created_at DESC`);
      const visible = rows.filter((row) => mayUseBrand(company, row.brand_id));
      const editor = this.mayEdit(company);
      const accounts = editor ? (await client.query<AdAccountRow>(`${AD_ACCOUNT_SELECT} WHERE a.status = 'connected' ORDER BY b.name, a.platform, a.name`)).rows.filter((row) => mayUseBrand(company, row.brand_id)) : [];
      const segments = editor
        ? (await client.query<{ id: string; name: string; kind: string; brand_id: string | null }>(`SELECT id, name, kind, brand_id FROM segments.segments WHERE status = 'active' ORDER BY name`)).rows
        : [];
      const rule = await this.rule(client);
      return {
        items: visible.map((row) => this.view(row, company)),
        canEdit: editor,
        consentRule: rule,
        accounts: accounts.map((row) => ({ id: row.id, name: row.name, platform: row.platform, brand: { id: row.brand_id, name: row.brand_name }, lookalike: PLATFORM_RULES[row.platform].lookalike, identifiers: PLATFORM_RULES[row.platform].identifiers })),
        segments: segments.map((row) => ({ id: row.id, name: row.name, kind: row.kind, brandId: row.brand_id })),
      };
    });
  }

  /** GET /v1/ads/audiences/:id: with its recent history (counts only). */
  async get(company: CompanyContext, id: string) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.audienceRow(client, company, id);
      const { rows } = await client.query<{ at: Date; kind: string; trigger: string; added: number; removed: number; error: string | null }>(
        'SELECT at, kind, trigger, added, removed, error FROM ads.audience_log WHERE audience_id = $1 ORDER BY at DESC LIMIT 20',
        [row.id],
      );
      const { rows: lookalikes } = await client.query<{ id: string }>(`SELECT id FROM ads.audiences WHERE source_audience_id = $1 AND status <> 'removed'`, [row.id]);
      return { ...this.view(row, company), lookalikes: lookalikes.map((one) => one.id), log: rows.map((entry) => ({ at: entry.at.toISOString(), kind: entry.kind, trigger: entry.trigger, added: entry.added, removed: entry.removed, error: entry.error })) };
    });
  }

  /** POST /v1/ads/audiences { accountId, segmentId, name, autoRefresh? }: made on the platform and filled. */
  async create(company: CompanyContext, body: unknown, now = new Date()) {
    this.refuseUnlessEditor(company);
    const input = objectWithOnly(body, ['accountId', 'segmentId', 'name', 'autoRefresh']);
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!name || name.length > 120) throw ApiError.invalidFields([{ field: 'name', code: name ? 'field_too_long' : 'field_required' }]);
    if (input.autoRefresh !== undefined && typeof input.autoRefresh !== 'boolean') throw ApiError.invalidFields([{ field: 'autoRefresh', code: 'field_invalid' }]);
    if (!isUuid(input.accountId)) throw ApiError.invalidFields([{ field: 'accountId', code: 'invalid_choice' }]);
    if (!isUuid(input.segmentId)) throw ApiError.invalidFields([{ field: 'segmentId', code: 'invalid_choice' }]);
    this.refuseAgency(company);
    const id = await this.database.inTenant(company.tenantId, async (client) => {
      const account = (await client.query<AdAccountRow>(`${AD_ACCOUNT_SELECT} WHERE a.id = $1 FOR UPDATE OF a`, [input.accountId])).rows[0];
      if (!account || !mayUseBrand(company, account.brand_id) || account.status === 'disconnected') throw ApiError.invalidFields([{ field: 'accountId', code: 'invalid_choice' }]);
      if (account.status !== 'connected') throw new ApiError(409, 'ads_account_not_connected');
      const segment = (await client.query<{ id: string; name: string; brand_id: string | null; status: string }>('SELECT id, name, brand_id, status FROM segments.segments WHERE id = $1', [input.segmentId])).rows[0];
      if (!segment || segment.status !== 'active' || (segment.brand_id !== null && segment.brand_id !== account.brand_id)) throw ApiError.invalidFields([{ field: 'segmentId', code: 'ads_segment_other_brand' }]);
      const token = await this.accounts.usableToken(client, account, now);
      if (!token) throw new ApiError(409, 'ads_account_not_connected');
      const made = this.accounts.providers[account.platform].createAudience(token, { externalId: account.external_id }, name, now);
      if (!made.ok) throw this.platformError(made.code);
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO ads.audiences (account_id, brand_id, kind, name, segment_id, platform_audience_id, auto_refresh, created_by, created_by_name)
         VALUES ($1, $2, 'customer_list', $3, $4, $5, $6, $7, $8) RETURNING id`,
        [account.id, account.brand_id, name, segment.id, made.audienceId, input.autoRefresh ?? true, company.userId, company.userName.slice(0, 200)],
      );
      await this.audit.record(client, {
        action: 'create',
        record: { type: 'ad_audience', id: rows[0]!.id, label: `${name} (${account.platform})` },
        after: { account: account.name, platform: account.platform, source: segment.name, autoRefresh: input.autoRefresh ?? true },
      });
      return rows[0]!.id;
    });
    await this.refresh(company.tenantId, id, 'person', now, company);
    return this.get(company, id);
  }

  private platformError(code: AudienceFailure): ApiError {
    if (code === 'token_expired' || code === 'access_revoked') return new ApiError(409, 'ads_account_not_connected');
    if (code === 'terms_not_accepted') return new ApiError(409, 'ads_terms_not_accepted');
    if (code === 'source_too_small') return new ApiError(409, 'ads_lookalike_too_small');
    if (code === 'not_supported') return new ApiError(409, 'ads_lookalike_not_supported');
    return new ApiError(502, 'ads_platform_failed');
  }

  /** Who should be in the audience now: the segment's members who qualify, with their hashes. */
  private async wanted(client: pg.PoolClient, contactIds: string[], platform: AdPlatform, rule: AudienceConsentRule) {
    const wanted = new Map<string, MemberHashes>();
    let noConsent = 0;
    let noIdentifier = 0;
    for (let start = 0; start < contactIds.length; start += BATCH) {
      const ids = contactIds.slice(start, start + BATCH);
      const { rows: contacts } = await client.query<{ id: string; email: string | null; phone: string | null; whatsapp: string | null }>(
        `SELECT id, email, phone, whatsapp FROM contacts.contacts WHERE id = ANY($1::uuid[]) AND status = 'active' AND merged_into IS NULL AND erased_at IS NULL`,
        [ids],
      );
      const { rows: consents } = await client.query<{ contact_id: string; purpose: string; status: ConsentState }>('SELECT contact_id, purpose, status FROM contacts.consent_current WHERE contact_id = ANY($1::uuid[])', [ids]);
      const byContact = new Map<string, Map<string, ConsentState>>();
      for (const consent of consents) byContact.set(consent.contact_id, (byContact.get(consent.contact_id) ?? new Map()).set(consent.purpose, consent.status));
      for (const contact of contacts) {
        const answer = eligibility(contact, byContact.get(contact.id) ?? new Map(), rule, platform);
        if (answer.ok) wanted.set(contact.id, answer.hashes);
        else if (answer.reason === 'no_consent') noConsent += 1;
        else noIdentifier += 1;
      }
    }
    return { wanted, noConsent, noIdentifier };
  }

  private async current(client: pg.PoolClient, audienceId: string): Promise<Map<string, MemberHashes>> {
    const { rows } = await client.query<{ contact_id: string; email_hash: string | null; phone_hash: string | null; phone2_hash: string | null }>('SELECT contact_id, email_hash, phone_hash, phone2_hash FROM ads.audience_members WHERE audience_id = $1', [audienceId]);
    return new Map(rows.map((row) => [row.contact_id, { emailHash: row.email_hash, phoneHash: row.phone_hash, phone2Hash: row.phone2_hash }]));
  }

  private async log(client: pg.PoolClient, audienceId: string, kind: 'create' | 'refresh' | 'removal' | 'lookalike' | 'delete' | 'error', trigger: Trigger, counts: { added?: number; removed?: number; error?: string | null }) {
    await client.query('INSERT INTO ads.audience_log (audience_id, kind, trigger, added, removed, error) VALUES ($1, $2, $3, $4, $5, $6)', [audienceId, kind, trigger, counts.added ?? 0, counts.removed ?? 0, counts.error ?? null]);
  }

  private async failed(tenantId: string, audienceId: string, trigger: Trigger, code: string) {
    await this.database.inTenant(tenantId, async (client) => {
      await client.query(`UPDATE ads.audiences SET last_error = $2, updated_at = now() WHERE id = $1`, [audienceId, code]);
      await this.log(client, audienceId, 'error', trigger, { error: code });
    });
  }

  /**
   * Brings a customer-list audience in step with its segment and the consent rule: adds who joined,
   * removes who left or no longer qualifies (hashes only). Returns what changed.
   */
  async refresh(tenantId: string, audienceId: string, trigger: Trigger, now = new Date(), company: CompanyContext | null = null): Promise<{ added: number; removed: number; error: string | null }> {
    const head = await this.database.inTenant(tenantId, (client) => this.audienceRow(client, company, audienceId));
    if (head.kind !== 'customer_list' || head.status === 'removed' || !head.segment_id) return { added: 0, removed: 0, error: null };
    // The segment's audience, page by page (its own transaction; the segment may be big).
    let contactIds: string[] = [];
    try {
      for (let after: string | undefined; ; ) {
        const page = await this.segments.members(tenantId, head.segment_id, { limit: 10_000, after });
        contactIds = contactIds.concat(page);
        if (page.length < 10_000) break;
        after = page[page.length - 1];
      }
    } catch {
      await this.failed(tenantId, audienceId, trigger, 'segment_unavailable');
      return { added: 0, removed: 0, error: 'segment_unavailable' };
    }
    return this.database.inTenant(tenantId, async (client) => {
      const row = await this.audienceRow(client, company, audienceId, true);
      const account = (await client.query<AdAccountRow>(`${AD_ACCOUNT_SELECT} WHERE a.id = $1 FOR UPDATE OF a`, [row.account_id])).rows[0]!;
      const token = await this.accounts.usableToken(client, account, now);
      const local = localDayHour(now, (await client.query<{ time_zone: string }>('SELECT time_zone FROM tenant.companies')).rows[0]!.time_zone).day;
      if (!token || !row.platform_audience_id) {
        await client.query(`UPDATE ads.audiences SET last_error = 'account_needs_reconnect', last_refresh_day = $2::date, updated_at = now() WHERE id = $1`, [row.id, local]);
        await this.log(client, row.id, 'error', trigger, { error: 'account_needs_reconnect' });
        return { added: 0, removed: 0, error: 'account_needs_reconnect' };
      }
      const rule = await this.rule(client);
      const { wanted, noConsent, noIdentifier } = await this.wanted(client, contactIds, row.platform, rule);
      const current = await this.current(client, row.id);
      const diff = audienceDiff(current, wanted);
      const provider = this.accounts.providers[row.platform];
      const outgoing = [...diff.remove.map((item) => item.hashes), ...diff.replace.map((item) => onlyIn(item.before, item.after))];
      const incoming = [...diff.add.map((item) => item.hashes), ...diff.replace.map((item) => onlyIn(item.after, item.before))];
      const removeHashes = outgoing.flatMap(hashList);
      const addHashes = incoming.flatMap(hashList);
      if (removeHashes.length) {
        const answer = provider.removeMembers(token, row.platform_audience_id, removeHashes, now);
        if (!answer.ok) return this.stopWith(client, row, trigger, answer.code);
      }
      // M19 fix round 1 (WD-237): new people are uploaded only to a platform the company's data region
      // allows. Removals always go through (they only take data away). Only mock platforms exist yet.
      if (addHashes.length && !processingAllowed(adsPlatformLocation(row.platform, 'mock'), await regionSettings(client, tenantId))) {
        return this.stopWith(client, row, trigger, REGION_REFUSED);
      }
      if (addHashes.length) {
        const answer = provider.addMembers(token, row.platform_audience_id, addHashes, now);
        if (!answer.ok) return this.stopWith(client, row, trigger, answer.code);
      }
      for (const item of diff.remove) await client.query('DELETE FROM ads.audience_members WHERE audience_id = $1 AND contact_id = $2', [row.id, item.contactId]);
      for (const item of diff.add)
        await client.query('INSERT INTO ads.audience_members (audience_id, contact_id, email_hash, phone_hash, phone2_hash) VALUES ($1, $2, $3, $4, $5)', [row.id, item.contactId, item.hashes.emailHash, item.hashes.phoneHash, item.hashes.phone2Hash]);
      for (const item of diff.replace)
        await client.query('UPDATE ads.audience_members SET email_hash = $3, phone_hash = $4, phone2_hash = $5, recheck = false, recheck_reason = NULL WHERE audience_id = $1 AND contact_id = $2', [row.id, item.contactId, item.after.emailHash, item.after.phoneHash, item.after.phone2Hash]);
      // Whoever is still in and qualifies needs no re-check any more.
      await client.query('UPDATE ads.audience_members SET recheck = false, recheck_reason = NULL WHERE audience_id = $1 AND recheck', [row.id]);
      await this.recount(client, row.id, { noConsent, noIdentifier, error: null, refreshed: now, day: local });
      const kind = row.last_refreshed_at === null ? 'create' : 'refresh';
      await this.log(client, row.id, kind, trigger, { added: diff.add.length, removed: diff.remove.length });
      await this.audit.record(client, {
        action: 'sync',
        ...(trigger === 'person' ? {} : { actor: SYSTEM }),
        record: { type: 'ad_audience', id: row.id, label: `${row.name} (${row.platform})` },
        after: { trigger, added: diff.add.length, removed: diff.remove.length, changed: diff.replace.length, members: wanted.size, excludedNoConsent: noConsent, excludedNoIdentifier: noIdentifier },
      });
      return { added: diff.add.length, removed: diff.remove.length, error: null };
    });
  }

  private async stopWith(client: pg.PoolClient, row: AudienceRow, trigger: Trigger, code: AudienceFailure) {
    await client.query(`UPDATE ads.audiences SET last_error = $2, updated_at = now() WHERE id = $1`, [row.id, code]);
    await this.log(client, row.id, 'error', trigger, { error: code });
    return { added: 0, removed: 0, error: code as string };
  }

  private async recount(client: pg.PoolClient, audienceId: string, input: { noConsent?: number; noIdentifier?: number; error: string | null; refreshed?: Date; day?: string }) {
    await client.query(
      `UPDATE ads.audiences SET members = (SELECT count(*) FROM ads.audience_members m WHERE m.audience_id = $1 AND NOT m.recheck),
         pending_removals = (SELECT count(*) FROM ads.audience_members m WHERE m.audience_id = $1 AND m.recheck),
         platform_size = (SELECT count(*) FROM ads.audience_members m WHERE m.audience_id = $1),
         excluded_no_consent = coalesce($2, excluded_no_consent), excluded_no_identifier = coalesce($3, excluded_no_identifier),
         last_error = $4, last_refreshed_at = coalesce($5, last_refreshed_at), last_refresh_day = coalesce($6::date, last_refresh_day), updated_at = now()
       WHERE id = $1`,
      [audienceId, input.noConsent ?? null, input.noIdentifier ?? null, input.error, input.refreshed ?? null, input.day ?? null],
    );
  }

  /**
   * Removal on consent withdrawal and erasure: memberships marked by the database triggers are
   * checked again; whoever no longer qualifies is removed from the platform (their hashes deleted
   * here once the platform removed them). Runs every minute in the ads job. Returns removals.
   */
  async processRechecks(tenantId: string, now = new Date()): Promise<{ removed: number; waiting: number }> {
    const audiences = await this.database.inTenant(tenantId, async (client) => (await client.query<{ audience_id: string }>('SELECT DISTINCT audience_id FROM ads.audience_members WHERE recheck')).rows.map((row) => row.audience_id));
    const done = { removed: 0, waiting: 0 };
    for (const audienceId of audiences) {
      await this.database.inTenant(tenantId, async (client) => {
        const row = await this.audienceRow(client, null, audienceId, true);
        const { rows: flagged } = await client.query<{ contact_id: string; email_hash: string | null; phone_hash: string | null; phone2_hash: string | null; recheck_reason: string | null }>(
          'SELECT contact_id, email_hash, phone_hash, phone2_hash, recheck_reason FROM ads.audience_members WHERE audience_id = $1 AND recheck FOR UPDATE',
          [row.id],
        );
        if (!flagged.length) return;
        const account = (await client.query<AdAccountRow>(`${AD_ACCOUNT_SELECT} WHERE a.id = $1 FOR UPDATE OF a`, [row.account_id])).rows[0]!;
        const token = row.status === 'removed' ? null : await this.accounts.usableToken(client, account, now);
        if (!token || !row.platform_audience_id) {
          // Waits for the account to be reconnected; the audience shows the removals waiting.
          await this.recount(client, row.id, { error: row.status === 'removed' ? row.last_error : 'account_needs_reconnect' });
          done.waiting += flagged.length;
          return;
        }
        const rule = await this.rule(client);
        const { wanted } = await this.wanted(client, flagged.map((item) => item.contact_id), row.platform, rule);
        const toRemove: string[] = [];
        const gone: typeof flagged = [];
        const changed: { contactId: string; after: MemberHashes }[] = [];
        for (const item of flagged) {
          const before = { emailHash: item.email_hash, phoneHash: item.phone_hash, phone2Hash: item.phone2_hash };
          const after = wanted.get(item.contact_id);
          if (!after) {
            toRemove.push(...hashList(before));
            gone.push(item);
          } else if (!sameHashes(after, before)) {
            toRemove.push(...hashList(onlyIn(before, after)));
            // Kept: only identifiers the platform already had and that still qualify.
            changed.push({ contactId: item.contact_id, after: keptOf(before, after) });
          }
        }
        if (toRemove.length) {
          const answer = this.accounts.providers[row.platform].removeMembers(token, row.platform_audience_id, toRemove, now);
          if (!answer.ok) {
            await this.recount(client, row.id, { error: answer.code });
            await this.log(client, row.id, 'error', 'consent', { error: answer.code });
            done.waiting += flagged.length;
            return;
          }
        }
        for (const item of gone) await client.query('DELETE FROM ads.audience_members WHERE audience_id = $1 AND contact_id = $2', [row.id, item.contact_id]);
        for (const item of changed) {
          // Only what is left of the identifiers the platform already had (a new identifier waits for the daily refresh).
          if (memberHashList(item.after).length === 0) await client.query('DELETE FROM ads.audience_members WHERE audience_id = $1 AND contact_id = $2', [row.id, item.contactId]);
          else await client.query('UPDATE ads.audience_members SET email_hash = $3, phone_hash = $4, phone2_hash = $5 WHERE audience_id = $1 AND contact_id = $2', [row.id, item.contactId, item.after.emailHash, item.after.phoneHash, item.after.phone2Hash]);
        }
        await client.query('UPDATE ads.audience_members SET recheck = false, recheck_reason = NULL WHERE audience_id = $1 AND recheck', [row.id]);
        await this.recount(client, row.id, { error: null });
        const erased = gone.filter((item) => item.recheck_reason === 'erased').length;
        if (gone.length - erased > 0 || changed.length) await this.log(client, row.id, 'removal', 'consent', { removed: gone.length - erased });
        if (erased) await this.log(client, row.id, 'removal', 'erasure', { removed: erased });
        if (gone.length || changed.length)
          await this.audit.record(client, {
            action: 'sync',
            actor: SYSTEM,
            record: { type: 'ad_audience', id: row.id, label: `${row.name} (${row.platform})` },
            after: { trigger: 'consent', removed: gone.length, erased, identifiersRemoved: changed.length },
          });
        done.removed += gone.length;
      });
    }
    return done;
  }

  /** The daily refresh of a company's audiences that refresh by themselves (from 05:00 company time). */
  async dailyRefresh(tenantId: string, now = new Date()): Promise<number> {
    const due = await this.database.inTenant(tenantId, async (client) => {
      const zone = (await client.query<{ time_zone: string }>('SELECT time_zone FROM tenant.companies')).rows[0]?.time_zone ?? 'UTC';
      const local = localDayHour(now, zone);
      if (local.hour < AUDIENCE_REFRESH_HOUR) return [];
      const { rows } = await client.query<{ id: string }>(
        `SELECT au.id FROM ads.audiences au JOIN ads.accounts a ON a.id = au.account_id
          WHERE au.kind = 'customer_list' AND au.status = 'ready' AND au.auto_refresh AND a.status = 'connected' AND (au.last_refresh_day IS NULL OR au.last_refresh_day < $1::date)`,
        [local.day],
      );
      return rows.map((row) => row.id);
    });
    for (const id of due) await this.refresh(tenantId, id, 'daily', now);
    return due.length;
  }

  /** POST /v1/ads/audiences/:id/refresh */
  async refreshNow(company: CompanyContext, id: string, now = new Date()) {
    this.refuseUnlessEditor(company);
    const row = await this.database.inTenant(company.tenantId, (client) => this.audienceRow(client, company, id));
    this.refuseAgency(company);
    if (row.status === 'removed') throw new ApiError(409, 'ads_audience_removed');
    if (row.kind !== 'customer_list') throw new ApiError(409, 'ads_audience_lookalike');
    const result = await this.refresh(company.tenantId, id, 'person', now, company);
    return { ...(await this.get(company, id)), result };
  }

  /** PUT /v1/ads/audiences/:id { autoRefresh?, name? } */
  async update(company: CompanyContext, id: string, body: unknown) {
    this.refuseUnlessEditor(company);
    const input = objectWithOnly(body, ['autoRefresh', 'name']);
    if (input.autoRefresh !== undefined && typeof input.autoRefresh !== 'boolean') throw ApiError.invalidFields([{ field: 'autoRefresh', code: 'field_invalid' }]);
    const name = input.name === undefined ? undefined : typeof input.name === 'string' ? input.name.trim() : '';
    if (name !== undefined && (!name || name.length > 120)) throw ApiError.invalidFields([{ field: 'name', code: name ? 'field_too_long' : 'field_required' }]);
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.audienceRow(client, company, id, true);
      this.refuseAgency(company);
      if (row.status === 'removed') throw new ApiError(409, 'ads_audience_removed');
      const after = { autoRefresh: (input.autoRefresh as boolean | undefined) ?? row.auto_refresh, name: name ?? row.name };
      if (after.autoRefresh === row.auto_refresh && after.name === row.name) return;
      await client.query('UPDATE ads.audiences SET auto_refresh = $2, name = $3, updated_at = now() WHERE id = $1', [row.id, after.autoRefresh, after.name]);
      await this.audit.record(client, { action: 'update', record: { type: 'ad_audience', id: row.id, label: `${after.name} (${row.platform})` }, before: { autoRefresh: row.auto_refresh, name: row.name }, after });
    });
    return this.get(company, id);
  }

  /** POST /v1/ads/audiences/:id/lookalike { country, percent, name? } — where the platform has them. */
  async lookalike(company: CompanyContext, id: string, body: unknown, now = new Date()) {
    this.refuseUnlessEditor(company);
    const input = objectWithOnly(body, ['country', 'percent', 'name']);
    const country = typeof input.country === 'string' ? input.country.toUpperCase() : '';
    if (!/^[A-Z]{2}$/.test(country)) throw ApiError.invalidFields([{ field: 'country', code: 'invalid_choice' }]);
    const newId = await this.database.inTenant(company.tenantId, async (client) => {
      const source = await this.audienceRow(client, company, id, true);
      this.refuseAgency(company);
      if (source.status !== 'ready') throw new ApiError(409, 'ads_audience_removed');
      if (source.kind !== 'customer_list') throw new ApiError(409, 'ads_audience_lookalike');
      const rule = PLATFORM_RULES[source.platform].lookalike;
      if (!rule) throw new ApiError(409, 'ads_lookalike_not_supported');
      if (typeof input.percent !== 'number' || !rule.percents.includes(input.percent)) throw ApiError.invalidFields([{ field: 'percent', code: 'invalid_choice' }]);
      if (source.members < MOCK_LOOKALIKE_MIN) throw new ApiError(409, 'ads_lookalike_too_small');
      const name = typeof input.name === 'string' && input.name.trim() ? input.name.trim().slice(0, 120) : `${source.name} · ${rule.kind} ${input.percent}% ${country}`.slice(0, 120);
      const account = (await client.query<AdAccountRow>(`${AD_ACCOUNT_SELECT} WHERE a.id = $1 FOR UPDATE OF a`, [source.account_id])).rows[0]!;
      const token = await this.accounts.usableToken(client, account, now);
      if (!token || !source.platform_audience_id) throw new ApiError(409, 'ads_account_not_connected');
      const made = this.accounts.providers[source.platform].createLookalike(token, { externalId: account.external_id }, { sourceAudienceId: source.platform_audience_id, sourceSize: source.members, country, percent: input.percent, name }, now);
      if (!made.ok) throw this.platformError(made.code);
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO ads.audiences (account_id, brand_id, kind, name, source_audience_id, lookalike_country, lookalike_percent, platform_audience_id, auto_refresh, platform_size, last_refreshed_at, created_by, created_by_name)
         VALUES ($1, $2, 'lookalike', $3, $4, $5, $6, $7, false, $8, $9, $10, $11) RETURNING id`,
        [source.account_id, source.brand_id, name, source.id, country, input.percent, made.audienceId, made.size, now, company.userId, company.userName.slice(0, 200)],
      );
      await this.log(client, rows[0]!.id, 'lookalike', 'person', {});
      await this.audit.record(client, {
        action: 'create',
        record: { type: 'ad_audience', id: rows[0]!.id, label: `${name} (${source.platform})` },
        after: { kind: rule.kind, source: source.name, country, percent: input.percent, platformSize: made.size },
      });
      return rows[0]!.id;
    });
    return this.get(company, newId);
  }

  /** Deletes one audience (and its look-alikes) on the platform, then its hashes here. */
  private async removeOne(client: pg.PoolClient, row: AudienceRow, token: string | null, now: Date, trigger: Trigger): Promise<boolean> {
    const ids = [row.id, ...(await client.query<{ id: string }>(`SELECT id FROM ads.audiences WHERE source_audience_id = $1 AND status <> 'removed'`, [row.id])).rows.map((one) => one.id)];
    let ok = true;
    for (const audienceId of ids.reverse()) {
      const one = await this.audienceRow(client, null, audienceId, true);
      if (token && one.platform_audience_id) {
        const answer = this.accounts.providers[one.platform].deleteAudience(token, one.platform_audience_id, now);
        if (!answer.ok) ok = false;
      } else ok = false;
      // The hashes are deleted here in any case: the platform's own audience is removed with it
      // (or, without access, the person is told to delete it there: KNOWN_GAPS).
      await client.query('DELETE FROM ads.audience_members WHERE audience_id = $1', [one.id]);
      await client.query(`UPDATE ads.audiences SET status = 'removed', removed_at = now(), members = 0, pending_removals = 0, platform_size = 0, auto_refresh = false, last_error = $2, updated_at = now() WHERE id = $1`, [one.id, ok ? null : 'not_removed_on_platform']);
      await this.log(client, one.id, 'delete', trigger, { removed: one.members, error: ok ? null : 'not_removed_on_platform' });
    }
    return ok;
  }

  /** DELETE /v1/ads/audiences/:id — removed on the platform (with its look-alikes). */
  async remove(company: CompanyContext, id: string, now = new Date()) {
    this.refuseUnlessEditor(company);
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.audienceRow(client, company, id, true);
      this.refuseAgency(company);
      if (row.status === 'removed') return;
      const account = (await client.query<AdAccountRow>(`${AD_ACCOUNT_SELECT} WHERE a.id = $1 FOR UPDATE OF a`, [row.account_id])).rows[0]!;
      const token = await this.accounts.usableToken(client, account, now);
      if (!token) throw new ApiError(409, 'ads_account_not_connected');
      await this.removeOne(client, row, token, now, 'person');
      await this.audit.record(client, { action: 'delete', record: { type: 'ad_audience', id: row.id, label: `${row.name} (${row.platform})` }, before: { members: row.members, kind: row.kind }, after: { status: 'removed' } });
    });
    return { id, status: 'removed' };
  }

  /** Used when an ad account is disconnected: its audiences are deleted on the platform first. */
  async removeForAccount(client: pg.PoolClient, account: AdAccountRow, now = new Date()): Promise<{ audiences: number; failed: number }> {
    const { rows } = await client.query<{ id: string }>(`SELECT id FROM ads.audiences WHERE account_id = $1 AND status <> 'removed' AND kind = 'customer_list'`, [account.id]);
    const token = account.status === 'connected' ? await this.accounts.usableToken(client, account, now) : null;
    let failed = 0;
    for (const { id } of rows) {
      const row = await this.audienceRow(client, null, id, true);
      if (!(await this.removeOne(client, row, token, now, 'system'))) failed += 1;
    }
    return { audiences: rows.length, failed };
  }
}

function hashList(hashes: MemberHashes): string[] {
  return memberHashList(hashes);
}

/** The hashes of `a` that `b` does not have (by value: a number may move between the phone fields). */
function onlyIn(a: MemberHashes, b: MemberHashes): MemberHashes {
  const theirs = new Set(memberHashList(b));
  const keep = (hash: string | null) => (hash && !theirs.has(hash) ? hash : null);
  return { emailHash: keep(a.emailHash), phoneHash: keep(a.phoneHash), phone2Hash: keep(a.phone2Hash) };
}

/** After a re-check: only the hashes the platform already had and that still qualify (a new one waits for the daily refresh). */
function keptOf(before: MemberHashes, after: MemberHashes): MemberHashes {
  const still = new Set(memberHashList(after));
  const numbers = [before.phoneHash, before.phone2Hash].filter((hash): hash is string => hash !== null && still.has(hash));
  return { emailHash: before.emailHash && still.has(before.emailHash) ? before.emailHash : null, phoneHash: numbers[0] ?? null, phone2Hash: numbers[1] ?? null };
}
