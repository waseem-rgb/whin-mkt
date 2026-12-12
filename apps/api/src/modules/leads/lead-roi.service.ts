// M08-10: cost per lead and ROI by lead source and by campaign (Leads › Cost per lead & ROI).
// Per brand (or every brand the person may see), for a date range in the company's time zone, and
// per currency: amounts are never converted or added across currencies (WD-87). Money is exact
// (BigInt ten-thousandths), never a float.
//  - Leads: the leads created in the range (a cohort); MQLs, SQLs and won deals are those of that
//    cohort that reached the stage (so the rates are honest for a period). Leads, MQLs and SQLs have
//    no currency: each currency's table shows them all (the screen says so); a won deal counts only
//    in its own currency's table (M08 fix round 1, CW-4).
//  - Costs in the range: campaign spend entries (actual, tagged to a campaign: hand-entered,
//    imported, broadcast costs), the cost of replies sent to leads (auto-replies, qualifying
//    questions, callbacks: the M07 rates) and costs typed per source and month (a portal
//    subscription). By source, a campaign's spend is shared among the sources of its leads in the
//    range in proportion to their number; spend of a campaign with no leads is "not linked to leads".
//  - Revenue: the amount typed on "Won" (or sent by WHIN-CRM). When WHIN-Finance is connected, the
//    paid part of its invoices for the won person (our lead id as reference, else the same email,
//    dated on or after the lead) is used instead (ADR-0002: without Finance everything still works).
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { csvCell } from '../../security/csv-cell.js';
import { AuditService } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { IntegrationsService } from '../integrations/integrations.service.js';
import type { Invoice } from '../integrations/link-types.js';
import { SOURCES } from './pipeline-rules.js';

const SCALE = 10_000n;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const UNATTRIBUTED = '_unattributed';
const NO_CAMPAIGN = '_none';

type By = 'source' | 'campaign';
/** A lead of the cohort (M10 reads the extra fields: its contact, brand, country, stage times and UTM). */
export type CohortLead = {
  id: string;
  source: string;
  campaign_id: string | null;
  campaign_name: string | null;
  mql: boolean;
  sql: boolean;
  won: boolean;
  won_amount: string | null;
  won_currency: string | null;
  email: string | null;
  display_name: string | null;
  created_at: Date;
  contact_id: string | null;
  brand_id: string;
  country: string | null;
  mql_at: Date | null;
  sql_at: Date | null;
  closed_at: Date | null;
  updated_at: Date;
  channel: string | null;
  utm: Record<string, string>;
  system: string;
};
type Lead = CohortLead;
/**
 * The cohort of a report and the revenue of its won leads (M08-10; M10-02/03/04 reuse it so their
 * figures are the same as Cost per lead & ROI for the same range, brand and source of revenue).
 */
export type Cohort = {
  from: string;
  to: string;
  tz: string;
  companyCurrency: string;
  brands: { id: string; name: string }[];
  brandIds: string[];
  leads: CohortLead[];
  revenueSource: 'mkt' | 'finance';
  financeConnected: boolean;
  financeNote: string | null;
  /** The revenue of a won lead (ten-thousandths, per currency; amounts above 0 only). */
  revenueOf: (lead: CohortLead) => { amount: bigint; currency: string }[];
  /** WD-91: the currency a won deal counts in. */
  wonCurrencyOf: (lead: CohortLead) => string;
};
/** `won` counts won deals per currency (CW-4: a won deal counts only in its own currency's table). */
type Bucket = { leads: number; mqls: number; sqls: number; won: Map<string, number>; label: string | null; cost: Map<string, bigint>; revenue: Map<string, bigint> };

/** "1500.5000" → 15005000n. */
export function units(text: string): bigint {
  const match = /^(-)?(\d+)(?:\.(\d+))?$/.exec(text.trim());
  if (!match) throw new Error(`Not an amount: ${text}`);
  const value = BigInt(match[2]!) * SCALE + BigInt((match[3] ?? '').padEnd(4, '0').slice(0, 4));
  return match[1] ? -value : value;
}

function decimalsOf(currency: string): number {
  return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
}

/** Ten-thousandths → the currency's decimals, half up ("1234.57"). */
export function moneyText(value: bigint, currency: string): string {
  const decimals = decimalsOf(currency);
  const step = 10n ** BigInt(4 - decimals);
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const rounded = ((abs + step / 2n) / step) * step;
  const whole = rounded / SCALE;
  const fraction = (rounded % SCALE).toString().padStart(4, '0').slice(0, decimals);
  return `${negative && rounded > 0n ? '-' : ''}${whole}${decimals ? `.${fraction}` : ''}`;
}

/** Cost per item: exact division, then the currency's decimals. Null when there is nothing to divide by. */
export function per(cost: bigint, count: number, currency: string): string | null {
  if (count <= 0) return null;
  return moneyText(cost / BigInt(count), currency);
}

/** ROI % = (revenue − cost) / cost × 100 (2 decimals, rounded half up as WD-87). Null without cost or without revenue (never −100 % for "not yet"). */
export function roiOf(revenue: bigint, cost: bigint): string | null {
  if (cost <= 0n || revenue <= 0n) return null;
  const diff = revenue - cost;
  const negative = diff < 0n;
  const abs = ((negative ? -diff : diff) * 20_000n + cost) / (2n * cost);
  return `${negative && abs > 0n ? '-' : ''}${abs / 100n}.${(abs % 100n).toString().padStart(2, '0')}`;
}

/** The local date (YYYY-MM-DD) of an instant in a time zone. */
export function localDate(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

/**
 * MF-1 (M10 fix round 1, WD-125): the report without any amount, for people without budget:view.
 * Counts (leads, MQL, SQL, won, SQL rate) stay; the tables and won deals keep their shape.
 */
export function withoutMoney<R extends { tables: { currency: string; rows: object[]; total: object; chart: object }[]; wonDeals: object[]; canEditCosts: boolean }>(report: R, moneyVisible: boolean) {
  if (moneyVisible) return { ...report, moneyVisible: true };
  const counts = (row: object) => {
    const { cost: _c, revenue: _r, costPerLead: _l, costPerMql: _m, costPerSql: _s, costPerWon: _w, roi: _roi, ...rest } = row as Record<string, unknown>;
    return rest;
  };
  return {
    ...report,
    moneyVisible: false,
    canEditCosts: false,
    tables: report.tables.map((table) => ({ currency: table.currency, rows: table.rows.map(counts), total: counts(table.total), chart: null })),
    wonDeals: report.wonDeals.map((deal) => {
      const { amount: _a, currency: _c, ...rest } = deal as Record<string, unknown>;
      return rest;
    }),
  };
}

/** Shares `total` among `weights` exactly (the remainder goes to the largest, then the first). */
export function share(total: bigint, weights: number[]): bigint[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum <= 0) return weights.map(() => 0n);
  const parts = weights.map((weight) => (total * BigInt(weight)) / BigInt(sum));
  const rest = total - parts.reduce((a, b) => a + b, 0n);
  const largest = weights.indexOf(Math.max(...weights));
  parts[largest] = parts[largest]! + rest;
  return parts;
}

/** A level 0-100 for the chart, from the text (no float). */
function level(value: bigint, max: bigint): string {
  if (max <= 0n || value <= 0n) return '0';
  const hundredths = (value * 10_000n) / max;
  return `${hundredths / 100n}.${(hundredths % 100n).toString().padStart(2, '0')}`;
}

const add = (map: Map<string, bigint>, currency: string, value: bigint) => map.set(currency, (map.get(currency) ?? 0n) + value);

@Injectable()
export class LeadRoiService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(IntegrationsService) private readonly integrations: IntegrationsService,
  ) {}

  // ------------------------------------------------------------ the report

  private async scope(client: pg.PoolClient, company: CompanyContext, brandId: unknown): Promise<{ brands: { id: string; name: string }[]; brandIds: string[] }> {
    const all = (await client.query<{ id: string; name: string }>(`SELECT id, name FROM tenant.brands WHERE status = 'active' ORDER BY name`)).rows.filter((brand) => mayUseBrand(company, brand.id));
    if (brandId === undefined || brandId === '' || brandId === null) return { brands: all, brandIds: all.map((brand) => brand.id) };
    if (!isUuid(brandId) || !all.some((brand) => brand.id === brandId)) throw ApiError.invalidFields([{ field: 'brandId', code: 'invalid_choice' }]);
    return { brands: all, brandIds: [brandId] };
  }

  private range(query: Record<string, unknown>, today: string): { from: string; to: string } {
    const problems: FieldProblem[] = [];
    const to = typeof query.to === 'string' && query.to ? query.to : today;
    const defaultFrom = new Date(`${to}T00:00:00Z`);
    defaultFrom.setUTCDate(defaultFrom.getUTCDate() - 89);
    const from = typeof query.from === 'string' && query.from ? query.from : defaultFrom.toISOString().slice(0, 10);
    const valid = (text: string) => DATE.test(text) && !Number.isNaN(new Date(`${text}T00:00:00Z`).getTime()) && new Date(`${text}T00:00:00Z`).toISOString().slice(0, 10) === text;
    if (!valid(from)) problems.push({ field: 'from', code: 'field_invalid' });
    if (!valid(to)) problems.push({ field: 'to', code: 'field_invalid' });
    if (!problems.length && (from > to || new Date(`${to}T00:00:00Z`).getTime() - new Date(`${from}T00:00:00Z`).getTime() > 731 * 86_400_000)) problems.push({ field: 'to', code: 'field_invalid' });
    if (problems.length) throw ApiError.invalidFields(problems);
    return { from, to };
  }

  /**
   * GET /v1/lead-roi?from&to&brandId&by=source|campaign. MF-1 (M10 fix round 1): without
   * budget:view the API leaves out every amount (cost, revenue, cost per lead / MQL / SQL / won,
   * ROI, the chart and the won deals' amounts), not just the screen; counts stay (WD-125).
   */
  async report(company: CompanyContext, query: Record<string, unknown>) {
    const report = await this.database.inTenant(company.tenantId, (client) => this.build(client, company, query));
    return withoutMoney(report, can(company, 'budget:view'));
  }

  /** The cohort and its revenue, for a range and brand (no grouping yet). */
  async collect(client: pg.PoolClient, company: CompanyContext, query: Record<string, unknown>): Promise<Cohort> {
    const settings = (await client.query<{ time_zone: string; currency: string; today: string }>(`SELECT time_zone, currency, (now() AT TIME ZONE time_zone)::date::text AS today FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`)).rows[0]!;
    const { from, to } = this.range(query, settings.today);
    const { brands, brandIds } = await this.scope(client, company, query.brandId);
    const tz = settings.time_zone;
    const start = `($1::date::timestamp AT TIME ZONE '${tz.replace(/'/g, '')}')`;
    const end = `(($2::date + 1)::timestamp AT TIME ZONE '${tz.replace(/'/g, '')}')`;

    // 1. The cohort: leads created in the range.
    const leads = (
      await client.query<Lead>(
        `SELECT r.id, r.source, r.campaign_id, cm.name AS campaign_name, (r.mql_at IS NOT NULL OR r.stage IN ('mql', 'sql')) AS mql, (r.sql_at IS NOT NULL OR r.stage = 'sql') AS sql,
                r.status = 'won' AS won, r.won_amount::text AS won_amount, r.won_currency, c.email, c.display_name, r.created_at,
                r.contact_id, r.brand_id, c.country, r.mql_at, r.sql_at, r.closed_at, r.updated_at, r.channel, r.utm, r.system
           FROM pipeline.records r LEFT JOIN contacts.contacts c ON c.id = r.contact_id LEFT JOIN campaigns.campaigns cm ON cm.id = r.campaign_id
          WHERE r.kind = 'lead' AND r.brand_id = ANY($3::uuid[]) AND r.created_at >= ${start} AND r.created_at < ${end}
          ORDER BY r.created_at`,
        [from, to, brandIds],
      )
    ).rows;
    // 2. Revenue of the won leads: WHIN-MKT amounts, or WHIN-Finance's paid invoices when connected.
    const won = leads.filter((lead) => lead.won);
    const finance = (await client.query<{ status: string }>(`SELECT status FROM integrations.connections WHERE system = 'finance'`)).rows[0]?.status === 'connected';
    let revenueSource: 'mkt' | 'finance' = 'mkt';
    let financeNote: string | null = null;
    const revenueOf = new Map<string, { amount: bigint; currency: string }[]>();
    if (finance && won.length) {
      try {
        const { items: invoices, partial } = await this.financeInvoices(company.tenantId);
        revenueSource = 'finance';
        // M28 review fix: more invoices than one report reads → say the revenue may be short.
        if (partial) financeNote = 'finance_partial';
        for (const lead of won) {
          const since = lead.created_at.toISOString().slice(0, 10);
          const paid = invoices.filter((invoice) => (invoice.marketingReference === `lead:${lead.id}` || (lead.email && invoice.contactEmail?.toLowerCase() === lead.email.toLowerCase())) && invoice.date >= since && ['paid', 'partly_paid'].includes(invoice.status));
          revenueOf.set(
            lead.id,
            paid.map((invoice) => ({ amount: units(invoice.total.amount) - units(invoice.amountDue.amount), currency: invoice.total.currency })),
          );
        }
      } catch {
        financeNote = 'finance_unavailable';
      }
    }
    const revenueAmounts = (lead: Lead) => (revenueSource === 'finance' ? (revenueOf.get(lead.id) ?? []) : lead.won_amount && lead.won_currency ? [{ amount: units(lead.won_amount), currency: lead.won_currency }] : []).filter((money) => money.amount > 0n);
    return {
      from,
      to,
      tz: settings.time_zone,
      companyCurrency: settings.currency,
      brands,
      brandIds,
      leads,
      revenueSource,
      financeConnected: finance,
      financeNote,
      revenueOf: revenueAmounts,
      // CW-4: the deal is counted in the table of its own currency (the first paid invoice's with
      // Finance); a won deal with no amount yet is counted in the company's currency.
      wonCurrencyOf: (lead: Lead) => revenueAmounts(lead)[0]?.currency ?? (revenueSource === 'mkt' ? lead.won_currency : null) ?? settings.currency,
    };
  }

  private async build(client: pg.PoolClient, company: CompanyContext, query: Record<string, unknown>) {
    return this.buildFrom(client, company, query, await this.collect(client, company, query));
  }

  /** The M08-10 report from a collected cohort (M10-03 reads its costs per campaign). */
  async buildFrom(client: pg.PoolClient, company: CompanyContext, query: Record<string, unknown>, cohort: Cohort) {
    const by: By = query.by === 'campaign' ? 'campaign' : 'source';
    const { from, to, brands, brandIds, leads, revenueSource, financeNote } = cohort;
    const finance = cohort.financeConnected;
    const settings = { currency: cohort.companyCurrency };
    const tz = cohort.tz;
    const start = `($1::date::timestamp AT TIME ZONE '${tz.replace(/'/g, '')}')`;
    const end = `(($2::date + 1)::timestamp AT TIME ZONE '${tz.replace(/'/g, '')}')`;
    const won = leads.filter((lead) => lead.won);
    const keyOf = (lead: Pick<Lead, 'source' | 'campaign_id'>) => (by === 'source' ? lead.source : (lead.campaign_id ?? NO_CAMPAIGN));
    const buckets = new Map<string, Bucket>();
    const bucket = (key: string, label: string | null = null) => {
      let found = buckets.get(key);
      if (!found) {
        found = { leads: 0, mqls: 0, sqls: 0, won: new Map(), label, cost: new Map(), revenue: new Map() };
        buckets.set(key, found);
      }
      if (label && !found.label) found.label = label;
      return found;
    };
    for (const lead of leads) {
      const item = bucket(keyOf(lead), by === 'campaign' ? lead.campaign_name : null);
      item.leads += 1;
      if (lead.mql) item.mqls += 1;
      if (lead.sql) item.sqls += 1;
    }

    for (const lead of won) {
      const item = bucket(keyOf(lead));
      for (const money of cohort.revenueOf(lead)) add(item.revenue, money.currency, money.amount);
      const currency = cohort.wonCurrencyOf(lead);
      item.won.set(currency, (item.won.get(currency) ?? 0) + 1);
    }
    const wonWithoutAmount = revenueSource === 'mkt' ? won.filter((lead) => !lead.won_amount).length : 0;

    // 3a. Costs typed per source and month.
    const manual = (
      await client.query<{ source: string; amount: string; currency: string }>(
        `SELECT source, amount::text, currency FROM leads.source_costs WHERE NOT removed AND brand_id = ANY($3::uuid[]) AND month >= date_trunc('month', $1::date) AND month <= date_trunc('month', $2::date)`,
        [from, to, brandIds],
      )
    ).rows;
    for (const cost of manual) add(bucket(by === 'source' ? cost.source : NO_CAMPAIGN).cost, cost.currency, units(cost.amount));

    // 3b. Replies sent to leads (auto-replies, qualifying questions, callbacks), at the provider's rate.
    const messages = (
      await client.query<{ source: string | null; campaign_id: string | null; campaign_name: string | null; cost: string; currency: string }>(
        `SELECT l.source, l.campaign_id, cm.name AS campaign_name, m.cost::text AS cost, m.currency
           FROM messaging.messages m
           LEFT JOIN LATERAL (SELECT r.source, r.campaign_id FROM pipeline.records r WHERE r.kind = 'lead' AND r.contact_id = m.contact_id AND r.brand_id = m.brand_id AND r.created_at <= m.created_at ORDER BY r.created_at DESC LIMIT 1) l ON true
           LEFT JOIN campaigns.campaigns cm ON cm.id = l.campaign_id
          WHERE m.kind = 'reply' AND m.status IN ('sent', 'delivered', 'read') AND m.cost > 0 AND m.currency IS NOT NULL AND m.brand_id = ANY($3::uuid[])
            AND m.created_at >= ${start} AND m.created_at < ${end}`,
        [from, to, brandIds],
      )
    ).rows;
    for (const message of messages) {
      const key = message.source === null ? UNATTRIBUTED : keyOf({ source: message.source, campaign_id: message.campaign_id });
      add(bucket(key, by === 'campaign' ? message.campaign_name : null).cost, message.currency, units(message.cost));
    }

    // 3c. Campaign spend (actual entries tagged to a campaign of these brands, or to a campaign for
    // every brand). WD-126: when the report does not cover every brand (Agency, or one brand
    // chosen), the spend of a campaign for every brand is shared pro rata: the part of its leads
    // created in the range that belong to the brands shown (none of its leads here: none of its
    // spend). Spend and revenue credit of such a campaign are so treated the same way.
    const everyBrand = brandIds.length === brands.length && company.brandIds === null;
    const spend = (
      await client.query<{ campaign_id: string; campaign_name: string; amount: string; currency: string; every_brand: boolean }>(
        `SELECT e.campaign_id, c.name AS campaign_name, sum(e.amount)::text AS amount, e.currency, (c.brand_id IS NULL) AS every_brand
           FROM spend.entries e JOIN campaigns.campaigns c ON c.id = e.campaign_id
          WHERE e.status = 'actual' AND NOT e.removed AND e.entry_date BETWEEN $1::date AND $2::date
            AND (c.brand_id = ANY($3::uuid[]) OR c.brand_id IS NULL)
          GROUP BY e.campaign_id, c.name, e.currency, c.brand_id`,
        [from, to, brandIds],
      )
    ).rows;
    const shared = everyBrand ? [] : [...new Set(spend.filter((entry) => entry.every_brand).map((entry) => entry.campaign_id))];
    const allLeadsOf = new Map<string, number>();
    if (shared.length) {
      const { rows } = await client.query<{ campaign_id: string; n: number }>(
        `SELECT campaign_id, count(*)::int AS n FROM pipeline.records WHERE kind = 'lead' AND campaign_id = ANY($3::uuid[]) AND created_at >= ${start} AND created_at < ${end} GROUP BY campaign_id`,
        [from, to, shared],
      );
      for (const row of rows) allLeadsOf.set(row.campaign_id, row.n);
    }
    for (const entry of spend) {
      let total = units(entry.amount);
      if (entry.every_brand && !everyBrand) {
        const all = allLeadsOf.get(entry.campaign_id) ?? 0;
        const ours = leads.filter((lead) => lead.campaign_id === entry.campaign_id).length;
        if (!all || !ours) continue;
        total = (total * BigInt(ours)) / BigInt(all);
      }
      if (by === 'campaign') {
        add(bucket(entry.campaign_id, entry.campaign_name).cost, entry.currency, total);
        continue;
      }
      const ofCampaign = leads.filter((lead) => lead.campaign_id === entry.campaign_id);
      if (!ofCampaign.length) {
        add(bucket(UNATTRIBUTED).cost, entry.currency, total);
        continue;
      }
      const counts = new Map<string, number>();
      for (const lead of ofCampaign) counts.set(lead.source, (counts.get(lead.source) ?? 0) + 1);
      const keys = [...counts.keys()];
      const parts = share(total, keys.map((key) => counts.get(key)!));
      keys.forEach((key, index) => add(bucket(key).cost, entry.currency, parts[index]!));
    }

    // 4. One table per currency (the company's own always first).
    const currencies = new Set<string>([settings.currency]);
    for (const item of buckets.values()) for (const currency of [...item.cost.keys(), ...item.revenue.keys()]) currencies.add(currency);
    const order = [...buckets.entries()].sort(([a, x], [b, y]) => y.leads - x.leads || (a.startsWith('_') ? 1 : 0) - (b.startsWith('_') ? 1 : 0) || a.localeCompare(b));
    const rowOf = (key: string, item: Bucket, currency: string) => {
      const cost = item.cost.get(currency) ?? 0n;
      const revenue = item.revenue.get(currency) ?? 0n;
      return {
        key,
        label: key === NO_CAMPAIGN || key === UNATTRIBUTED ? null : item.label,
        leads: item.leads,
        mqls: item.mqls,
        sqls: item.sqls,
        won: item.won.get(currency) ?? 0,
        // Lead quality: the share of leads that became SQL (a percentage, 1 decimal; not money).
        sqlRate: item.leads ? (Math.round((item.sqls * 1000) / item.leads) / 10).toFixed(1) : null,
        cost: moneyText(cost, currency),
        revenue: moneyText(revenue, currency),
        costPerLead: cost ? per(cost, item.leads, currency) : null,
        costPerMql: cost ? per(cost, item.mqls, currency) : null,
        costPerSql: cost ? per(cost, item.sqls, currency) : null,
        costPerWon: cost ? per(cost, item.won.get(currency) ?? 0, currency) : null,
        roi: roiOf(revenue, cost),
        raw: { cost, revenue },
      };
    };
    const tables = [...currencies].map((currency) => {
      const rows = order.map(([key, item]) => rowOf(key, item, currency)).filter((row) => currencies.size === 1 || row.leads > 0 || row.raw.cost > 0n || row.raw.revenue > 0n);
      const total: Bucket = { leads: 0, mqls: 0, sqls: 0, won: new Map(), label: null, cost: new Map(), revenue: new Map() };
      for (const item of buckets.values()) {
        total.leads += item.leads;
        total.mqls += item.mqls;
        total.sqls += item.sqls;
        total.won.set(currency, (total.won.get(currency) ?? 0) + (item.won.get(currency) ?? 0));
        add(total.cost, currency, item.cost.get(currency) ?? 0n);
        add(total.revenue, currency, item.revenue.get(currency) ?? 0n);
      }
      const charted = rows.filter((row) => row.raw.cost > 0n || row.raw.revenue > 0n).slice(0, 8);
      const max = charted.reduce((top, row) => [row.raw.cost, row.raw.revenue, top].reduce((a, b) => (b > a ? b : a)), 0n);
      const strip = ({ raw: _raw, ...rest }: ReturnType<typeof rowOf>) => rest;
      return {
        currency,
        rows: rows.map(strip),
        total: strip(rowOf('_total', total, currency)),
        chart: { max: moneyText(max, currency), items: charted.map((row) => ({ key: row.key, label: row.label, cost: row.cost, revenue: row.revenue, costLevel: level(row.raw.cost, max), revenueLevel: level(row.raw.revenue, max) })) },
      };
    });
    return {
      from,
      to,
      by,
      brandId: brandIds.length === 1 && query.brandId ? brandIds[0] : null,
      brands,
      timeZone: tz,
      companyCurrency: settings.currency,
      revenueSource,
      financeConnected: finance,
      financeNote,
      wonWithoutAmount,
      // CW-4: with more than one table, leads, MQL and SQL are every lead of the range (they have
      // no currency); won deals are counted only in their own currency's table.
      countsAllCurrencies: currencies.size > 1,
      tables,
      wonDeals: won.map((lead) => ({ id: lead.id, at: lead.created_at.toISOString(), source: lead.source, campaign: lead.campaign_name, name: lead.display_name, amount: lead.won_amount ? moneyText(units(lead.won_amount), lead.won_currency!) : null, currency: lead.won_currency })),
      sources: SOURCES,
      canEditCosts: can(company, 'budget:edit'),
    };
  }

  /** WHIN-Finance's invoices (mock on this computer), every page (at most 20 × 100; `partial` when more were left). */
  private async financeInvoices(tenantId: string): Promise<{ items: Invoice[]; partial: boolean }> {
    const link = await this.integrations.finance(tenantId);
    const out: Invoice[] = [];
    let since: string | null = null;
    for (let page = 0; page < 20; page++) {
      const result = await link.listInvoices(since, 100);
      out.push(...result.items);
      if (!result.hasMore) return { items: out, partial: false };
      since = result.nextCursor;
    }
    return { items: out, partial: true };
  }

  /**
   * GET /v1/lead-roi/export.csv: the table(s) as CSV (formula-safe cells), then the won deals; a
   * won person's name is masked without contacts:view (Viewer). Audited.
   */
  async exportCsv(company: CompanyContext, query: Record<string, unknown>): Promise<{ csv: string; filename: string }> {
    return this.database.inTenant(company.tenantId, async (client) => {
      const report = await this.build(client, company, query);
      const masked = !can(company, 'contacts:view');
      // MF-1: no amount at all without budget:view (WD-125).
      const money = can(company, 'budget:view');
      const lines: string[] = [];
      const row = (cells: (string | number | null)[]) => lines.push(cells.map((cell) => csvCell(cell ?? '')).join(','));
      const countHeads = [report.by, 'name', 'currency', 'leads', 'mqls', 'sqls', 'won', 'sql_rate_percent'];
      row(money ? [...countHeads, 'cost', 'revenue', 'cost_per_lead', 'cost_per_mql', 'cost_per_sql', 'cost_per_won', 'roi_percent'] : countHeads);
      for (const table of report.tables) {
        for (const item of [...table.rows, table.total]) {
          const counts = [item.key, item.label ?? '', table.currency, item.leads, item.mqls, item.sqls, item.won, item.sqlRate];
          row(money ? [...counts, item.cost, item.revenue, item.costPerLead, item.costPerMql, item.costPerSql, item.costPerWon, item.roi] : counts);
        }
      }
      lines.push('');
      row(money ? ['won_deal', 'lead_created', 'source', 'campaign', 'name', 'amount', 'currency'] : ['won_deal', 'lead_created', 'source', 'campaign', 'name']);
      for (const deal of report.wonDeals) {
        // CW-5: the day the lead came in, in the company's time zone (not UTC).
        const cells = [deal.id, localDate(new Date(deal.at), report.timeZone), deal.source, deal.campaign ?? '', masked ? '•••' : (deal.name ?? '')];
        row(money ? [...cells, deal.amount ?? '', deal.currency ?? ''] : cells);
      }
      await this.audit.record(client, { action: 'export', record: { type: 'lead_roi', id: null, label: `${report.by} ${report.from}..${report.to}` }, after: { by: report.by, from: report.from, to: report.to, brandId: report.brandId, rows: report.tables.reduce((n, table) => n + table.rows.length, 0), masked, money } });
      return { csv: `﻿${lines.join('\r\n')}\r\n`, filename: `lead-roi-${report.by}-${report.from}-${report.to}.csv` };
    });
  }

  // ------------------------------------------------------------ costs per source and month

  private costView(row: { id: string; brand_id: string; brand_name: string; source: string; month: string; amount: string; currency: string; note: string; created_by_name: string; updated_by_name: string; updated_at: Date }) {
    return { id: row.id, brand: { id: row.brand_id, name: row.brand_name }, source: row.source, month: row.month.slice(0, 7), amount: moneyText(units(row.amount), row.currency), currency: row.currency, note: row.note, createdBy: row.created_by_name, updatedBy: row.updated_by_name, updatedAt: row.updated_at.toISOString() };
  }

  /** GET /v1/lead-roi/costs?brandId: the costs typed per source and month (not removed), newest month first. */
  async costs(company: CompanyContext, query: Record<string, unknown>) {
    // MF-1: the typed costs are amounts: budget:view only (WD-125).
    if (!can(company, 'budget:view')) return { items: [], canEdit: false, moneyVisible: false };
    return this.database.inTenant(company.tenantId, async (client) => {
      const { brandIds } = await this.scope(client, company, query.brandId);
      const { rows } = await client.query(
        `SELECT s.id, s.brand_id, b.name AS brand_name, s.source, s.month::text AS month, s.amount::text AS amount, s.currency, s.note, s.created_by_name, s.updated_by_name, s.updated_at
           FROM leads.source_costs s JOIN tenant.brands b ON b.id = s.brand_id WHERE NOT s.removed AND s.brand_id = ANY($1::uuid[]) ORDER BY s.month DESC, s.created_at DESC LIMIT 500`,
        [brandIds],
      );
      return { items: rows.map((row) => this.costView(row)), canEdit: can(company, 'budget:edit'), moneyVisible: true };
    });
  }

  private readCost(input: Record<string, unknown>, partial: boolean): { source?: string; month?: string; amount?: string; currency?: string; note?: string } {
    const problems: FieldProblem[] = [];
    const out: { source?: string; month?: string; amount?: string; currency?: string; note?: string } = {};
    if (!partial || input.source !== undefined) {
      if (!(SOURCES as readonly unknown[]).includes(input.source)) problems.push({ field: 'source', code: 'invalid_choice' });
      else out.source = input.source as string;
    }
    if (!partial || input.month !== undefined) {
      if (typeof input.month !== 'string' || !MONTH.test(input.month)) problems.push({ field: 'month', code: 'field_invalid' });
      else out.month = `${input.month}-01`;
    }
    if (!partial || input.currency !== undefined) {
      const currency = typeof input.currency === 'string' ? input.currency.trim().toUpperCase() : '';
      if (!/^[A-Z]{3}$/.test(currency) || !Intl.supportedValuesOf('currency').includes(currency)) problems.push({ field: 'currency', code: 'invalid_choice' });
      else out.currency = currency;
    }
    if (!partial || input.amount !== undefined) {
      const text = typeof input.amount === 'number' ? String(input.amount) : typeof input.amount === 'string' ? input.amount.trim().replace(/,/g, '') : '';
      if (!/^\d{1,14}(\.\d{1,4})?$/.test(text) || units(text) <= 0n) problems.push({ field: 'amount', code: 'field_invalid' });
      else if (out.currency && /[1-9]/.test((text.split('.')[1] ?? '').slice(decimalsOf(out.currency)))) problems.push({ field: 'amount', code: 'field_invalid' });
      else out.amount = text;
    }
    if (input.note !== undefined && input.note !== null) {
      if (typeof input.note !== 'string' || input.note.length > 300) problems.push({ field: 'note', code: 'field_too_long' });
      else out.note = input.note.trim();
    }
    if (problems.length) throw ApiError.invalidFields(problems);
    return out;
  }

  /** POST /v1/lead-roi/costs { brandId, source, month: "2026-11", amount, currency, note? } (budget:edit). */
  async addCost(company: CompanyContext, body: unknown) {
    if (!can(company, 'budget:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['brandId', 'source', 'month', 'amount', 'currency', 'note']);
    if (!isUuid(input.brandId) || !mayUseBrand(company, input.brandId)) throw ApiError.invalidFields([{ field: 'brandId', code: 'invalid_choice' }]);
    const cost = this.readCost(input, false);
    return this.database.inTenant(company.tenantId, async (client) => {
      if (!(await client.query(`SELECT 1 FROM tenant.brands WHERE id = $1 AND status = 'active'`, [input.brandId])).rowCount) throw ApiError.invalidFields([{ field: 'brandId', code: 'invalid_choice' }]);
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO leads.source_costs (brand_id, source, month, amount, currency, note, created_by, created_by_name, updated_by_name) VALUES ($1, $2, $3, $4::numeric, $5, $6, $7, $8, $8) RETURNING id`,
        [input.brandId, cost.source, cost.month, cost.amount, cost.currency, cost.note ?? '', company.userId, company.userName],
      );
      const id = rows[0]!.id;
      await this.audit.record(client, { action: 'create', record: { type: 'lead_source_cost', id, label: `${cost.source} ${cost.month!.slice(0, 7)}` }, after: { brandId: input.brandId as string, source: cost.source!, month: cost.month!.slice(0, 7), amount: cost.amount!, currency: cost.currency!, note: cost.note ?? '' } });
      return this.costRow(client, id);
    });
  }

  private async costRow(client: pg.PoolClient, id: string) {
    const { rows } = await client.query(
      `SELECT s.id, s.brand_id, b.name AS brand_name, s.source, s.month::text AS month, s.amount::text AS amount, s.currency, s.note, s.created_by_name, s.updated_by_name, s.updated_at FROM leads.source_costs s JOIN tenant.brands b ON b.id = s.brand_id WHERE s.id = $1`,
      [id],
    );
    return this.costView(rows[0]);
  }

  /** PUT /v1/lead-roi/costs/:id { source?, month?, amount?, currency?, note?, removed? } (budget:edit). Never deleted: removed is kept. */
  async updateCost(company: CompanyContext, id: string, body: unknown) {
    if (!can(company, 'budget:edit')) throw ApiError.forbidden();
    if (!isUuid(id)) throw ApiError.notFound();
    const input = objectWithOnly(body, ['source', 'month', 'amount', 'currency', 'note', 'removed']);
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<{ brand_id: string; source: string; month: string; amount: string; currency: string; note: string }>(
        'SELECT brand_id, source, month::text AS month, amount::text AS amount, currency, note FROM leads.source_costs WHERE id = $1 AND NOT removed FOR UPDATE',
        [id],
      );
      const before = rows[0];
      if (!before || !mayUseBrand(company, before.brand_id)) throw ApiError.notFound();
      if (input.removed === true) {
        await client.query('UPDATE leads.source_costs SET removed = true, updated_by_name = $2, updated_at = now() WHERE id = $1', [id, company.userName]);
        await this.audit.record(client, { action: 'delete', record: { type: 'lead_source_cost', id, label: `${before.source} ${before.month.slice(0, 7)}` }, before: { amount: before.amount, currency: before.currency }, after: { removed: true } });
        return { id, removed: true };
      }
      const currency = input.currency ?? before.currency;
      const cost = this.readCost({ ...input, currency, ...(input.amount === undefined ? {} : { amount: input.amount }) }, true);
      const next = { source: cost.source ?? before.source, month: cost.month ?? before.month, amount: cost.amount ?? before.amount, currency: cost.currency ?? before.currency, note: cost.note ?? before.note };
      await client.query('UPDATE leads.source_costs SET source = $2, month = $3, amount = $4::numeric, currency = $5, note = $6, updated_by_name = $7, updated_at = now() WHERE id = $1', [id, next.source, next.month, next.amount, next.currency, next.note, company.userName]);
      await this.audit.record(client, {
        action: 'update',
        record: { type: 'lead_source_cost', id, label: `${next.source} ${next.month.slice(0, 7)}` },
        before: { source: before.source, month: before.month.slice(0, 7), amount: before.amount, currency: before.currency, note: before.note },
        after: { source: next.source, month: next.month.slice(0, 7), amount: next.amount, currency: next.currency, note: next.note },
      });
      return this.costRow(client, id);
    });
  }
}
