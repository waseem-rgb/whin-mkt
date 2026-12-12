// M28-05: what marketing costs per result, by channel (WD-405). Spend comes from the ad platforms'
// daily figures (practice ads while live ads are off) and the other actual spend entries (synced ad
// entries left out, they are the same money), in the company currency. Results come from the leads:
// leads created in the range, customers = leads won in the range, revenue = their won amounts.
//  - CPL = spend ÷ leads; CAC = spend ÷ customers; ROAS = revenue ÷ spend;
//  - payback (months) = CAC ÷ (gross margin × monthly revenue per customer), where monthly revenue
//    per customer = revenue ÷ customers ÷ months in the range; only when a gross margin is set.
// Company-wide money: analytics:view + budget:view and every brand. The gross margin is a company
// setting (company:edit, audited). The CSV export is audited.
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { csvCell } from '../../security/csv-cell.js';
import { channelOfLead } from '../analytics/touchpoints.js';
import { AuditService } from '../audit/audit.service.js';
import { objectWithOnly } from '../contacts/contact-input.js';
import { can, type CompanyContext } from '../identity/session-context.js';

const DAY_MS = 86_400_000;
const MAX_DAYS = 731;
/** Ad platforms and spend-entry channels → the lead channel they pay for (WD-405). */
export const SPEND_CHANNEL: Record<string, string> = {
  ads_google: 'paid_search',
  ads_meta: 'paid_social',
  ads_linkedin: 'paid_social',
  ads_tiktok: 'paid_social',
  email: 'email',
  whatsapp: 'whatsapp',
  sms: 'sms',
  social: 'social',
};

type Totals = { spend: number; leads: number; customers: number; revenue: number };

const money = (value: number) => value.toFixed(2);
const ratio = (top: number, bottom: number, digits = 2) => (bottom > 0 ? (top / bottom).toFixed(digits) : null);

@Injectable()
export class CostsService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  static check(company: CompanyContext): void {
    if (!can(company, 'analytics:view') || !can(company, 'budget:view') || company.brandIds !== null) throw ApiError.forbidden();
  }

  private static range(query: Record<string, unknown>, today: string) {
    const day = (value: unknown) => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) ? value : null);
    const problems: FieldProblem[] = [];
    const to = query.to === undefined || query.to === '' ? today : day(query.to);
    const from = query.from === undefined || query.from === '' ? new Date(Date.parse(`${today}T00:00:00Z`) - 89 * DAY_MS).toISOString().slice(0, 10) : day(query.from);
    if (!to) problems.push({ field: 'to', code: 'field_invalid' });
    if (!from) problems.push({ field: 'from', code: 'field_invalid' });
    if (from && to && (from > to || (Date.parse(to) - Date.parse(from)) / DAY_MS + 1 > MAX_DAYS)) problems.push({ field: 'from', code: 'field_invalid' });
    if (problems.length) throw ApiError.invalidFields(problems);
    return { from: from!, to: to! };
  }

  async build(client: pg.PoolClient, company: CompanyContext, query: Record<string, unknown>) {
    const info = (await client.query<{ currency: string; time_zone: string; today: string; margin: string | null }>(
      `SELECT c.currency, c.time_zone, (now() AT TIME ZONE c.time_zone)::date::text AS today, (SELECT gross_margin_pct::text FROM attribution.settings) AS margin
         FROM tenant.companies c WHERE c.id = app.current_tenant_id()`,
    )).rows[0]!;
    const { from, to } = CostsService.range(query, info.today);
    const tz = info.time_zone.replace(/'/g, '');
    const spend = (
      await client.query<{ channel: string; amount: string }>(
        `SELECT 'ads_' || a.platform AS channel, sum(d.spend)::text AS amount
           FROM ads.campaign_days d JOIN ads.campaigns c ON c.id = d.ad_campaign_id JOIN ads.accounts a ON a.id = c.account_id
          WHERE d.currency = $1 AND d.day BETWEEN $2::date AND $3::date GROUP BY 1
         UNION ALL
         SELECT coalesce(e.channel, 'other'), sum(e.amount)::text FROM spend.entries e
          WHERE NOT e.removed AND e.status = 'actual' AND e.ads_campaign_id IS NULL AND e.currency = $1 AND e.entry_date BETWEEN $2::date AND $3::date GROUP BY 1`,
        [info.currency, from, to],
      )
    ).rows;
    const leads = (
      await client.query<{ source: string; channel: string | null; medium: string | null; utm_source: string | null; created: boolean; won: boolean; amount: string | null }>(
        `SELECT r.source, r.channel, r.utm->>'utm_medium' AS medium, r.utm->>'utm_source' AS utm_source,
                (r.created_at AT TIME ZONE '${tz}')::date BETWEEN $2::date AND $3::date AS created,
                (r.status = 'won' AND r.closed_at IS NOT NULL AND (r.closed_at AT TIME ZONE '${tz}')::date BETWEEN $2::date AND $3::date) AS won,
                CASE WHEN r.won_currency = $1 THEN r.won_amount::text END AS amount
           FROM pipeline.records r
          WHERE r.kind = 'lead' AND ((r.created_at AT TIME ZONE '${tz}')::date BETWEEN $2::date AND $3::date
             OR (r.status = 'won' AND r.closed_at IS NOT NULL AND (r.closed_at AT TIME ZONE '${tz}')::date BETWEEN $2::date AND $3::date))`,
        [info.currency, from, to],
      )
    ).rows;
    const rows = new Map<string, Totals>();
    const row = (key: string) => {
      const found = rows.get(key) ?? { spend: 0, leads: 0, customers: 0, revenue: 0 };
      rows.set(key, found);
      return found;
    };
    for (const item of spend) row(SPEND_CHANNEL[item.channel] ?? 'other').spend += Number(item.amount);
    for (const lead of leads) {
      const target = row(channelOfLead(lead.source, lead.channel, lead.medium, lead.utm_source));
      if (lead.created) target.leads += 1;
      if (lead.won) {
        target.customers += 1;
        target.revenue += Number(lead.amount ?? 0);
      }
    }
    const months = Math.max(1, ((Date.parse(to) - Date.parse(from)) / DAY_MS + 1) / 30.4375);
    const margin = info.margin === null ? null : Number(info.margin) / 100;
    const view = (key: string, totals: Totals) => {
      const cac = totals.customers > 0 ? totals.spend / totals.customers : null;
      const monthly = totals.customers > 0 ? totals.revenue / totals.customers / months : null;
      const payback = cac !== null && monthly !== null && margin !== null && monthly * margin > 0 ? cac / (monthly * margin) : null;
      return {
        key,
        spend: money(totals.spend),
        leads: totals.leads,
        customers: totals.customers,
        revenue: money(totals.revenue),
        cpl: ratio(totals.spend, totals.leads),
        cac: cac === null ? null : money(cac),
        roas: ratio(totals.revenue, totals.spend),
        paybackMonths: payback === null ? null : payback.toFixed(1),
      };
    };
    const all = [...rows.values()].reduce((sum, item) => ({ spend: sum.spend + item.spend, leads: sum.leads + item.leads, customers: sum.customers + item.customers, revenue: sum.revenue + item.revenue }), { spend: 0, leads: 0, customers: 0, revenue: 0 });
    return {
      from,
      to,
      currency: info.currency,
      grossMarginPct: info.margin === null ? null : Number(info.margin),
      canEditMargin: can(company, 'company:edit'),
      rows: [...rows.entries()].filter(([, totals]) => totals.spend > 0 || totals.leads > 0 || totals.customers > 0).sort(([, a], [, b]) => b.spend - a.spend || b.revenue - a.revenue).map(([key, totals]) => view(key, totals)),
      total: view('total', all),
    };
  }

  /** GET /v1/attribution/costs?from&to (default the last 90 days). */
  async costs(company: CompanyContext, query: Record<string, unknown>) {
    CostsService.check(company);
    return this.database.inTenant(company.tenantId, (client) => this.build(client, company, query));
  }

  /** GET /v1/attribution/costs/export.csv: the same figures (no personal data); formula-safe; audited. */
  async costsCsv(company: CompanyContext, query: Record<string, unknown>): Promise<{ csv: string; filename: string }> {
    CostsService.check(company);
    return this.database.inTenant(company.tenantId, async (client) => {
      const report = await this.build(client, company, query);
      const header = ['channel', 'currency', 'spend', 'leads', 'customers', 'revenue', 'cost_per_lead', 'cac', 'roas', 'payback_months'];
      const lines = [header.join(','), ...[...report.rows, report.total].map((item) => [item.key, report.currency, item.spend, item.leads, item.customers, item.revenue, item.cpl ?? '', item.cac ?? '', item.roas ?? '', item.paybackMonths ?? ''].map((value) => csvCell(value)).join(','))];
      await this.audit.record(client, { action: 'export', record: { type: 'attribution_costs', id: null, label: `${report.from}..${report.to}` }, after: { from: report.from, to: report.to, rows: report.rows.length } });
      return { csv: `﻿${lines.join('\r\n')}\r\n`, filename: `marketing-costs-${report.from}-${report.to}.csv` };
    });
  }

  /** PUT /v1/attribution/settings { grossMarginPct } (company:edit): used for payback. Audited. */
  async saveSettings(company: CompanyContext, body: unknown) {
    if (!can(company, 'company:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body ?? {}, ['grossMarginPct']);
    const value = input.grossMarginPct;
    if (value === undefined || (value !== null && (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > 100 || Math.round(value * 100) !== value * 100))) throw ApiError.invalidFields([{ field: 'grossMarginPct', code: 'field_invalid' }]);
    return this.database.inTenant(company.tenantId, async (client) => {
      const before = (await client.query<{ margin: string | null }>(`SELECT gross_margin_pct::text AS margin FROM attribution.settings`)).rows[0]?.margin ?? null;
      await client.query(
        `INSERT INTO attribution.settings (gross_margin_pct, updated_by_name, updated_at) VALUES ($1, $2, now())
         ON CONFLICT (tenant_id) DO UPDATE SET gross_margin_pct = EXCLUDED.gross_margin_pct, updated_by_name = EXCLUDED.updated_by_name, updated_at = now()`,
        [value, company.userName],
      );
      await this.audit.record(client, { action: 'update', record: { type: 'attribution_settings', id: null, label: 'Gross margin' }, before: { grossMarginPct: before === null ? null : Number(before) }, after: { grossMarginPct: value } });
      return { grossMarginPct: value };
    });
  }
}
