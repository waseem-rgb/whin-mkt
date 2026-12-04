import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { AuditService } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import { GoalProgressService, type GoalScope, type SpendSource } from '../planning/goal-progress.js';
import { CHANNELS } from '../planning/plan-rules.js';
import {
  costCentreCode,
  NOT_COUNTED,
  readAmount,
  readDate,
  RECEIPT_MAX_BYTES,
  receiptType,
  SPEND_STATUSES,
  type SpendRecord,
  type SpendSourceName,
  shortest,
  sum,
  totalsOf,
  units,
  fromUnits,
} from './spend-rules.js';

/** MF-1: the key of the "Spend on removed lines" row in a plan's quarter and channel breakdowns. */
export const REMOVED_LINES = 'removed_lines';

export type CompanyInfo = { currency: string; fiscalStart: number; timeZone: string };

/** A budget line of a plan's version in force: a place spend can be tagged to. */
export type TagTarget = { planId: string; planName: string; planStatus: string; slotId: string; lineId: string; period: string; campaignName: string; channel: string; amount: string; code: string };

type SettingsRow = { source: SpendSourceName; changed_at: Date | null; refreshed_at: Date | null; refresh_status: 'never' | 'ok' | 'failed'; refresh_reason: string | null; cursors: Record<string, string | null> };

type EntryRow = {
  id: string;
  entry_date: string;
  amount: string;
  currency: string;
  original_currency: string | null;
  original_amount: string | null;
  rate_note: string | null;
  vendor: string;
  description: string;
  channel: string | null;
  plan_id: string | null;
  slot_id: string | null;
  status: 'committed' | 'actual';
  receipt_id: string | null;
  receipt_name: string | null;
  receipt_type: string | null;
  receipt_size: number | null;
  import_id: string | null;
  ads_campaign_id: string | null;
  sample: boolean;
  created_by_name: string;
  created_at: Date;
};

type FinanceRow = {
  id: string;
  kind: 'purchase_order' | 'bill' | 'card_spend';
  source_id: string;
  number: string;
  finance_status: string;
  item_date: string;
  amount: string;
  currency: string;
  vendor: string;
  cost_centre_code: string | null;
  marketing_reference: string | null;
  local_plan_id: string | null;
  local_slot_id: string | null;
  billed: string;
  pulled_at: Date;
};

const ENTRY_SELECT = `SELECT e.id, e.entry_date::text, e.amount::text, e.currency, e.original_currency, e.original_amount::text, e.rate_note, e.vendor, e.description,
  e.channel, e.plan_id, e.slot_id, e.status, e.receipt_id, r.file_name AS receipt_name, r.content_type AS receipt_type, r.size_bytes AS receipt_size,
  e.import_id, e.ads_campaign_id, e.sample, e.created_by_name, e.created_at
  FROM spend.entries e LEFT JOIN spend.receipts r ON r.id = e.receipt_id`;

const ENTRY_FIELDS = ['date', 'amount', 'originalCurrency', 'originalAmount', 'rateNote', 'vendor', 'description', 'channel', 'planId', 'slotId', 'status', 'receiptId'];

/**
 * M03-04: spend actuals behind one SpendSource per company (ADR-0002 rule 2): built-in entries
 * (entered or imported, with receipts) or the WHIN-Finance mirror (FinanceSpendService fills it).
 * Only the active source counts; the other is kept, labelled, and never added (no double counting).
 */
@Injectable()
export class SpendService implements OnModuleInit, SpendSource {
  private readonly logger = new Logger('Spend');

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(GoalProgressService) private readonly progress: GoalProgressService,
  ) {}

  onModuleInit(): void {
    // ROI and "spent vs budget" on plans now come from the company's active spend source.
    this.progress.useSpend(this);
  }

  // ------------------------------------------------------------ the SpendSource (goals ROI)

  async spent(client: pg.PoolClient, scope: GoalScope): Promise<string | null> {
    const records = await this.records(client);
    if (!records.length) return null;
    return sum(records.filter((record) => record.status === 'actual' && record.date >= scope.from && record.date <= scope.to).map((record) => record.amount));
  }

  // ------------------------------------------------------------ company, settings, targets

  async company(client: pg.PoolClient): Promise<CompanyInfo> {
    const { rows } = await client.query(`SELECT currency, fiscal_year_start_month, time_zone FROM tenant.companies`);
    if (!rows[0]) throw ApiError.notFound();
    return { currency: rows[0].currency.trim(), fiscalStart: rows[0].fiscal_year_start_month, timeZone: rows[0].time_zone };
  }

  async settings(client: pg.PoolClient): Promise<SettingsRow> {
    await client.query('INSERT INTO spend.settings DEFAULT VALUES ON CONFLICT (tenant_id) DO NOTHING');
    const { rows } = await client.query<SettingsRow>('SELECT source, changed_at, refreshed_at, refresh_status, refresh_reason, cursors FROM spend.settings');
    return rows[0]!;
  }

  async financeConnected(client: pg.PoolClient): Promise<boolean> {
    const { rows } = await client.query<{ status: string }>(`SELECT status FROM integrations.connections WHERE system = 'finance'`);
    return rows[0]?.status === 'connected';
  }

  /** Every budget line in force of every plan that is not archived. */
  async targets(client: pg.PoolClient): Promise<TagTarget[]> {
    const { rows } = await client.query(
      `SELECT p.id AS plan_id, p.name AS plan_name, p.status, l.slot_id, l.id AS line_id, l.period, l.campaign_name, l.channel, l.amount::text
         FROM planning.plans p JOIN planning.budget_lines l ON l.version_id = p.current_version_id AND NOT l.removed
        WHERE p.status <> 'archived' ORDER BY p.starts_on DESC, p.created_at DESC, l.position`,
    );
    return rows.map((row) => ({
      planId: row.plan_id,
      planName: row.plan_name,
      planStatus: row.status,
      slotId: row.slot_id,
      lineId: row.line_id,
      period: row.period,
      campaignName: row.campaign_name,
      channel: row.channel,
      amount: shortest(row.amount),
      code: costCentreCode(row.plan_id, row.slot_id),
    }));
  }

  /** MF-1: "plan:slot" of every line in force of every plan (archived too). A tag to anything else is on a removed line. */
  async slotsInForce(client: pg.PoolClient): Promise<Set<string>> {
    const { rows } = await client.query(`SELECT p.id AS plan_id, l.slot_id FROM planning.plans p JOIN planning.budget_lines l ON l.version_id = p.current_version_id AND NOT l.removed`);
    return new Set(rows.map((row) => `${row.plan_id}:${row.slot_id}`));
  }

  /** MF-1: committed/actual of the active source per slot of a plan (for the warning when a change removes a line with spend). */
  async spendBySlot(client: pg.PoolClient, planId: string): Promise<Map<string, { committed: string; actual: string }>> {
    const records = (await this.records(client)).filter((record) => record.planId === planId && record.slotId);
    const out = new Map<string, { committed: string; actual: string }>();
    for (const slotId of new Set(records.map((record) => record.slotId!))) out.set(slotId, totalsOf(records.filter((record) => record.slotId === slotId)));
    return out;
  }

  /** Cost centre code → slot, for every slot any version of any plan ever had. */
  private async codeMap(client: pg.PoolClient): Promise<Map<string, { planId: string; slotId: string; channel: string }>> {
    const { rows } = await client.query(
      `SELECT DISTINCT ON (l.slot_id) v.plan_id, l.slot_id, l.channel FROM planning.budget_lines l JOIN planning.plan_versions v ON v.id = l.version_id ORDER BY l.slot_id, v.number DESC`,
    );
    return buildCodeMap(rows.map((row) => ({ planId: row.plan_id, slotId: row.slot_id, channel: row.channel })), (code) => this.logger.warn(`Cost centre code ${code} is used by two budget line slots; the first is kept`));
  }

  // ------------------------------------------------------------ records and totals

  /** The active source's records, in the company currency. */
  async records(client: pg.PoolClient, source?: SpendSourceName): Promise<SpendRecord[]> {
    const active = source ?? (await this.settings(client)).source;
    const info = await this.company(client);
    if (active === 'builtin') {
      const { rows } = await client.query(
        `SELECT id, entry_date::text AS date, amount::text, status, plan_id, slot_id, channel FROM spend.entries WHERE NOT removed AND currency = $1`,
        [info.currency],
      );
      return rows.map((row) => ({ origin: 'entry', id: row.id, date: row.date, amount: shortest(row.amount), status: row.status, planId: row.plan_id, slotId: row.slot_id, channel: row.channel }));
    }
    const [items, codes] = await Promise.all([this.financeRows(client), this.codeMap(client)]);
    const out: SpendRecord[] = [];
    for (const item of items) {
      if (item.currency.trim() !== info.currency || NOT_COUNTED.has(item.finance_status)) continue;
      // A purchase order's committed figure is what is not billed yet (its bills count as actual).
      const amount = item.kind === 'purchase_order' ? fromUnits(units(shortest(item.amount)) - units(shortest(item.billed))) : shortest(item.amount);
      if (item.kind === 'purchase_order' && units(amount) <= 0n) continue;
      const match = this.matchOf(item, codes);
      out.push({
        origin: 'finance',
        id: item.id,
        date: item.item_date,
        amount,
        status: item.kind === 'purchase_order' ? 'committed' : 'actual',
        planId: match?.planId ?? null,
        slotId: match?.slotId ?? null,
        channel: match?.channel ?? null,
      });
    }
    return out;
  }

  private matchOf(item: FinanceRow, codes: Map<string, { planId: string; slotId: string; channel: string }>) {
    if (item.local_plan_id && item.local_slot_id) {
      const found = [...codes.values()].find((value) => value.slotId === item.local_slot_id);
      return { planId: item.local_plan_id, slotId: item.local_slot_id, channel: found?.channel ?? null };
    }
    return codes.get((item.cost_centre_code ?? '').toLowerCase()) ?? codes.get((item.marketing_reference ?? '').toLowerCase()) ?? null;
  }

  private async financeRows(client: pg.PoolClient): Promise<FinanceRow[]> {
    const skip = [...NOT_COUNTED];
    const { rows } = await client.query<FinanceRow>(
      `SELECT i.id, i.kind, i.source_id, i.number, i.finance_status, i.item_date::text, i.amount::text, i.currency, i.vendor, i.cost_centre_code, i.marketing_reference,
              i.local_plan_id, i.local_slot_id, i.pulled_at,
              CASE WHEN i.kind = 'purchase_order' THEN (SELECT coalesce(sum(b.amount), 0) FROM spend.finance_items b WHERE b.kind = 'bill' AND b.purchase_order_id = i.source_id AND b.currency = i.currency AND NOT (b.finance_status = ANY($1))) ELSE 0 END::text AS billed
         FROM spend.finance_items i ORDER BY i.item_date DESC, i.number`,
      [skip],
    );
    return rows;
  }

  /** What the page header shows on every figure: the source, when it was refreshed, and the link. */
  async sourceView(client: pg.PoolClient, company: CompanyContext) {
    const settings = await this.settings(client);
    const connected = await this.financeConnected(client);
    return {
      source: settings.source,
      financeConnected: connected,
      refreshedAt: settings.refreshed_at,
      refreshStatus: settings.refresh_status,
      refreshReason: settings.refresh_reason,
      changedAt: settings.changed_at,
      can: {
        switchSource: can(company, 'integrations:manage') && (settings.source === 'finance' || connected),
        refresh: can(company, 'budget:edit') && connected,
        edit: can(company, 'budget:edit'),
      },
    };
  }

  /**
   * M03-04: budget · committed · actual · remaining per line of a plan's version in force, per
   * quarter and per channel, from the active source; plus the company's untagged spend.
   */
  totalsByLine(planId: string, tenantId: string) {
    if (!isUuid(planId)) throw ApiError.notFound();
    return this.database.inTenant(tenantId, async (client) => {
      // CW3: an unknown plan (or another company's: row level security hides it) is a 404, not zeros.
      if (!(await client.query('SELECT 1 FROM planning.plans WHERE id = $1', [planId])).rowCount) throw ApiError.notFound();
      return this.planTotals(client, planId);
    });
  }

  async planTotals(client: pg.PoolClient, planId: string) {
    const settings = await this.settings(client);
    const info = await this.company(client);
    const records = await this.records(client, settings.source);
    const lines = (await this.targets(client)).filter((line) => line.planId === planId);
    const { rows: syncRows } = await client.query(`SELECT slot_id, status, reason, synced_at, finance_id, cost_centre_code FROM spend.finance_budgets WHERE plan_id = $1`, [planId]);
    const syncOf = new Map(syncRows.map((row) => [row.slot_id, { status: row.status, reason: row.reason, syncedAt: row.synced_at, financeId: row.finance_id }]));
    const remaining = (budget: string, totals: { committed: string; actual: string }) => fromUnits(units(budget) - units(totals.committed) - units(totals.actual));
    const byLine = lines.map((line) => {
      const totals = totalsOf(records.filter((record) => record.planId === planId && record.slotId === line.slotId));
      return { ...line, budget: line.amount, ...totals, remaining: remaining(line.amount, totals), sync: syncOf.get(line.slotId) ?? null };
    });
    const group = (key: 'period' | 'channel') =>
      [...new Set(byLine.map((line) => line[key]))].map((value) => {
        const of = byLine.filter((line) => line[key] === value);
        const totals = { committed: sum(of.map((line) => line.committed)), actual: sum(of.map((line) => line.actual)) };
        const budget = sum(of.map((line) => line.budget));
        return { key: value, budget, ...totals, remaining: remaining(budget, totals) };
      });
    const planRecords = records.filter((record) => record.planId === planId);
    const planTotals = totalsOf(planRecords);
    const budget = sum(lines.map((line) => line.amount));
    // MF-1: spend tagged to a slot no longer in the version in force (removed by a change request)
    // gets its own row in every breakdown, so lines, quarters and channels add up to the plan exactly.
    const inForce = new Set(lines.map((line) => line.slotId));
    const removedTotals = totalsOf(planRecords.filter((record) => !inForce.has(record.slotId ?? '')));
    const removedCount = planRecords.filter((record) => !inForce.has(record.slotId ?? '')).length;
    const removedLines = removedCount ? { key: REMOVED_LINES, removed: true, budget: '0', ...removedTotals, remaining: remaining('0', removedTotals), count: removedCount } : null;
    const withRemoved = <T,>(rows: T[]) => (removedLines ? [...rows, removedLines] : rows);
    return {
      planId,
      currency: info.currency,
      source: settings.source,
      refreshedAt: settings.refreshed_at,
      budget,
      ...planTotals,
      remaining: remaining(budget, planTotals),
      byLine,
      removedLines,
      byQuarter: withRemoved<{ key: string; budget: string; committed: string; actual: string; remaining: string; removed?: boolean }>(group('period')),
      byChannel: withRemoved<{ key: string; budget: string; committed: string; actual: string; remaining: string; removed?: boolean }>(group('channel')),
      untagged: totalsOf(records.filter((record) => record.planId === null)),
    };
  }

  /** GET /v1/spend/overview?planId= — the Budget & spend page. */
  overview(company: CompanyContext, planId: unknown) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows: plans } = await client.query(
        `SELECT id, name, status, starts_on::text, ends_on::text FROM planning.plans WHERE status <> 'archived' ORDER BY (status = 'approved') DESC, starts_on DESC, created_at DESC`,
      );
      const chosen = typeof planId === 'string' && plans.some((plan) => plan.id === planId) ? planId : (plans[0]?.id ?? null);
      return {
        ...(await this.sourceView(client, company)),
        currency: (await this.company(client)).currency,
        plans: plans.map((plan) => ({ id: plan.id, name: plan.name, status: plan.status, startsOn: plan.starts_on, endsOn: plan.ends_on })),
        plan: chosen ? await this.planTotals(client, chosen) : null,
        targets: await this.targets(client),
      };
    });
  }

  // ------------------------------------------------------------ built-in entries

  listEntries(company: CompanyContext, query: Record<string, unknown>) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const settings = await this.settings(client);
      const where = ['NOT e.removed'];
      const params: unknown[] = [];
      const add = (sql: string, value: unknown) => {
        params.push(value);
        where.push(sql.replace('?', `$${params.length}`));
      };
      if ((SPEND_STATUSES as readonly unknown[]).includes(query.status)) add('e.status = ?', query.status);
      if ((CHANNELS as readonly unknown[]).includes(query.channel)) add('e.channel = ?', query.channel);
      if (query.tag === 'untagged') where.push('e.plan_id IS NULL');
      if (query.tag === 'tagged') where.push('e.plan_id IS NOT NULL');
      if (isUuid(query.planId)) add('e.plan_id = ?', query.planId);
      if (typeof query.q === 'string' && query.q.trim()) add(`(e.vendor ILIKE ? OR e.description ILIKE $${params.length + 1})`, `%${query.q.trim().replace(/[\\%_]/g, '\\$&')}%`);
      const { rows } = await client.query<EntryRow>(`${ENTRY_SELECT} WHERE ${where.join(' AND ')} ORDER BY e.entry_date DESC, e.created_at DESC LIMIT 500`, params);
      const targets = await this.targets(client);
      return { counted: settings.source === 'builtin', source: settings.source, items: rows.map((row) => this.entryOut(row, targets, settings.source === 'builtin')) };
    });
  }

  private entryOut(row: EntryRow, targets: TagTarget[], counted: boolean) {
    const target = targets.find((item) => item.planId === row.plan_id && item.slotId === row.slot_id) ?? null;
    return {
      id: row.id,
      date: row.entry_date,
      amount: shortest(row.amount),
      currency: row.currency.trim(),
      original: row.original_currency ? { currency: row.original_currency.trim(), amount: row.original_amount ? shortest(row.original_amount) : null, rateNote: row.rate_note } : null,
      vendor: row.vendor,
      description: row.description,
      channel: row.channel,
      planId: row.plan_id,
      slotId: row.slot_id,
      line: target ? { planName: target.planName, campaignName: target.campaignName, channel: target.channel, period: target.period, code: target.code } : null,
      status: row.status,
      receipt: row.receipt_id ? { id: row.receipt_id, fileName: row.receipt_name, contentType: row.receipt_type, size: row.receipt_size } : null,
      imported: row.import_id !== null,
      // M13-01: spend synced from an ad platform (read only here; WD-172).
      synced: row.ads_campaign_id !== null,
      sample: row.sample,
      createdBy: row.created_by_name,
      createdAt: row.created_at,
      counted,
    };
  }

  /** Checks an entry's fields (all for a new entry; only those sent for a change). */
  async readEntry(client: pg.PoolClient, body: Record<string, unknown>, currency: string, partial: boolean, prefix = ''): Promise<{ values: Record<string, unknown>; problems: FieldProblem[] }> {
    const problems: FieldProblem[] = [];
    const values: Record<string, unknown> = {};
    const has = (field: string) => body[field] !== undefined;
    const problem = (field: string, code: FieldProblem['code']) => problems.push({ field: `${prefix}${field}`, code });
    if (!partial || has('date')) {
      const date = readDate(body.date);
      if (!date) problem('date', has('date') ? 'field_invalid' : 'field_required');
      values.entry_date = date;
    }
    if (!partial || has('amount')) {
      const amount = readAmount(body.amount, currency);
      if (!amount || units(amount) <= 0n) problem('amount', has('amount') ? 'spend_amount_invalid' : 'field_required');
      values.amount = amount;
    }
    if (!partial || has('vendor')) {
      const vendor = typeof body.vendor === 'string' ? body.vendor.trim() : '';
      if (!vendor || vendor.length > 120) problem('vendor', vendor ? 'field_invalid' : 'field_required');
      values.vendor = vendor;
    }
    if (!partial || has('description')) {
      const description = body.description === undefined || body.description === null ? '' : typeof body.description === 'string' ? body.description.trim() : null;
      if (description === null || description.length > 500) problem('description', 'field_invalid');
      values.description = description ?? '';
    }
    if (!partial || has('status')) {
      const status = body.status ?? 'actual';
      if (!(SPEND_STATUSES as readonly unknown[]).includes(status)) problem('status', 'invalid_choice');
      values.status = status;
    }
    if (!partial || has('channel')) {
      const channel = body.channel === '' || body.channel === undefined ? null : body.channel;
      if (channel !== null && !(CHANNELS as readonly unknown[]).includes(channel)) problem('channel', 'invalid_choice');
      values.channel = channel;
    }
    if (!partial || has('originalCurrency') || has('originalAmount') || has('rateNote')) {
      const original = body.originalCurrency === '' || body.originalCurrency === undefined ? null : body.originalCurrency;
      if (original !== null && (typeof original !== 'string' || !/^[A-Z]{3}$/.test(original))) problem('originalCurrency', 'field_invalid');
      let originalAmount: string | null = null;
      if (original !== null && typeof original === 'string' && /^[A-Z]{3}$/.test(original) && body.originalAmount !== undefined && body.originalAmount !== '' && body.originalAmount !== null) {
        originalAmount = readAmount(body.originalAmount, original);
        if (!originalAmount || units(originalAmount) <= 0n) problem('originalAmount', 'spend_amount_invalid');
      }
      const rateNote = typeof body.rateNote === 'string' ? body.rateNote.trim() : '';
      if (rateNote.length > 120) problem('rateNote', 'field_invalid');
      values.original_currency = original;
      values.original_amount = original ? originalAmount : null;
      values.rate_note = original && rateNote ? rateNote : null;
    }
    if (!partial || has('planId') || has('slotId')) {
      const tag = await this.readTag(client, body.planId ?? null, body.slotId ?? null);
      if (tag === 'invalid') problem('slotId', 'invalid_choice');
      values.plan_id = tag === 'invalid' ? null : (tag?.planId ?? null);
      values.slot_id = tag === 'invalid' ? null : (tag?.slotId ?? null);
    }
    if (!partial || has('receiptId')) {
      const receiptId = body.receiptId ?? null;
      if (receiptId !== null) {
        const found = isUuid(receiptId) ? (await client.query('SELECT 1 FROM spend.receipts WHERE id = $1', [receiptId])).rowCount : 0;
        if (!found) problem('receiptId', 'invalid_choice');
      }
      values.receipt_id = receiptId;
    }
    return { values, problems };
  }

  /** A tag must be a line in force of a plan of this company; null/null = untagged. */
  async readTag(client: pg.PoolClient, planId: unknown, slotId: unknown): Promise<{ planId: string; slotId: string } | null | 'invalid'> {
    if (planId === null && slotId === null) return null;
    if (!isUuid(planId) || !isUuid(slotId)) return 'invalid';
    const targets = await this.targets(client);
    return targets.some((target) => target.planId === planId && target.slotId === slotId) ? { planId, slotId } : 'invalid';
  }

  createEntry(company: CompanyContext, body: unknown) {
    const input = objectWithOnly(body, ENTRY_FIELDS);
    return this.database.inTenant(company.tenantId, async (client) => {
      const info = await this.company(client);
      const { values, problems } = await this.readEntry(client, input, info.currency, false);
      if (problems.length) throw ApiError.invalidFields(problems);
      const id = await this.insertEntry(client, company, { ...values, currency: info.currency }, null);
      await this.audit.record(client, { action: 'create', record: { type: 'spend_entry', id, label: String(values.vendor) }, after: auditOf(values, info.currency) });
      return this.entryById(client, id);
    });
  }

  async insertEntry(client: pg.PoolClient, company: CompanyContext, values: Record<string, unknown>, importId: string | null): Promise<string> {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO spend.entries (entry_date, amount, currency, original_currency, original_amount, rate_note, vendor, description, channel, plan_id, slot_id, status, receipt_id, import_id, created_by, created_by_name, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $15) RETURNING id`,
      [
        values.entry_date,
        values.amount,
        values.currency,
        values.original_currency ?? null,
        values.original_amount ?? null,
        values.rate_note ?? null,
        values.vendor,
        values.description ?? '',
        values.channel ?? null,
        values.plan_id ?? null,
        values.slot_id ?? null,
        values.status ?? 'actual',
        values.receipt_id ?? null,
        importId,
        company.userId,
        company.userName.slice(0, 200),
      ],
    );
    return rows[0]!.id;
  }

  updateEntry(company: CompanyContext, id: string, body: unknown) {
    const input = objectWithOnly(body, ENTRY_FIELDS);
    return this.database.inTenant(company.tenantId, async (client) => {
      const current = await this.lockEntry(client, id);
      const info = await this.company(client);
      const { values, problems } = await this.readEntry(client, input, info.currency, true);
      if (problems.length) throw ApiError.invalidFields(problems);
      const columns = Object.keys(values);
      if (!columns.length) return this.entryById(client, id);
      const sets = columns.map((column, index) => `${column} = $${index + 2}`);
      await client.query(`UPDATE spend.entries SET ${sets.join(', ')}, updated_by = $${columns.length + 2}, updated_at = now() WHERE id = $1`, [id, ...columns.map((column) => values[column]), company.userId]);
      const before = Object.fromEntries(columns.map((column) => [column, (current as Record<string, unknown>)[column] ?? null]));
      await this.audit.record(client, { action: 'update', record: { type: 'spend_entry', id, label: current.vendor }, before: auditOf(before, info.currency), after: auditOf(values, info.currency) });
      return this.entryById(client, id);
    });
  }

  /** Removes an entry (kept, marked removed: nothing is deleted). */
  removeEntry(company: CompanyContext, id: string) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const current = await this.lockEntry(client, id);
      await client.query('UPDATE spend.entries SET removed = true, updated_by = $2, updated_at = now() WHERE id = $1', [id, company.userId]);
      await this.audit.record(client, { action: 'delete', record: { type: 'spend_entry', id, label: current.vendor }, before: { amount: shortest(current.amount), entry_date: current.entry_date } });
      return { id, removed: true };
    });
  }

  private async lockEntry(client: pg.PoolClient, id: string) {
    if (!isUuid(id)) throw ApiError.notFound();
    const { rows } = await client.query(
      `SELECT id, entry_date::text, amount::text, vendor, description, channel, plan_id, slot_id, status, receipt_id, original_currency, original_amount::text, rate_note, ads_campaign_id
         FROM spend.entries WHERE id = $1 AND NOT removed FOR UPDATE`,
      [id],
    );
    if (!rows[0]) throw ApiError.notFound();
    // M13-01 (WD-172): synced ad spend follows the platform; it is changed only by the next sync.
    if (rows[0].ads_campaign_id) throw new ApiError(409, 'spend_entry_synced');
    delete rows[0].ads_campaign_id;
    return rows[0];
  }

  private async entryById(client: pg.PoolClient, id: string) {
    const settings = await this.settings(client);
    const { rows } = await client.query<EntryRow>(`${ENTRY_SELECT} WHERE e.id = $1`, [id]);
    return this.entryOut(rows[0]!, await this.targets(client), settings.source === 'builtin');
  }

  // ------------------------------------------------------------ receipts

  /** { fileName, content: base64 } → a stored receipt (PDF, JPG or PNG, at most 5 MB). */
  uploadReceipt(company: CompanyContext, body: unknown) {
    const input = objectWithOnly(body, ['fileName', 'content']);
    const fileName = typeof input.fileName === 'string' ? input.fileName.trim().split(/[\\/]/).pop()!.slice(0, 255) : '';
    if (!fileName) throw ApiError.invalidFields([{ field: 'fileName', code: 'field_required' }]);
    if (typeof input.content !== 'string' || !input.content) throw ApiError.invalidFields([{ field: 'content', code: 'field_required' }]);
    if (input.content.length > Math.ceil((RECEIPT_MAX_BYTES * 4) / 3) + 4) throw new ApiError(400, 'spend_receipt_too_large');
    const data = Buffer.from(input.content, 'base64');
    if (data.length > RECEIPT_MAX_BYTES) throw new ApiError(400, 'spend_receipt_too_large');
    const type = receiptType(data);
    if (!type) throw new ApiError(400, 'spend_receipt_type');
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<{ id: string }>(
        'INSERT INTO spend.receipts (file_name, content_type, size_bytes, data, created_by) VALUES ($1, $2, $3, $4, $5) RETURNING id',
        [fileName, type, data.length, data, company.userId],
      );
      return { id: rows[0]!.id, fileName, contentType: type, size: data.length };
    });
  }

  receipt(company: CompanyContext, id: string) {
    if (!isUuid(id)) throw ApiError.notFound();
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<{ file_name: string; content_type: string; data: Buffer }>('SELECT file_name, content_type, data FROM spend.receipts WHERE id = $1', [id]);
      if (!rows[0]) throw ApiError.notFound();
      return { fileName: rows[0].file_name, contentType: rows[0].content_type, data: rows[0].data };
    });
  }

  // ------------------------------------------------------------ untagged and tagging

  /**
   * The active source's spend with no budget line in force: untagged built-in entries or Finance
   * items, and (MF-1) those tagged to a line a change request removed (`removedLine: true`), so
   * they can be tagged again.
   */
  untagged(company: CompanyContext) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const settings = await this.settings(client);
      const info = await this.company(client);
      const inForce = await this.slotsInForce(client);
      const onRemoved = (planId: string | null, slotId: string | null) => planId !== null && !inForce.has(`${planId}:${slotId}`);
      if (settings.source === 'builtin') {
        const { rows } = await client.query<EntryRow>(
          `${ENTRY_SELECT} WHERE NOT e.removed AND (e.plan_id IS NULL OR NOT EXISTS (
             SELECT 1 FROM planning.plans p JOIN planning.budget_lines l ON l.version_id = p.current_version_id AND NOT l.removed WHERE p.id = e.plan_id AND l.slot_id = e.slot_id))
           ORDER BY e.entry_date DESC LIMIT 500`,
        );
        return {
          source: settings.source,
          items: rows.map((row) => ({
            origin: 'entry' as const,
            id: row.id,
            date: row.entry_date,
            amount: shortest(row.amount),
            currency: row.currency.trim(),
            vendor: row.vendor,
            reference: row.description,
            kind: 'entry',
            status: row.status,
            financeStatus: null,
            costCentreCode: null,
            removedLine: onRemoved(row.plan_id, row.slot_id),
          })),
        };
      }
      const records = await this.records(client, 'finance');
      const removedIds = new Set(records.filter((record) => onRemoved(record.planId, record.slotId)).map((record) => record.id));
      const untaggedAmounts = new Map(records.filter((record) => record.planId === null || removedIds.has(record.id)).map((record) => [record.id, record.amount]));
      const rows = (await this.financeRows(client)).filter((row) => untaggedAmounts.has(row.id));
      return {
        source: settings.source,
        items: rows.map((row) => ({
          origin: 'finance' as const,
          id: row.id,
          date: row.item_date,
          amount: untaggedAmounts.get(row.id)!,
          currency: row.currency.trim() || info.currency,
          vendor: row.vendor,
          reference: row.number,
          kind: row.kind,
          status: row.kind === 'purchase_order' ? 'committed' : 'actual',
          financeStatus: row.finance_status,
          costCentreCode: row.cost_centre_code,
          removedLine: removedIds.has(row.id),
        })),
      };
    });
  }

  /** { origin: entry|finance, id, planId, slotId } (null/null = untag). Finance tags are kept here only. */
  tag(company: CompanyContext, body: unknown) {
    const input = objectWithOnly(body, ['origin', 'id', 'planId', 'slotId']);
    if (input.origin !== 'entry' && input.origin !== 'finance') throw ApiError.invalidFields([{ field: 'origin', code: 'invalid_choice' }]);
    if (!isUuid(input.id)) throw ApiError.notFound();
    return this.database.inTenant(company.tenantId, async (client) => {
      const tag = await this.readTag(client, input.planId ?? null, input.slotId ?? null);
      if (tag === 'invalid') throw ApiError.invalidFields([{ field: 'slotId', code: 'invalid_choice' }]);
      const table = input.origin === 'entry' ? 'spend.entries' : 'spend.finance_items';
      const [planColumn, slotColumn] = input.origin === 'entry' ? ['plan_id', 'slot_id'] : ['local_plan_id', 'local_slot_id'];
      const { rows } = await client.query(`SELECT ${planColumn} AS plan_id, ${slotColumn} AS slot_id, ${input.origin === 'entry' ? 'vendor' : `number || ' · ' || vendor`} AS label FROM ${table} WHERE id = $1 FOR UPDATE`, [input.id]);
      if (!rows[0]) throw ApiError.notFound();
      const extra = input.origin === 'finance' ? ', tagged_by = $4, tagged_at = now()' : ', updated_by = $4, updated_at = now()';
      await client.query(`UPDATE ${table} SET ${planColumn} = $2, ${slotColumn} = $3${extra} WHERE id = $1`, [input.id, tag?.planId ?? null, tag?.slotId ?? null, company.userId]);
      await this.audit.record(client, {
        action: 'update',
        record: { type: input.origin === 'entry' ? 'spend_entry' : 'finance_spend', id: input.id as string, label: rows[0].label },
        before: { planId: rows[0].plan_id, slotId: rows[0].slot_id },
        after: { planId: tag?.planId ?? null, slotId: tag?.slotId ?? null },
      });
      return { id: input.id, planId: tag?.planId ?? null, slotId: tag?.slotId ?? null };
    });
  }

  // ------------------------------------------------------------ the source

  /** { source: builtin|finance } — integrations:manage (Owner and Marketing manager); Finance needs a Connected link. Audited. */
  setSource(company: CompanyContext, body: unknown) {
    const input = objectWithOnly(body, ['source']);
    if (input.source !== 'builtin' && input.source !== 'finance') throw ApiError.invalidFields([{ field: 'source', code: 'invalid_choice' }]);
    const to = input.source;
    return this.database.inTenant(company.tenantId, async (client) => {
      const settings = await this.settings(client);
      if (to === 'finance' && !(await this.financeConnected(client))) throw new ApiError(409, 'spend_finance_not_connected');
      if (settings.source !== to) {
        await client.query('UPDATE spend.settings SET source = $1, changed_at = now(), changed_by = $2', [to, company.userId]);
        await this.audit.record(client, { action: 'update', record: { type: 'spend_source', id: company.tenantId, label: 'Spend source' }, before: { source: settings.source }, after: { source: to } });
      }
      return this.sourceView(client, company);
    });
  }
}

function auditOf(values: Record<string, unknown>, currency: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(values)) {
    if (key === 'currency') continue;
    out[key] = key === 'amount' && typeof value === 'string' ? `${currency} ${shortest(value)}` : value;
  }
  return out;
}

/**
 * CW2: cost centre code → slot. Two slots with the same code (should not happen: new slots get a
 * unique code in the database) never overwrite each other silently: the first is kept and the
 * clash is reported.
 */
export function buildCodeMap<T extends { planId: string; slotId: string }>(slots: readonly T[], onClash: (code: string) => void = () => undefined): Map<string, T> {
  const out = new Map<string, T>();
  for (const slot of slots) {
    const code = costCentreCode(slot.planId, slot.slotId);
    const first = out.get(code);
    if (first) {
      if (first.slotId !== slot.slotId) onClash(code);
      continue;
    }
    out.set(code, slot);
  }
  return out;
}
