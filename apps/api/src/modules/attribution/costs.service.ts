// M28-05: what marketing costs per result (WD-405), by channel, by ad platform and by ad campaign.
// Spend comes from the ad platforms' daily figures (practice ads while live ads are off; source "ad
// sync") and the other actual spend entries (source "entered"; synced ad entries left out, they are
// the same money), in the company currency. Results come from the leads: leads created in the range,
// customers = leads won in the range, revenue = their won amounts.
//  - CPL = spend ÷ leads; CAC = spend ÷ customers; ROAS = revenue ÷ spend; a figure that cannot be
//    worked out is null with a reason (no spend, no leads, no customers, no revenue);
//  - payback (months) = CAC ÷ (gross margin × average monthly revenue per new customer), where a new
//    customer's won amount is taken as 12 months of revenue (so the length of the range does not
//    change it); without a gross margin the revenue itself is used and the report says so.
//  - A brand narrows everything: its leads, its ad accounts and the entered spend tied to one of
//    its campaigns.
// Company-wide money: analytics:view + budget:view and every brand. The gross margin is a company
// setting (company:edit, audited). The CSV export is audited.
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { csvCell } from '../../security/csv-cell.js';
import type { AdPlatform } from '../ads/ads-rules.js';
import { cameFrom } from '../ads/ads-conversion-rules.js';
import { channelOfLead } from '../analytics/touchpoints.js';
import { AuditService } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { can, type CompanyContext } from '../identity/session-context.js';

const DAY_MS = 86_400_000;
const MAX_DAYS = 731;
const MAX_AD_CAMPAIGNS = 200;
/** A new customer's won amount counts as this many months of revenue for payback (WD-405). */
export const PAYBACK_VALUE_MONTHS = 12;
const PLATFORMS: AdPlatform[] = ['google', 'meta', 'linkedin', 'tiktok'];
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

export type CostTotals = { spend: number; adSpend: number; enteredSpend: number; leads: number; customers: number; revenue: number };
export type CostReason = 'no_spend' | 'no_leads' | 'no_customers' | 'no_revenue';
export type SpendSource = 'ad_sync' | 'entered';

const money = (value: number) => value.toFixed(2);
const empty = (): CostTotals => ({ spend: 0, adSpend: 0, enteredSpend: 0, leads: 0, customers: 0, revenue: 0 });

/**
 * The figures of one row: CPL, CAC, ROAS and payback, each null with a reason when it cannot be
 * worked out. Payback does not depend on the range's length: CAC ÷ (margin × won amount per new
 * customer ÷ 12); without a margin (null) the revenue itself is used.
 */
export function costFigures(totals: CostTotals, margin: number | null) {
  const share = margin ?? 1;
  const noSpend = totals.spend <= 0;
  const cpl = noSpend || totals.leads === 0 ? null : totals.spend / totals.leads;
  const cac = noSpend || totals.customers === 0 ? null : totals.spend / totals.customers;
  const monthly = totals.customers > 0 ? totals.revenue / totals.customers / PAYBACK_VALUE_MONTHS : 0;
  const payback = cac !== null && monthly * share > 0 ? cac / (monthly * share) : null;
  const reasons: { cpl: CostReason | null; cac: CostReason | null; roas: CostReason | null; payback: CostReason | null } = {
    cpl: cpl !== null ? null : noSpend ? 'no_spend' : 'no_leads',
    cac: cac !== null ? null : noSpend ? 'no_spend' : 'no_customers',
    roas: noSpend ? 'no_spend' : null,
    payback: payback !== null ? null : noSpend ? 'no_spend' : totals.customers === 0 ? 'no_customers' : 'no_revenue',
  };
  return {
    cpl: cpl === null ? null : money(cpl),
    cac: cac === null ? null : money(cac),
    roas: noSpend ? null : (totals.revenue / totals.spend).toFixed(2),
    paybackMonths: payback === null ? null : payback.toFixed(1),
    reasons,
  };
}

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
    const brands = (await client.query<{ id: string; name: string }>(`SELECT id, name FROM tenant.brands WHERE status = 'active' ORDER BY name`)).rows;
    const brandId = query.brandId === undefined || query.brandId === '' || query.brandId === null ? null : query.brandId;
    if (brandId !== null && (!isUuid(brandId) || !brands.some((brand) => brand.id === brandId))) throw ApiError.invalidFields([{ field: 'brandId', code: 'invalid_choice' }]);
    const tz = info.time_zone.replace(/'/g, '');
    const adSpend = (
      await client.query<{ id: string; name: string; external_id: string; campaign_id: string | null; platform: AdPlatform; amount: string }>(
        `SELECT c.id, c.name, c.external_id, c.campaign_id, a.platform, sum(d.spend)::text AS amount
           FROM ads.campaign_days d JOIN ads.campaigns c ON c.id = d.ad_campaign_id JOIN ads.accounts a ON a.id = c.account_id
          WHERE d.currency = $1 AND d.day BETWEEN $2::date AND $3::date AND ($4::uuid IS NULL OR a.brand_id = $4)
          GROUP BY c.id, a.platform`,
        [info.currency, from, to, brandId],
      )
    ).rows;
    const entered = (
      await client.query<{ channel: string; amount: string }>(
        `SELECT coalesce(e.channel, 'other') AS channel, sum(e.amount)::text AS amount FROM spend.entries e
          WHERE NOT e.removed AND e.status = 'actual' AND e.ads_campaign_id IS NULL AND e.currency = $1 AND e.entry_date BETWEEN $2::date AND $3::date
            AND ($4::uuid IS NULL OR e.campaign_id IN (SELECT id FROM campaigns.campaigns WHERE brand_id = $4))
          GROUP BY 1`,
        [info.currency, from, to, brandId],
      )
    ).rows;
    const leads = (
      await client.query<{ source: string; channel: string | null; medium: string | null; utm_source: string | null; click_ids: Record<string, string> | null; ad_platform: string | null; ad_campaign: string | null; campaign_id: string | null; created: boolean; won: boolean; amount: string | null }>(
        `SELECT r.source, r.channel, r.utm->>'utm_medium' AS medium, r.utm->>'utm_source' AS utm_source, r.click_ids, r.ad->>'platform' AS ad_platform, r.ad->>'campaignId' AS ad_campaign, r.campaign_id,
                (r.created_at AT TIME ZONE '${tz}')::date BETWEEN $2::date AND $3::date AS created,
                (r.status = 'won' AND r.closed_at IS NOT NULL AND (r.closed_at AT TIME ZONE '${tz}')::date BETWEEN $2::date AND $3::date) AS won,
                CASE WHEN r.won_currency = $1 THEN r.won_amount::text END AS amount
           FROM pipeline.records r
          WHERE r.kind = 'lead' AND ($4::uuid IS NULL OR r.brand_id = $4) AND ((r.created_at AT TIME ZONE '${tz}')::date BETWEEN $2::date AND $3::date
             OR (r.status = 'won' AND r.closed_at IS NOT NULL AND (r.closed_at AT TIME ZONE '${tz}')::date BETWEEN $2::date AND $3::date))`,
        [info.currency, from, to, brandId],
      )
    ).rows;
    const group = () => {
      const map = new Map<string, CostTotals>();
      return { map, at: (key: string) => map.get(key) ?? map.set(key, empty()).get(key)! };
    };
    const channels = group();
    const platforms = group();
    const campaigns = group();
    const addSpend = (target: CostTotals, amount: number, source: SpendSource) => {
      target.spend += amount;
      if (source === 'ad_sync') target.adSpend += amount;
      else target.enteredSpend += amount;
    };
    for (const item of adSpend) {
      const amount = Number(item.amount);
      addSpend(channels.at(SPEND_CHANNEL[`ads_${item.platform}`] ?? 'other'), amount, 'ad_sync');
      addSpend(platforms.at(item.platform), amount, 'ad_sync');
      addSpend(campaigns.at(item.id), amount, 'ad_sync');
    }
    for (const item of entered) addSpend(channels.at(SPEND_CHANNEL[item.channel] ?? 'other'), Number(item.amount), 'entered');
    const addResult = (target: CostTotals, lead: (typeof leads)[number]) => {
      if (lead.created) target.leads += 1;
      if (lead.won) {
        target.customers += 1;
        target.revenue += Number(lead.amount ?? 0);
      }
    };
    for (const lead of leads) {
      addResult(channels.at(channelOfLead(lead.source, lead.channel, lead.medium, lead.utm_source)), lead);
      const signals = { clickIds: lead.click_ids ?? {}, adPlatform: lead.ad_platform, utmSource: lead.utm_source };
      for (const platform of PLATFORMS) if (cameFrom(signals, platform)) addResult(platforms.at(platform), lead);
      // An ad campaign's leads: its lead-form leads, and the leads of the campaign it is mapped to.
      for (const campaign of adSpend) {
        if ((lead.ad_campaign !== null && lead.ad_platform === campaign.platform && lead.ad_campaign === campaign.external_id) || (campaign.campaign_id !== null && lead.campaign_id === campaign.campaign_id)) addResult(campaigns.at(campaign.id), lead);
      }
    }
    const margin = info.margin === null ? null : Number(info.margin) / 100;
    const view = (key: string, totals: CostTotals) => {
      const sources: SpendSource[] = [];
      if (totals.adSpend > 0) sources.push('ad_sync');
      if (totals.enteredSpend > 0) sources.push('entered');
      return { key, spend: money(totals.spend), spendSources: sources, leads: totals.leads, customers: totals.customers, revenue: money(totals.revenue), ...costFigures(totals, margin) };
    };
    const shown = (totals: CostTotals) => totals.spend > 0 || totals.leads > 0 || totals.customers > 0;
    const order = ([, a]: [string, CostTotals], [, b]: [string, CostTotals]) => b.spend - a.spend || b.revenue - a.revenue;
    const all = [...channels.map.values()].reduce((sum, item) => ({ spend: sum.spend + item.spend, adSpend: sum.adSpend + item.adSpend, enteredSpend: sum.enteredSpend + item.enteredSpend, leads: sum.leads + item.leads, customers: sum.customers + item.customers, revenue: sum.revenue + item.revenue }), empty());
    const campaignInfo = new Map(adSpend.map((item) => [item.id, item]));
    return {
      from,
      to,
      currency: info.currency,
      brandId: brandId as string | null,
      brands,
      grossMarginPct: info.margin === null ? null : Number(info.margin),
      /** What payback is worked out on: the gross margin, or (none set) the revenue itself. */
      paybackBasis: (margin === null ? 'revenue' : 'margin') as 'revenue' | 'margin',
      paybackValueMonths: PAYBACK_VALUE_MONTHS,
      canEditMargin: can(company, 'company:edit'),
      rows: [...channels.map.entries()].filter(([, totals]) => shown(totals)).sort(order).map(([key, totals]) => view(key, totals)),
      platforms: [...platforms.map.entries()].filter(([, totals]) => shown(totals)).sort(order).map(([key, totals]) => view(key, totals)),
      adCampaigns: [...campaigns.map.entries()]
        .filter(([, totals]) => shown(totals))
        .sort(order)
        .slice(0, MAX_AD_CAMPAIGNS)
        .map(([key, totals]) => ({ ...view(key, totals), name: campaignInfo.get(key)!.name, platform: campaignInfo.get(key)!.platform })),
      total: view('total', all),
    };
  }

  /** GET /v1/attribution/costs?from&to&brandId (default the last 90 days, every brand). */
  async costs(company: CompanyContext, query: Record<string, unknown>) {
    CostsService.check(company);
    return this.database.inTenant(company.tenantId, (client) => this.build(client, company, query));
  }

  /** GET /v1/attribution/costs/export.csv: the same figures (no personal data); formula-safe; audited. */
  async costsCsv(company: CompanyContext, query: Record<string, unknown>): Promise<{ csv: string; filename: string }> {
    CostsService.check(company);
    return this.database.inTenant(company.tenantId, async (client) => {
      const report = await this.build(client, company, query);
      const header = ['level', 'key', 'name', 'currency', 'spend', 'spend_source', 'leads', 'customers', 'revenue', 'cost_per_lead', 'cac', 'roas', 'payback_months'];
      type Line = (typeof report.rows)[number];
      const line = (level: string, item: Line, name = '') => [level, item.key, name, report.currency, item.spend, item.spendSources.join('+'), item.leads, item.customers, item.revenue, item.cpl ?? '', item.cac ?? '', item.roas ?? '', item.paybackMonths ?? ''].map((value) => csvCell(value)).join(',');
      const lines = [
        header.join(','),
        ...report.rows.map((item) => line('channel', item)),
        ...report.platforms.map((item) => line('ad_platform', item)),
        ...report.adCampaigns.map((item) => line('ad_campaign', item, item.name)),
        line('total', report.total),
      ];
      await this.audit.record(client, { action: 'export', record: { type: 'attribution_costs', id: null, label: `${report.from}..${report.to}` }, after: { from: report.from, to: report.to, brandId: report.brandId, rows: report.rows.length + report.platforms.length + report.adCampaigns.length } });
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
