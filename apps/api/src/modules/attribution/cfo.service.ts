// M28-07: the one-click CFO report (WD-407). One page a finance head can read: what marketing spent,
// what it brought back, and how sure we are, for a period.
//  - Spend, leads, customers, CAC, ROAS and payback per channel come from the cost report (M28-05).
//  - Revenue: WHIN-Finance's paid invoices in the period when the Finance link is on (the share that
//    came from marketing = invoices tied to a lead or to a lead's email); otherwise WHIN-MKT's own
//    revenue: won deal amounts + purchases (net of refunds, offline uploads included) in the company
//    currency, a purchase that is the same sale as a won deal counted once (WD-407), and the report
//    says so (revenueNote). Finance down → MKT revenue + a note; more invoices than read → a note.
//  - Proof: the latest mix model (M28-02) channel ROI with its interval, and lift tests (M28-03)
//    that ended in the period with their verdict.
// Saving keeps a frozen copy (a snapshot) so the figures the CFO saw can be opened again and
// exported later; saving, exporting and deleting are audited. Company-wide money only
// (analytics:view + budget:view, every brand); saving and deleting need plan:edit.
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { csvCell } from '../../security/csv-cell.js';
import { AuditService } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import type { Invoice } from '../integrations/link-types.js';
import { IntegrationsService } from '../integrations/integrations.service.js';
import { CostsService } from './costs.service.js';
import { LiftService } from './lift.service.js';
import type { MmmResult } from './mmm-rules.js';

const MAX_LIFT = 10;
/** Finance invoices read per report: at most this many pages of 100 (WD-407). */
export const MAX_INVOICE_PAGES = 20;
/** A purchase of a won deal's person, of the same amount, this close to the deal's close is the same sale (WD-407). */
export const SAME_SALE_DAYS = 30;
const PAID = ['paid', 'partly_paid'];

type CostsReport = Awaited<ReturnType<CostsService['build']>>;
type LiftLine = { id: string; name: string; kind: 'audience' | 'geo'; endedAt: string; verdict: string; relative: { estimate: number; low: number; high: number } | null };
export type CfoReport = {
  from: string;
  to: string;
  currency: string;
  revenueSource: 'finance' | 'mkt';
  /**
   * null, 'mkt_revenue' (no Finance link: won deals and purchases), 'finance_unavailable' (Finance did
   * not answer) or 'finance_partial' (Finance had more invoices than one report reads).
   */
  revenueNote: 'mkt_revenue' | 'finance_unavailable' | 'finance_partial' | null;
  /** WHIN-MKT's own revenue in parts (when it is the revenue shown); missing in older saved copies. */
  mktRevenue?: { wonDeals: string; purchases: string } | null;
  headline: { spend: string; revenue: string; totalRevenue: string | null; marketingShare: string | null; roas: string | null; leads: number; customers: number; cac: string | null; paybackMonths: string | null; grossMarginPct: number | null };
  channels: CostsReport['rows'];
  mmm: { finishedAt: string; source: string; weeks: number; channels: { key: string; roi: { mean: number; low: number; high: number } | null; share: number }[] } | null;
  lift: LiftLine[];
  generatedAt: string;
};

const units = (text: string) => Number(text);

@Injectable()
export class CfoService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(CostsService) private readonly costs: CostsService,
    @Inject(LiftService) private readonly lifts: LiftService,
    @Inject(IntegrationsService) private readonly integrations: IntegrationsService,
  ) {}

  /**
   * Finance's invoices, at most MAX_INVOICE_PAGES pages. Pages come in the order invoices changed (not
   * by date), so a page past the period cannot end the reading early; `partial` says more were left.
   */
  private async invoices(tenantId: string): Promise<{ items: Invoice[]; partial: boolean }> {
    const link = await this.integrations.finance(tenantId);
    const out: Invoice[] = [];
    let since: string | null = null;
    for (let page = 0; page < MAX_INVOICE_PAGES; page++) {
      const result = await link.listInvoices(since, 100);
      out.push(...result.items);
      if (!result.hasMore) return { items: out, partial: false };
      since = result.nextCursor;
    }
    return { items: out, partial: true };
  }

  /**
   * WHIN-MKT's own revenue for the period (WD-407): won deal amounts (closed in the period) plus
   * purchases less refunds (every source, offline uploads included), in the company currency. A
   * purchase by a won deal's person of the same amount within SAME_SALE_DAYS of the close is the
   * same sale and is counted once (as the deal).
   */
  private async mktRevenue(client: pg.PoolClient, from: string, to: string): Promise<{ wonDeals: number; purchases: number }> {
    const row = (
      await client.query<{ won: string; purchases: string }>(
        `WITH company AS (SELECT currency, time_zone FROM tenant.companies WHERE id = app.current_tenant_id()),
              won AS (
                SELECT r.contact_id, r.won_amount AS amount, r.closed_at FROM pipeline.records r, company
                 WHERE r.kind = 'lead' AND r.status = 'won' AND r.closed_at IS NOT NULL AND r.won_currency = company.currency AND r.won_amount IS NOT NULL
                   AND (r.closed_at AT TIME ZONE company.time_zone)::date BETWEEN $1::date AND $2::date)
         SELECT (SELECT coalesce(sum(amount), 0) FROM won)::text AS won,
                (SELECT coalesce(sum(CASE WHEN e.type = 'purchase' THEN e.amount ELSE -e.amount END), 0) FROM contacts.events e, company
                  WHERE e.type IN ('purchase', 'purchase_refunded') AND e.currency = company.currency AND e.amount IS NOT NULL
                    AND (e.occurred_at AT TIME ZONE company.time_zone)::date BETWEEN $1::date AND $2::date
                    AND NOT (e.type = 'purchase' AND EXISTS (
                      SELECT 1 FROM won w WHERE w.contact_id = e.contact_id AND w.amount = e.amount AND abs(extract(epoch FROM e.occurred_at - w.closed_at)) <= ${SAME_SALE_DAYS} * 86400)))::text AS purchases`,
        [from, to],
      )
    ).rows[0]!;
    return { wonDeals: Number(row.won), purchases: Number(row.purchases) };
  }

  /** The report for a period, built now (not saved). */
  private async build(company: CompanyContext, query: Record<string, unknown>): Promise<CfoReport> {
    CostsService.check(company);
    const base = await this.database.inTenant(company.tenantId, async (client) => {
      const costs = await this.costs.build(client, company, { from: query.from, to: query.to });
      const finance = (await client.query<{ status: string }>(`SELECT status FROM integrations.connections WHERE system = 'finance'`)).rows[0]?.status === 'connected';
      const emails = finance
        ? (await client.query<{ id: string; email: string | null }>(`SELECT r.id, lower(c.email) AS email FROM pipeline.records r LEFT JOIN contacts.contacts c ON c.id = r.contact_id WHERE r.kind = 'lead'`)).rows
        : [];
      const mmm = (
        await client.query<{ finished_at: Date; source: string; weeks: number; result: MmmResult }>(
          `SELECT finished_at, source, weeks, result FROM attribution.mmm_runs WHERE status = 'done' AND result IS NOT NULL ORDER BY (source = 'company') DESC, finished_at DESC LIMIT 1`,
        )
      ).rows[0];
      const tz = (await client.query<{ tz: string }>(`SELECT time_zone AS tz FROM tenant.companies WHERE id = app.current_tenant_id()`)).rows[0]!.tz.replace(/'/g, '');
      const ended = (
        await client.query<{ id: string }>(
          `SELECT id FROM attribution.lift_tests WHERE ended_at IS NOT NULL AND (ended_at AT TIME ZONE '${tz}')::date BETWEEN $1::date AND $2::date ORDER BY ended_at DESC LIMIT ${MAX_LIFT}`,
          [costs.from, costs.to],
        )
      ).rows;
      const own = finance ? null : await this.mktRevenue(client, costs.from, costs.to);
      return { costs, finance, emails, mmm, ended, own };
    });
    const { costs } = base;
    // Revenue: Finance's paid invoices when the link is on, else WHIN-MKT's won deals and purchases.
    let revenueSource: CfoReport['revenueSource'] = 'mkt';
    let revenueNote: CfoReport['revenueNote'] = base.finance ? null : 'mkt_revenue';
    let own = base.own;
    let totalRevenue: number | null = null;
    let revenue = 0;
    if (base.finance) {
      try {
        const read = await this.invoices(company.tenantId);
        if (read.partial) revenueNote = 'finance_partial';
        const invoices = read.items.filter((invoice) => PAID.includes(invoice.status) && invoice.total.currency === costs.currency && invoice.date >= costs.from && invoice.date <= costs.to);
        const leadIds = new Set(base.emails.map((row) => `lead:${row.id}`));
        const leadEmails = new Set(base.emails.map((row) => row.email).filter((email): email is string => !!email));
        const paid = (invoice: Invoice) => units(invoice.total.amount) - units(invoice.amountDue.amount);
        totalRevenue = invoices.reduce((sum, invoice) => sum + paid(invoice), 0);
        revenue = invoices.filter((invoice) => (invoice.marketingReference && leadIds.has(invoice.marketingReference)) || (invoice.contactEmail && leadEmails.has(invoice.contactEmail.toLowerCase()))).reduce((sum, invoice) => sum + paid(invoice), 0);
        revenueSource = 'finance';
      } catch {
        revenueNote = 'finance_unavailable';
        own = await this.database.inTenant(company.tenantId, (client) => this.mktRevenue(client, costs.from, costs.to));
      }
    }
    if (own) revenue = own.wonDeals + own.purchases;
    const spend = units(costs.total.spend);
    const lift: LiftLine[] = [];
    for (const { id } of base.ended) {
      const result = await this.lifts.results(company, id);
      if (result.status !== 'measured') continue;
      const figures = 'audience' in result ? result.audience : 'geo' in result ? result.geo : undefined;
      if (!figures) continue;
      lift.push({ id, name: result.test.name, kind: result.test.kind, endedAt: result.to, verdict: figures.verdict, relative: figures.relative });
    }
    return {
      from: costs.from,
      to: costs.to,
      currency: costs.currency,
      revenueSource,
      revenueNote,
      mktRevenue: own ? { wonDeals: own.wonDeals.toFixed(2), purchases: own.purchases.toFixed(2) } : null,
      headline: {
        spend: costs.total.spend,
        revenue: revenue.toFixed(2),
        totalRevenue: totalRevenue === null ? null : totalRevenue.toFixed(2),
        marketingShare: totalRevenue ? ((revenue / totalRevenue) * 100).toFixed(1) : null,
        roas: spend > 0 ? (revenue / spend).toFixed(2) : null,
        leads: costs.total.leads,
        customers: costs.total.customers,
        cac: costs.total.cac,
        paybackMonths: costs.total.paybackMonths,
        grossMarginPct: costs.grossMarginPct,
      },
      channels: costs.rows,
      mmm: base.mmm
        ? { finishedAt: base.mmm.finished_at.toISOString(), source: base.mmm.source, weeks: base.mmm.weeks, channels: base.mmm.result.channels.map((channel) => ({ key: channel.key, roi: channel.roi, share: channel.share })) }
        : null,
      lift,
      generatedAt: new Date().toISOString(),
    };
  }

  /** GET /v1/attribution/cfo?from&to: the report built now, and the saved copies. */
  async preview(company: CompanyContext, query: Record<string, unknown>) {
    const report = await this.build(company, query);
    const saved = await this.database.inTenant(company.tenantId, async (client) => (await client.query(`SELECT id, title, period_from::text AS "from", period_to::text AS "to", revenue_source AS "revenueSource", created_by_name AS "createdBy", created_at AS "createdAt" FROM attribution.cfo_reports ORDER BY created_at DESC LIMIT 50`)).rows);
    return { report, saved: saved.map((row) => ({ ...row, createdAt: (row.createdAt as Date).toISOString() })), canSave: can(company, 'plan:edit') };
  }

  /** POST /v1/attribution/cfo/reports { from, to, title }: build and keep a frozen copy. Audited. */
  async save(company: CompanyContext, body: unknown) {
    if (!can(company, 'plan:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body ?? {}, ['from', 'to', 'title']);
    const title = typeof input.title === 'string' ? input.title.trim() : '';
    if (!title || title.length > 200) throw ApiError.invalidFields([{ field: 'title', code: title ? 'field_too_long' : 'field_required' }]);
    const report = await this.build(company, { from: input.from, to: input.to });
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = (
        await client.query<{ id: string; created_at: Date }>(
          `INSERT INTO attribution.cfo_reports (title, period_from, period_to, revenue_source, report, created_by, created_by_name) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, created_at`,
          [title, report.from, report.to, report.revenueSource, JSON.stringify(report), company.userId, company.userName],
        )
      ).rows[0]!;
      await this.audit.record(client, { action: 'create', record: { type: 'cfo_report', id: row.id, label: title }, after: { from: report.from, to: report.to, revenueSource: report.revenueSource, spend: report.headline.spend, revenue: report.headline.revenue } });
      return { id: row.id, title, from: report.from, to: report.to, revenueSource: report.revenueSource, createdBy: company.userName, createdAt: row.created_at.toISOString(), report };
    });
  }

  private async load(client: pg.PoolClient, id: string) {
    if (!isUuid(id)) throw ApiError.notFound();
    const row = (await client.query<{ id: string; title: string; report: CfoReport; created_by_name: string; created_at: Date }>(`SELECT id, title, report, created_by_name, created_at FROM attribution.cfo_reports WHERE id = $1`, [id])).rows[0];
    if (!row) throw ApiError.notFound();
    return row;
  }

  /** GET /v1/attribution/cfo/reports/:id: a saved copy, as it was. */
  async get(company: CompanyContext, id: string) {
    CostsService.check(company);
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.load(client, id);
      return { id: row.id, title: row.title, createdBy: row.created_by_name, createdAt: row.created_at.toISOString(), report: row.report, canDelete: can(company, 'plan:edit') };
    });
  }

  /** GET /v1/attribution/cfo/export.csv?from&to or ?reportId: the report as CSV (formula-safe). Audited. */
  async exportCsv(company: CompanyContext, query: Record<string, unknown>): Promise<{ csv: string; filename: string }> {
    CostsService.check(company);
    let title = 'CFO report';
    let report: CfoReport;
    let savedId: string | null = null;
    if (typeof query.reportId === 'string' && query.reportId) {
      const row = await this.database.inTenant(company.tenantId, (client) => this.load(client, query.reportId as string));
      ({ report, title } = row);
      savedId = row.id;
    } else report = await this.build(company, query);
    const lines: string[] = [];
    const line = (cells: (string | number | null)[]) => lines.push(cells.map((cell) => csvCell(cell ?? '')).join(','));
    const head = report.headline;
    line(['report', title]);
    line(['period', `${report.from}..${report.to}`]);
    line(['currency', report.currency]);
    line(['revenue_source', report.revenueSource]);
    if (report.revenueNote) line(['note', report.revenueNote]);
    line(['marketing_spend', head.spend]);
    line(['marketing_revenue', head.revenue]);
    if (report.mktRevenue) {
      line(['won_deals', report.mktRevenue.wonDeals]);
      line(['purchases_net', report.mktRevenue.purchases]);
    }
    if (head.totalRevenue !== null) line(['total_revenue', head.totalRevenue]);
    if (head.marketingShare !== null) line(['marketing_share_percent', head.marketingShare]);
    line(['roas', head.roas]);
    line(['leads', head.leads]);
    line(['customers', head.customers]);
    line(['cac', head.cac]);
    line(['payback_months', head.paybackMonths]);
    line(['gross_margin_percent', head.grossMarginPct]);
    lines.push('');
    line(['channel', 'spend', 'leads', 'customers', 'revenue_mkt', 'cost_per_lead', 'cac', 'roas', 'payback_months']);
    for (const item of report.channels) line([item.key, item.spend, item.leads, item.customers, item.revenue, item.cpl, item.cac, item.roas, item.paybackMonths]);
    if (report.mmm) {
      lines.push('');
      line(['mix_model_channel', 'roi_mean', 'roi_low_90', 'roi_high_90', 'share_percent']);
      for (const item of report.mmm.channels) line([item.key, item.roi?.mean.toFixed(2) ?? null, item.roi?.low.toFixed(2) ?? null, item.roi?.high.toFixed(2) ?? null, (item.share * 100).toFixed(1)]);
    }
    if (report.lift.length) {
      lines.push('');
      line(['lift_test', 'kind', 'ended', 'verdict', 'lift_percent', 'low_percent', 'high_percent']);
      for (const item of report.lift) line([item.name, item.kind, item.endedAt.slice(0, 10), item.verdict, item.relative ? (item.relative.estimate * 100).toFixed(1) : null, item.relative ? (item.relative.low * 100).toFixed(1) : null, item.relative ? (item.relative.high * 100).toFixed(1) : null]);
    }
    await this.database.inTenant(company.tenantId, (client) => this.audit.record(client, { action: 'export', record: { type: 'cfo_report', id: savedId, label: title }, after: { from: report.from, to: report.to, revenueSource: report.revenueSource } }));
    return { csv: `﻿${lines.join('\r\n')}\r\n`, filename: `cfo-report-${report.from}-${report.to}.csv` };
  }

  /** DELETE /v1/attribution/cfo/reports/:id (plan:edit). Audited. */
  async remove(company: CompanyContext, id: string) {
    if (!can(company, 'plan:edit')) throw ApiError.forbidden();
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.load(client, id);
      // The copies hold company-wide money: a person limited to some brands cannot remove them.
      if (company.brandIds !== null) throw ApiError.forbidden();
      await client.query(`DELETE FROM attribution.cfo_reports WHERE id = $1`, [id]);
      await this.audit.record(client, { action: 'delete', record: { type: 'cfo_report', id, label: row.title }, before: { title: row.title, from: row.report.from, to: row.report.to } });
    });
  }
}
