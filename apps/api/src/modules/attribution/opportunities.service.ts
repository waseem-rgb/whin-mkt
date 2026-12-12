// M28-04: the full funnel down to B2B opportunities (WD-404). An opportunity (a deal) is kept in
// WHIN-MKT so the funnel works on its own (ADR-0002): people add them by hand from a lead or an
// account; when WHIN-CRM is linked, "Get deals from WHIN-CRM" reads its deal stage changes (the
// practice CRM when the link is in practice mode) and creates or updates them (origin 'crm').
// The B2B pipeline report groups opportunities by account and by campaign:
//  - sourced: the opportunity's lead came from the campaign;
//  - influenced: a person of the opportunity (its contact, or any member of its account) touched the
//    campaign in the 90 days before it was opened.
// Read: analytics:view (amounts need budget:view). Change: contacts:edit. Reading WHIN-CRM:
// integrations:manage, company-wide people only. Every change is audited.
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { loadTouches } from '../analytics/touchpoints.js';
import { AuditService } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { IntegrationsService } from '../integrations/integrations.service.js';
import type { DealStageChange } from '../integrations/link-types.js';

const OUTCOMES = ['open', 'won', 'lost'] as const;
type Outcome = (typeof OUTCOMES)[number];
const DAY_MS = 86_400_000;
export const INFLUENCE_DAYS = 90;
const SYNC_PAGES = 20;

type OppRow = {
  id: string;
  brand_id: string | null;
  lead_id: string | null;
  contact_id: string | null;
  account_id: string | null;
  name: string;
  outcome: Outcome;
  stage: string | null;
  amount: string;
  currency: string;
  origin: 'hand' | 'crm';
  external_id: string | null;
  opened_at: Date;
  closed_at: Date | null;
  created_by_name: string | null;
  created_at: Date;
  updated_at: Date;
};

type Names = { accounts: Map<string, string>; contacts: Map<string, string>; brands: Map<string, string>; leads: Map<string, string> };

const money = (value: number) => value.toFixed(2);

@Injectable()
export class OpportunitiesService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(IntegrationsService) private readonly integrations: IntegrationsService,
  ) {}

  private static read(company: CompanyContext): void {
    if (!can(company, 'analytics:view')) throw ApiError.forbidden();
  }

  private static edit(company: CompanyContext): void {
    if (!can(company, 'analytics:view') || !can(company, 'contacts:edit')) throw ApiError.forbidden();
  }

  /** An opportunity the person may see: its brand is one of theirs (no brand: company-wide people only). */
  private static visible(company: CompanyContext, row: { brand_id: string | null }): boolean {
    return row.brand_id === null ? company.brandIds === null : mayUseBrand(company, row.brand_id);
  }

  private async names(client: pg.PoolClient, rows: OppRow[]): Promise<Names> {
    const ids = (pick: (row: OppRow) => string | null) => [...new Set(rows.map(pick).filter((id): id is string => id !== null))];
    const map = async (sql: string, list: string[]) => (list.length ? new Map((await client.query<{ id: string; name: string }>(sql, [list])).rows.map((row) => [row.id, row.name])) : new Map<string, string>());
    return {
      accounts: await map(`SELECT id, name FROM cdp.accounts WHERE id = ANY($1::uuid[])`, ids((row) => row.account_id)),
      contacts: await map(`SELECT id, CASE WHEN erased_at IS NULL THEN display_name ELSE '' END AS name FROM contacts.contacts WHERE id = ANY($1::uuid[])`, ids((row) => row.contact_id)),
      brands: await map(`SELECT id, name FROM tenant.brands WHERE id = ANY($1::uuid[])`, ids((row) => row.brand_id)),
      leads: await map(`SELECT id, title AS name FROM pipeline.records WHERE id = ANY($1::uuid[])`, ids((row) => row.lead_id)),
    };
  }

  private view(row: OppRow, names: Names, company: CompanyContext) {
    const moneyVisible = can(company, 'budget:view');
    // Review fix (WD-404): who the deal is with (the person, and the lead's title, which usually
    // names them) only with contacts:view, as in the lead ROI report.
    const peopleVisible = can(company, 'contacts:view');
    return {
      id: row.id,
      name: row.name,
      outcome: row.outcome,
      stage: row.stage,
      amount: moneyVisible ? row.amount : null,
      currency: row.currency,
      origin: row.origin,
      brandId: row.brand_id,
      brandName: row.brand_id ? (names.brands.get(row.brand_id) ?? null) : null,
      leadId: row.lead_id,
      leadTitle: row.lead_id && peopleVisible ? (names.leads.get(row.lead_id) ?? null) : null,
      contactId: row.contact_id,
      contactName: row.contact_id && peopleVisible ? names.contacts.get(row.contact_id) || null : null,
      accountId: row.account_id,
      accountName: row.account_id ? (names.accounts.get(row.account_id) ?? null) : null,
      openedAt: row.opened_at.toISOString(),
      closedAt: row.closed_at?.toISOString() ?? null,
      createdBy: row.created_by_name,
      updatedAt: row.updated_at.toISOString(),
    };
  }

  private async crmConnected(client: pg.PoolClient): Promise<boolean> {
    return (await client.query<{ status: string }>(`SELECT status FROM integrations.connections WHERE system = 'crm'`)).rows[0]?.status === 'connected';
  }

  /** GET /v1/attribution/opportunities?outcome&accountId: the newest 500 the person may see. */
  async list(company: CompanyContext, query: Record<string, unknown>) {
    OpportunitiesService.read(company);
    const outcome = typeof query.outcome === 'string' && query.outcome ? query.outcome : null;
    if (outcome && !(OUTCOMES as readonly string[]).includes(outcome)) throw ApiError.invalidFields([{ field: 'outcome', code: 'invalid_choice' }]);
    const accountId = typeof query.accountId === 'string' && query.accountId ? query.accountId : null;
    if (accountId && !isUuid(accountId)) throw ApiError.notFound();
    return this.database.inTenant(company.tenantId, async (client) => {
      const rows = (
        await client.query<OppRow>(
          `SELECT * FROM attribution.opportunities WHERE ($1::text IS NULL OR outcome = $1) AND ($2::uuid IS NULL OR account_id = $2) ORDER BY opened_at DESC, id LIMIT 500`,
          [outcome, accountId],
        )
      ).rows.filter((row) => OpportunitiesService.visible(company, row));
      const names = await this.names(client, rows);
      const currency = (await client.query<{ currency: string }>(`SELECT currency FROM tenant.companies WHERE id = app.current_tenant_id()`)).rows[0]!.currency;
      const canEdit = can(company, 'contacts:edit');
      // What a new opportunity can start from: recent leads of the person's brands, and accounts.
      const leads = canEdit
        ? (
            await client.query<{ id: string; title: string; brand_id: string; name: string | null; stage: string }>(
              `SELECT r.id, r.title, r.brand_id, CASE WHEN c.erased_at IS NULL THEN c.display_name END AS name, r.stage
                 FROM pipeline.records r LEFT JOIN contacts.contacts c ON c.id = r.contact_id
                WHERE r.kind = 'lead' AND r.status <> 'lost' ORDER BY (r.stage = 'sql') DESC, r.updated_at DESC LIMIT 300`,
            )
          ).rows.filter((row) => mayUseBrand(company, row.brand_id)).slice(0, 200)
        : [];
      const accounts = canEdit ? (await client.query<{ id: string; name: string }>(`SELECT id, name FROM cdp.accounts ORDER BY name LIMIT 500`)).rows : [];
      return {
        items: rows.map((row) => this.view(row, names, company)),
        currency,
        crmConnected: await this.crmConnected(client),
        canEdit,
        canSync: can(company, 'integrations:manage') && company.brandIds === null,
        moneyVisible: can(company, 'budget:view'),
        options: { leads: leads.map((row) => ({ id: row.id, title: row.title, contactName: can(company, 'contacts:view') ? row.name : null, stage: row.stage })), accounts },
      };
    });
  }

  private async load(client: pg.PoolClient, company: CompanyContext, id: string): Promise<OppRow> {
    if (!isUuid(id)) throw ApiError.notFound();
    const row = (await client.query<OppRow>(`SELECT * FROM attribution.opportunities WHERE id = $1 FOR UPDATE`, [id])).rows[0];
    if (!row || !OpportunitiesService.visible(company, row)) throw ApiError.notFound();
    return row;
  }

  /** Checks an opportunity's fields; the lead, when given, sets its brand and person. */
  private async input(client: pg.PoolClient, company: CompanyContext, body: unknown, before: OppRow | null) {
    const input = objectWithOnly(body, ['name', 'leadId', 'accountId', 'amount', 'outcome', 'stage', 'openedAt']);
    const problems: FieldProblem[] = [];
    const name = typeof input.name === 'string' ? input.name.trim() : before?.name;
    if (!name) problems.push({ field: 'name', code: 'field_required' });
    else if (name.length > 200) problems.push({ field: 'name', code: 'field_too_long' });
    let leadId = before?.lead_id ?? null;
    let contactId = before?.contact_id ?? null;
    let brandId = before?.brand_id ?? null;
    if (input.leadId !== undefined && before?.origin !== 'crm') {
      if (input.leadId === null || input.leadId === '') leadId = null;
      else {
        const lead = isUuid(input.leadId) ? (await client.query<{ id: string; brand_id: string; contact_id: string | null }>(`SELECT id, brand_id, contact_id FROM pipeline.records WHERE id = $1 AND kind = 'lead'`, [input.leadId])).rows[0] : undefined;
        if (!lead || !mayUseBrand(company, lead.brand_id)) problems.push({ field: 'leadId', code: 'invalid_choice' });
        else {
          leadId = lead.id;
          contactId = lead.contact_id;
          brandId = lead.brand_id;
        }
      }
    }
    if (!leadId && company.brandIds !== null && before === null) problems.push({ field: 'leadId', code: 'field_required' });
    let accountId = before?.account_id ?? null;
    if (input.accountId !== undefined) {
      if (input.accountId === null || input.accountId === '') accountId = null;
      else if (!isUuid(input.accountId) || !(await client.query(`SELECT 1 FROM cdp.accounts WHERE id = $1`, [input.accountId])).rowCount) problems.push({ field: 'accountId', code: 'invalid_choice' });
      else accountId = input.accountId;
    }
    if (!accountId && contactId) accountId = (await client.query<{ account_id: string }>(`SELECT account_id FROM cdp.account_members WHERE contact_id = $1`, [contactId])).rows[0]?.account_id ?? null;
    let amount = before ? Number(before.amount) : 0;
    if (input.amount !== undefined) {
      const value = typeof input.amount === 'number' ? input.amount : typeof input.amount === 'string' && /^\d{1,12}(\.\d{1,2})?$/.test(input.amount.trim()) ? Number(input.amount) : Number.NaN;
      if (!Number.isFinite(value) || value < 0 || value >= 1e12) problems.push({ field: 'amount', code: 'field_invalid' });
      else amount = Math.round(value * 100) / 100;
    }
    const outcome = (input.outcome ?? before?.outcome ?? 'open') as Outcome;
    if (!OUTCOMES.includes(outcome)) problems.push({ field: 'outcome', code: 'invalid_choice' });
    let stage = before?.stage ?? null;
    if (input.stage !== undefined) {
      if (input.stage === null || input.stage === '') stage = null;
      else if (typeof input.stage !== 'string' || input.stage.trim().length > 60) problems.push({ field: 'stage', code: 'field_invalid' });
      else stage = input.stage.trim();
    }
    let openedAt = before?.opened_at ?? new Date();
    if (input.openedAt !== undefined) {
      const time = typeof input.openedAt === 'string' ? Date.parse(input.openedAt) : Number.NaN;
      if (Number.isNaN(time) || time > Date.now() + DAY_MS) problems.push({ field: 'openedAt', code: 'field_invalid' });
      else openedAt = new Date(time);
    }
    if (problems.length) throw ApiError.invalidFields(problems);
    return { name: name!, leadId, contactId, brandId, accountId, amount, outcome, stage, openedAt };
  }

  /** POST /v1/attribution/opportunities: one added by hand, in the company currency. Audited. */
  async create(company: CompanyContext, body: unknown) {
    OpportunitiesService.edit(company);
    return this.database.inTenant(company.tenantId, async (client) => {
      const value = await this.input(client, company, body, null);
      const row = (
        await client.query<OppRow>(
          `INSERT INTO attribution.opportunities (brand_id, lead_id, contact_id, account_id, name, outcome, stage, amount, currency, origin, opened_at, closed_at, created_by_name)
           SELECT $1, $2, $3, $4, $5, $6, $7, $8, c.currency, 'hand', $9, CASE WHEN $6 = 'open' THEN NULL ELSE now() END, $10 FROM tenant.companies c WHERE c.id = app.current_tenant_id() RETURNING *`,
          [value.brandId, value.leadId, value.contactId, value.accountId, value.name, value.outcome, value.stage, value.amount, value.openedAt, company.userName],
        )
      ).rows[0]!;
      await this.audit.record(client, { action: 'create', record: { type: 'opportunity', id: row.id, label: row.name }, after: { name: row.name, outcome: row.outcome, stage: row.stage, amount: row.amount, currency: row.currency, leadId: row.lead_id, accountId: row.account_id } });
      return this.view(row, await this.names(client, [row]), company);
    });
  }

  /** PATCH /v1/attribution/opportunities/:id. A WHIN-CRM one changes in WHIN-CRM; here only its account. Audited. */
  async update(company: CompanyContext, id: string, body: unknown) {
    OpportunitiesService.edit(company);
    return this.database.inTenant(company.tenantId, async (client) => {
      const before = await this.load(client, company, id);
      if (before.origin === 'crm') {
        const keys = Object.keys(objectWithOnly(body, ['name', 'leadId', 'accountId', 'amount', 'outcome', 'stage', 'openedAt']));
        if (keys.some((key) => key !== 'accountId')) throw new ApiError(409, 'opportunity_from_crm');
      }
      const value = await this.input(client, company, body, before);
      const row = (
        await client.query<OppRow>(
          `UPDATE attribution.opportunities SET brand_id = $2, lead_id = $3, contact_id = $4, account_id = $5, name = $6, outcome = $7, stage = $8, amount = $9, opened_at = $10,
                  closed_at = CASE WHEN $7 = 'open' THEN NULL WHEN outcome = 'open' THEN now() ELSE closed_at END, updated_at = now()
            WHERE id = $1 RETURNING *`,
          [id, value.brandId, value.leadId, value.contactId, value.accountId, value.name, value.outcome, value.stage, value.amount, value.openedAt],
        )
      ).rows[0]!;
      await this.audit.record(client, {
        action: 'update',
        record: { type: 'opportunity', id, label: row.name },
        before: { name: before.name, outcome: before.outcome, stage: before.stage, amount: before.amount, accountId: before.account_id, leadId: before.lead_id },
        after: { name: row.name, outcome: row.outcome, stage: row.stage, amount: row.amount, accountId: row.account_id, leadId: row.lead_id },
      });
      return this.view(row, await this.names(client, [row]), company);
    });
  }

  /** DELETE /v1/attribution/opportunities/:id: only one added by hand. Audited. */
  async remove(company: CompanyContext, id: string) {
    OpportunitiesService.edit(company);
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.load(client, company, id);
      if (row.origin === 'crm') throw new ApiError(409, 'opportunity_from_crm');
      await client.query(`DELETE FROM attribution.opportunities WHERE id = $1`, [id]);
      await this.audit.record(client, { action: 'delete', record: { type: 'opportunity', id, label: row.name }, before: { name: row.name, outcome: row.outcome, amount: row.amount, currency: row.currency } });
    });
  }

  /**
   * POST /v1/attribution/opportunities/sync (company-wide people with integrations:manage): reads WHIN-CRM's
   * deal stage changes after the last one read and keeps each deal's latest stage. A deal is linked to
   * its marketing lead (the id WHIN-MKT handed off) or, failing that, to the person with that CRM id
   * and their latest lead. Changes in another currency are counted as skipped. Audited (one entry).
   */
  async sync(company: CompanyContext) {
    OpportunitiesService.edit(company);
    if (!can(company, 'integrations:manage') || company.brandIds !== null) throw ApiError.forbidden();
    const connected = await this.database.inTenant(company.tenantId, (client) => this.crmConnected(client));
    if (!connected) throw new ApiError(409, 'crm_not_connected');
    const link = await this.integrations.crm(company.tenantId);
    return this.database.inTenant(company.tenantId, async (client) => {
      await client.query(`SELECT pg_advisory_xact_lock(hashtext('attribution.opportunities.sync'), hashtext(app.current_tenant_id()::text))`);
      const state = (await client.query<{ currency: string; cursor: string | null }>(
        `SELECT c.currency, (SELECT cursor FROM attribution.crm_cursor) AS cursor FROM tenant.companies c WHERE c.id = app.current_tenant_id()`,
      )).rows[0]!;
      let cursor = state.cursor;
      const counts = { read: 0, created: 0, updated: 0, skipped: 0 };
      for (let page = 0; page < SYNC_PAGES; page += 1) {
        const result = await link.listDealStageChanges(cursor, 200);
        for (const change of result.items) {
          counts.read += 1;
          const outcome = await this.applyChange(client, change, state.currency);
          counts[outcome] += 1;
        }
        cursor = result.nextCursor;
        if (!result.hasMore) break;
      }
      await client.query(
        `INSERT INTO attribution.crm_cursor (cursor, synced_at) VALUES ($1, now())
         ON CONFLICT (tenant_id) DO UPDATE SET cursor = EXCLUDED.cursor, synced_at = now()`,
        [cursor],
      );
      await this.audit.record(client, { action: 'update', record: { type: 'opportunity', id: null, label: 'WHIN-CRM' }, after: counts });
      return counts;
    });
  }

  private async applyChange(client: pg.PoolClient, change: DealStageChange, currency: string): Promise<'created' | 'updated' | 'skipped'> {
    if (!change.dealId || change.value.currency !== currency || !(OUTCOMES as readonly string[]).includes(change.outcome)) return 'skipped';
    const at = Number.isNaN(Date.parse(change.changedAt)) ? new Date() : new Date(change.changedAt);
    let lead = isUuid(change.marketingLeadId)
      ? (await client.query<{ id: string; brand_id: string; contact_id: string | null; title: string }>(`SELECT id, brand_id, contact_id, title FROM pipeline.records WHERE id = $1 AND kind = 'lead'`, [change.marketingLeadId])).rows[0]
      : undefined;
    let contactId = lead?.contact_id ?? null;
    if (!lead && change.contactId) {
      contactId = (await client.query<{ id: string }>(`SELECT id FROM contacts.contacts WHERE crm_id = $1 AND merged_into IS NULL ORDER BY created_at LIMIT 1`, [change.contactId])).rows[0]?.id ?? null;
      if (contactId) lead = (await client.query<{ id: string; brand_id: string; contact_id: string | null; title: string }>(`SELECT id, brand_id, contact_id, title FROM pipeline.records WHERE contact_id = $1 AND kind = 'lead' ORDER BY created_at DESC LIMIT 1`, [contactId])).rows[0];
    }
    const accountId = contactId ? ((await client.query<{ account_id: string }>(`SELECT account_id FROM cdp.account_members WHERE contact_id = $1`, [contactId])).rows[0]?.account_id ?? null) : null;
    const amount = Number(change.value.amount);
    const before = (await client.query<{ id: string; updated_at: Date }>(`SELECT id, updated_at FROM attribution.opportunities WHERE origin = 'crm' AND external_id = $1 FOR UPDATE`, [change.dealId])).rows[0];
    if (before) {
      await client.query(
        `UPDATE attribution.opportunities SET outcome = $2, stage = $3, amount = $4, closed_at = CASE WHEN $2 = 'open' THEN NULL ELSE $5::timestamptz END,
                lead_id = COALESCE(lead_id, $6), contact_id = COALESCE(contact_id, $7), brand_id = COALESCE(brand_id, $8), account_id = COALESCE(account_id, $9), updated_at = now()
          WHERE id = $1`,
        [before.id, change.outcome, change.toStage.slice(0, 60), Number.isFinite(amount) ? amount : 0, at, lead?.id ?? null, contactId, lead?.brand_id ?? null, accountId],
      );
      return 'updated';
    }
    await client.query(
      `INSERT INTO attribution.opportunities (brand_id, lead_id, contact_id, account_id, name, outcome, stage, amount, currency, origin, external_id, opened_at, closed_at, created_by_name)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'crm', $10, $11, CASE WHEN $6 = 'open' THEN NULL ELSE $11::timestamptz END, 'WHIN-CRM')`,
      [lead?.brand_id ?? null, lead?.id ?? null, contactId, accountId, (lead?.title || `Deal ${change.dealId}`).slice(0, 200), change.outcome, change.toStage.slice(0, 60), Number.isFinite(amount) ? amount : 0, currency, change.dealId.slice(0, 100), at],
    );
    return 'created';
  }

  /**
   * GET /v1/attribution/pipeline?from&to: opportunities opened in the range (default the last 180
   * days), by account and by campaign (sourced and influenced), in the company currency.
   */
  async pipeline(company: CompanyContext, query: Record<string, unknown>) {
    OpportunitiesService.read(company);
    const now = Date.now();
    const parse = (value: unknown, fallback: number) => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) ? Date.parse(`${value}T00:00:00Z`) : typeof value === 'string' && value ? Number.NaN : fallback);
    const to = parse(query.to, now);
    const from = parse(query.from, now - 180 * DAY_MS);
    const problems: FieldProblem[] = [];
    if (Number.isNaN(from)) problems.push({ field: 'from', code: 'field_invalid' });
    if (Number.isNaN(to)) problems.push({ field: 'to', code: 'field_invalid' });
    if (!problems.length && from > to) problems.push({ field: 'to', code: 'field_invalid' });
    if (!problems.length && to - from > 731 * DAY_MS) problems.push({ field: 'from', code: 'field_invalid' });
    if (problems.length) throw ApiError.invalidFields(problems);
    const end = new Date(typeof query.to === 'string' && query.to ? to + DAY_MS : to);
    const start = new Date(from);
    const moneyVisible = can(company, 'budget:view');
    return this.database.inTenant(company.tenantId, async (client) => {
      const currency = (await client.query<{ currency: string }>(`SELECT currency FROM tenant.companies WHERE id = app.current_tenant_id()`)).rows[0]!.currency;
      const rows = (
        await client.query<OppRow & { campaign_id: string | null }>(
          `SELECT o.*, r.campaign_id FROM attribution.opportunities o LEFT JOIN pipeline.records r ON r.id = o.lead_id
            WHERE o.opened_at >= $1 AND o.opened_at < $2 AND o.currency = $3 ORDER BY o.opened_at`,
          [start, end, currency],
        )
      ).rows.filter((row) => OpportunitiesService.visible(company, row));
      type Sum = { count: number; open: number; won: number; lost: number; openAmount: number; wonAmount: number };
      const blank = (): Sum => ({ count: 0, open: 0, won: 0, lost: 0, openAmount: 0, wonAmount: 0 });
      const add = (sum: Sum, row: OppRow) => {
        const amount = Number(row.amount);
        sum.count += 1;
        sum[row.outcome] += 1;
        if (row.outcome === 'open') sum.openAmount += amount;
        if (row.outcome === 'won') sum.wonAmount += amount;
      };
      const out = (sum: Sum) => ({ ...sum, openAmount: moneyVisible ? money(sum.openAmount) : null, wonAmount: moneyVisible ? money(sum.wonAmount) : null, winRate: sum.won + sum.lost ? ((sum.won / (sum.won + sum.lost)) * 100).toFixed(1) : null });
      const totals = blank();
      const byAccount = new Map<string | null, Sum>();
      for (const row of rows) {
        add(totals, row);
        const sum = byAccount.get(row.account_id) ?? blank();
        add(sum, row);
        byAccount.set(row.account_id, sum);
      }
      // Influence: the people of each opportunity (its contact and its account's members).
      const accountIds = [...new Set(rows.map((row) => row.account_id).filter((id): id is string => id !== null))];
      const members = new Map<string, string[]>();
      if (accountIds.length) {
        for (const member of (await client.query<{ account_id: string; contact_id: string }>(`SELECT account_id, contact_id FROM cdp.account_members WHERE account_id = ANY($1::uuid[])`, [accountIds])).rows) {
          members.set(member.account_id, [...(members.get(member.account_id) ?? []), member.contact_id]);
        }
      }
      const peopleOf = (row: OppRow) => [...new Set([...(row.contact_id ? [row.contact_id] : []), ...(row.account_id ? (members.get(row.account_id) ?? []) : [])])];
      const allPeople = [...new Set(rows.flatMap(peopleOf))];
      const brandIds = (await client.query<{ id: string }>(`SELECT id FROM tenant.brands`)).rows.map((row) => row.id).filter((id) => mayUseBrand(company, id));
      const touches = await loadTouches(client, { contactIds: allPeople, brandIds, from: new Date(from - INFLUENCE_DAYS * DAY_MS), to: end, includeSends: false });
      const touchesOf = new Map<string, typeof touches>();
      for (const touch of touches) if (touch.contactId && touch.campaignId) touchesOf.set(touch.contactId, [...(touchesOf.get(touch.contactId) ?? []), touch]);
      const sourced = new Map<string, Sum>();
      const influenced = new Map<string, Sum>();
      for (const row of rows) {
        if (row.campaign_id) {
          const sum = sourced.get(row.campaign_id) ?? blank();
          add(sum, row);
          sourced.set(row.campaign_id, sum);
        }
        const opened = row.opened_at.getTime();
        const campaigns = new Set<string>();
        for (const person of peopleOf(row)) for (const touch of touchesOf.get(person) ?? []) if (touch.at <= opened && touch.at >= opened - INFLUENCE_DAYS * DAY_MS) campaigns.add(touch.campaignId!);
        if (row.campaign_id) campaigns.add(row.campaign_id);
        for (const campaign of campaigns) {
          const sum = influenced.get(campaign) ?? blank();
          add(sum, row);
          influenced.set(campaign, sum);
        }
      }
      const campaignIds = [...new Set([...sourced.keys(), ...influenced.keys()])];
      const campaignNames = campaignIds.length ? new Map((await client.query<{ id: string; name: string }>(`SELECT id, name FROM campaigns.campaigns WHERE id = ANY($1::uuid[])`, [campaignIds])).rows.map((row) => [row.id, row.name])) : new Map<string, string>();
      const accountNames = accountIds.length ? new Map((await client.query<{ id: string; name: string }>(`SELECT id, name FROM cdp.accounts WHERE id = ANY($1::uuid[])`, [accountIds])).rows.map((row) => [row.id, row.name])) : new Map<string, string>();
      return {
        from: start.toISOString().slice(0, 10),
        to: new Date(end.getTime() - 1).toISOString().slice(0, 10),
        currency,
        moneyVisible,
        influenceDays: INFLUENCE_DAYS,
        totals: out(totals),
        accounts: [...byAccount.entries()]
          .map(([id, sum]) => ({ accountId: id, accountName: id ? (accountNames.get(id) ?? null) : null, ...out(sum), sort: sum.wonAmount + sum.openAmount }))
          .sort((a, b) => b.sort - a.sort || b.count - a.count)
          .map(({ sort: _sort, ...item }) => item),
        campaigns: campaignIds
          .map((id) => ({ campaignId: id, campaignName: campaignNames.get(id) ?? null, sourced: out(sourced.get(id) ?? blank()), influenced: out(influenced.get(id) ?? blank()), sort: (influenced.get(id)?.wonAmount ?? 0) + (influenced.get(id)?.openAmount ?? 0) }))
          .sort((a, b) => b.sort - a.sort || b.influenced.count - a.influenced.count)
          .map(({ sort: _sort, ...item }) => item),
      };
    });
  }
}
