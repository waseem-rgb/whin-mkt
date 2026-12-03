// M10-01: Home figures and the data of the dashboard widgets. For a period (default: the last 30
// days, company time zone) and the brands the person may see, each figure with the same figure of
// the period just before it:
//  - spend, cost per lead, revenue, ROI and budget used: per currency, never added across
//    currencies (WD-87), and only for people with budget:view (WD-121);
//  - leads, MQL, SQL, won deals (the M08-10 cohort: leads created in the period), MQL → SQL;
//  - email reach and engagement (sent, opened, clicked), WhatsApp reach and engagement (sent, read);
//  - live journeys (now).
// The figures come from the same reads as the reports they link to (Cost per lead & ROI, Campaign
// ROI, the funnel, attribution), so Home and the reports agree. A short per-company cache keeps Home
// fast; "Refresh" skips it (WD-120).
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { isUuid } from '../contacts/contact-input.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { LeadRoiService, moneyText, roiOf, units } from '../leads/lead-roi.service.js';
import { AnalyticsService, percent } from './analytics.service.js';

const DAY_MS = 86_400_000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const DEFAULT_DAYS = 30;
/** The dashboard widgets' data parts (the figures are always there). */
export const PARTS = ['campaigns', 'funnel', 'attribution'] as const;
export type Part = (typeof PARTS)[number];

/** How long a company's figures are kept (tests set 0). WD-120. */
export const HOME_CACHE = { ttlMs: process.env.VITEST ? 0 : 60_000, maxEntries: 200 };

/** One figure: this period, the period before, and the change. */
export type Figure = { value: string | null; previous: string | null; change: string | null; direction: 'up' | 'down' | 'flat' | null; unit: 'count' | 'money' | 'percent' };

const shiftDate = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
const validDate = (text: unknown): text is string => typeof text === 'string' && DATE.test(text) && !Number.isNaN(Date.parse(`${text}T00:00:00Z`)) && new Date(`${text}T00:00:00Z`).toISOString().slice(0, 10) === text;

/** The change from `before` to `now` in % (1 decimal, half up), or null when there was nothing before. */
export function changePercent(now: bigint, before: bigint): string | null {
  if (before <= 0n) return null;
  const diff = now - before;
  const negative = diff < 0n;
  const abs = negative ? -diff : diff;
  const tenths = (abs * 2000n + before) / (2n * before);
  return `${negative && tenths > 0n ? '-' : ''}${tenths / 10n}.${tenths % 10n}`;
}

/**
 * The difference between two percentages ("12.5" − "10.0" → "2.5" points), with as many decimals
 * as the values themselves (CW-10: a rate with one decimal changes by one decimal, ROI by two).
 */
export function changePoints(now: string | null, before: string | null): string | null {
  if (now === null || before === null) return null;
  const decimals = Math.min(2, Math.max(now.split('.')[1]?.length ?? 0, before.split('.')[1]?.length ?? 0));
  const hundredths = (text: string) => {
    const [whole = '0', fraction = ''] = text.replace('-', '').split('.');
    const value = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0').slice(0, 2));
    return text.startsWith('-') ? -value : value;
  };
  const diff = hundredths(now) - hundredths(before);
  const negative = diff < 0n;
  const abs = negative ? -diff : diff;
  const fraction = (abs % 100n).toString().padStart(2, '0').slice(0, decimals);
  return `${negative ? '-' : ''}${abs / 100n}${decimals ? `.${fraction}` : ''}`;
}

const directionOf = (change: string | null): Figure['direction'] => (change === null ? null : /^-/.test(change) ? 'down' : /^0(\.0+)?$/.test(change) ? 'flat' : 'up');

function countFigure(now: number, before: number | null): Figure {
  const change = before === null ? null : changePercent(BigInt(now), BigInt(before));
  return { value: String(now), previous: before === null ? null : String(before), change, direction: before === null ? null : before === 0 && now > 0 ? 'up' : directionOf(change), unit: 'count' };
}

function moneyFigure(now: bigint | null, before: bigint | null, currency: string): Figure {
  const change = now === null || before === null ? null : changePercent(now, before);
  return { value: now === null ? null : moneyText(now, currency), previous: before === null ? null : moneyText(before, currency), change, direction: now !== null && before === 0n && now > 0n ? 'up' : directionOf(change), unit: 'money' };
}

function percentFigure(now: string | null, before: string | null): Figure {
  const change = changePoints(now, before);
  return { value: now, previous: before, change, direction: directionOf(change), unit: 'percent' };
}

/** `won`: won deals among the period's leads (the cohort, WD-87); `closedWon`: deals closed as won in the period (CW-7). */
type PeriodCounts = { leads: number; mqls: number; sqls: number; won: number; closedWon: number; emailSent: number; emailOpened: number; emailClicked: number; whatsappSent: number; whatsappRead: number };
type PeriodMoney = Map<string, { spend: bigint; revenue: bigint; budget: bigint | null; budgetSpent: bigint }>;
type Period = { from: string; to: string; counts: PeriodCounts; money: PeriodMoney; revenueSource: 'mkt' | 'finance'; financeNote: string | null };

@Injectable()
export class HomeFiguresService {
  private readonly cache = new Map<string, { at: number; value: unknown }>();

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(LeadRoiService) private readonly roi: LeadRoiService,
    @Inject(AnalyticsService) private readonly analytics: AnalyticsService,
  ) {}

  /** The period asked for (default the last 30 days up to today, company time zone) and the one before it. */
  private async periods(client: pg.PoolClient, query: Record<string, unknown>) {
    const today = (await client.query<{ today: string }>(`SELECT (now() AT TIME ZONE time_zone)::date::text AS today FROM tenant.companies`)).rows[0]!.today;
    const to = query.to === undefined || query.to === '' ? today : query.to;
    if (!validDate(to)) throw ApiError.invalidFields([{ field: 'to', code: 'field_invalid' }]);
    const from = query.from === undefined || query.from === '' ? shiftDate(to, -(DEFAULT_DAYS - 1)) : query.from;
    if (!validDate(from)) throw ApiError.invalidFields([{ field: 'from', code: 'field_invalid' }]);
    const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS) + 1;
    if (days < 1 || days > 366) throw ApiError.invalidFields([{ field: 'to', code: 'field_invalid' }]);
    const previousTo = shiftDate(from, -1);
    return { from, to, days, previous: { from: shiftDate(previousTo, -(days - 1)), to: previousTo } };
  }

  /** GET /v1/analytics/home?from&to&brandId&parts=campaigns,funnel,attribution&refresh=1 */
  async home(company: CompanyContext, query: Record<string, unknown>) {
    const brandId = query.brandId === undefined || query.brandId === null || query.brandId === '' ? null : query.brandId;
    if (brandId !== null && (!isUuid(brandId) || !mayUseBrand(company, brandId))) throw ApiError.notFound();
    const parts = String(query.parts ?? '')
      .split(',')
      .filter((part): part is Part => (PARTS as readonly string[]).includes(part));
    const moneyVisible = can(company, 'budget:view');
    const key = JSON.stringify([company.tenantId, company.brandIds, brandId, query.from ?? '', query.to ?? '', [...new Set(parts)].sort(), moneyVisible, can(company, 'contacts:view')]);
    const hit = this.cache.get(key);
    if (hit && query.refresh !== '1' && Date.now() - hit.at < HOME_CACHE.ttlMs) return { ...(hit.value as object), cached: true };

    const started = performance.now();
    const base = await this.database.inTenant(company.tenantId, async (client) => {
      if (brandId && !(await client.query(`SELECT 1 FROM tenant.brands WHERE id = $1 AND status = 'active'`, [brandId])).rowCount) throw ApiError.notFound();
      const range = await this.periods(client, query);
      const now = await this.period(client, company, { from: range.from, to: range.to, brandId });
      const before = await this.period(client, company, { ...range.previous, brandId });
      const journeys = Number(
        (await client.query<{ n: string }>(`SELECT count(*)::text AS n FROM journeys.journeys WHERE status = 'live' AND brand_id = ANY($1::uuid[])`, [now.brandIds])).rows[0]!.n,
      );
      return { range, now, before, journeys };
    });
    const { range, now, before, journeys } = base;
    const counts = {
      leads: countFigure(now.period.counts.leads, before.period.counts.leads),
      mqls: countFigure(now.period.counts.mqls, before.period.counts.mqls),
      sqls: countFigure(now.period.counts.sqls, before.period.counts.sqls),
      mqlToSql: percentFigure(percent(now.period.counts.sqls, now.period.counts.mqls), percent(before.period.counts.sqls, before.period.counts.mqls)),
      won: countFigure(now.period.counts.won, before.period.counts.won),
      emailSent: countFigure(now.period.counts.emailSent, before.period.counts.emailSent),
      emailOpenRate: percentFigure(percent(now.period.counts.emailOpened, now.period.counts.emailSent), percent(before.period.counts.emailOpened, before.period.counts.emailSent)),
      emailClickRate: percentFigure(percent(now.period.counts.emailClicked, now.period.counts.emailSent), percent(before.period.counts.emailClicked, before.period.counts.emailSent)),
      whatsappSent: countFigure(now.period.counts.whatsappSent, before.period.counts.whatsappSent),
      whatsappReadRate: percentFigure(percent(now.period.counts.whatsappRead, now.period.counts.whatsappSent), percent(before.period.counts.whatsappRead, before.period.counts.whatsappSent)),
      activeJourneys: countFigure(journeys, null),
    };
    // Money: one block per currency (the company's own first), only with budget:view.
    const currencies = [...new Set([now.companyCurrency, ...now.period.money.keys(), ...before.period.money.keys()])];
    const money = moneyVisible
      ? currencies
          .map((currency) => {
            const a = now.period.money.get(currency) ?? { spend: 0n, revenue: 0n, budget: null, budgetSpent: 0n };
            const b = before.period.money.get(currency) ?? { spend: 0n, revenue: 0n, budget: null, budgetSpent: 0n };
            const leadsA = now.period.counts.leads;
            const leadsB = before.period.counts.leads;
            const cpl = (spend: bigint, leads: number) => (spend > 0n && leads > 0 ? spend / BigInt(leads) : null);
            return {
              currency,
              spend: moneyFigure(a.spend, b.spend, currency),
              // CW-9 (WD-129): leads have no currency (WD-91), so cost per lead is the company
              // currency's spend ÷ every lead of the period, shown only in the company currency.
              costPerLead: currency === now.companyCurrency ? moneyFigure(cpl(a.spend, leadsA), cpl(b.spend, leadsB), currency) : null,
              revenue: moneyFigure(a.revenue, b.revenue, currency),
              // CW-10: ROI rounded half up, as everywhere else (WD-87).
              roi: percentFigure(roiOf(a.revenue, a.spend), roiOf(b.revenue, b.spend)),
              budget: a.budget === null ? null : moneyText(a.budget, currency),
              budgetUsed: percentFigure(a.budget === null ? null : percent(a.budgetSpent, a.budget), b.budget === null ? null : percent(b.budgetSpent, b.budget)),
              active: a.spend > 0n || a.revenue > 0n || b.spend > 0n || b.revenue > 0n || a.budget !== null,
            };
          })
          .filter((block) => block.currency === now.companyCurrency || block.active)
          .map(({ active: _active, ...block }) => block)
      : [];
    const empty = now.period.counts.leads + before.period.counts.leads + now.period.counts.emailSent + now.period.counts.whatsappSent + journeys === 0 && ![...now.period.money.values()].some((item) => item.spend > 0n || item.revenue > 0n || item.budget !== null);

    const extra: Record<string, unknown> = {};
    const query2 = { from: range.from, to: range.to, ...(brandId ? { brandId } : {}) };
    if (parts.includes('campaigns')) extra.campaigns = this.topCampaigns(now.campaignTable, moneyVisible);
    if (parts.includes('funnel')) {
      const funnel = await this.analytics.funnel(company, query2);
      extra.funnel = { stages: funnel.stages.map((stage) => ({ key: stage.key, count: stage.count, rate: stage.rate, level: stage.level })), overall: funnel.overall };
    }
    if (parts.includes('attribution')) {
      const attribution = await this.analytics.attribution(company, { ...query2, by: 'channel' });
      const model = attribution.models.find((each) => each.model === attribution.model)!;
      const rows = model.rows.filter((row) => Number(row.leads) > 0).sort((a, b) => Number(b.leads) - Number(a.leads)).slice(0, 6);
      extra.attribution = { model: attribution.model, total: model.total.leads, rows: rows.map((row) => ({ key: row.key, leads: row.leads, level: percent(BigInt(row.leads.replace('.', '')), BigInt(model.total.leads.replace('.', '')) || 1n) ?? '0' })) };
    }

    const value = {
      from: range.from,
      to: range.to,
      days: range.days,
      previous: range.previous,
      brandId,
      brands: now.brands,
      timeZone: now.timeZone,
      companyCurrency: now.companyCurrency,
      moneyVisible,
      revenueSource: now.period.revenueSource,
      financeNote: now.period.financeNote,
      empty,
      counts,
      money,
      ...extra,
      tookMs: Math.round(performance.now() - started),
    };
    if (HOME_CACHE.ttlMs > 0) {
      if (this.cache.size >= HOME_CACHE.maxEntries) this.cache.delete(this.cache.keys().next().value!);
      this.cache.set(key, { at: Date.now(), value });
    }
    return { ...value, cached: false };
  }

  /** Top campaigns by leads (money only with budget:view). */
  private topCampaigns(table: CampaignTable | null, moneyVisible: boolean) {
    if (!table) return { currency: null, rows: [] };
    const rows = table.rows
      .filter((row) => row.key !== '_none' && row.key !== '_unattributed' && (row.leads > 0 || units(row.cost) > 0n || units(row.revenue) > 0n))
      .sort((a, b) => b.leads - a.leads || Number(units(b.revenue) - units(a.revenue)))
      .slice(0, 5);
    const max = rows.reduce((top, row) => Math.max(top, row.leads), 0);
    return {
      currency: moneyVisible ? table.currency : null,
      rows: rows.map((row) => ({ key: row.key, label: row.label, leads: row.leads, sqls: row.sqls, won: row.won, level: max ? (percent(row.leads, max) ?? '0') : '0', ...(moneyVisible ? { spend: row.cost, revenue: row.revenue, roi: row.roi } : {}) })),
    };
  }

  /** One period's figures (inside the company's transaction). */
  private async period(client: pg.PoolClient, company: CompanyContext, query: { from: string; to: string; brandId: string | null }) {
    const cohort = await this.roi.collect(client, company, query.brandId ? query : { from: query.from, to: query.to });
    const report = await this.roi.buildFrom(client, company, { ...query, by: 'campaign' }, cohort);
    const money: PeriodMoney = new Map();
    for (const table of report.tables) money.set(table.currency, { spend: units(table.total.cost), revenue: units(table.total.revenue), budget: null, budgetSpent: 0n });
    // Budget used: the budgets of the campaigns running in the period (not drafts or archived), and
    // what was spent on them up to the period's end, per currency (Campaign ROI's budget column).
    const everyBrand = !query.brandId && company.brandIds === null;
    const budgets = await client.query<{ currency: string; budget: string; spent: string }>(
      `SELECT c.currency, sum(c.budget)::text AS budget,
              coalesce(sum((SELECT sum(e.amount) FROM spend.entries e WHERE e.campaign_id = c.id AND e.status = 'actual' AND NOT e.removed AND e.currency = c.currency AND e.entry_date <= $2::date)), 0)::text AS spent
         FROM campaigns.campaigns c
        WHERE c.budget IS NOT NULL AND c.status NOT IN ('draft', 'archived')
          AND (c.starts_on IS NULL OR c.starts_on <= $2::date) AND (c.ends_on IS NULL OR c.ends_on >= $1::date)
          AND (c.brand_id = ANY($3::uuid[]) OR ($4::boolean AND c.brand_id IS NULL))
        GROUP BY c.currency`,
      [query.from, query.to, cohort.brandIds, everyBrand],
    );
    for (const row of budgets.rows) {
      const currency = row.currency.trim();
      const item = money.get(currency) ?? { spend: 0n, revenue: 0n, budget: null, budgetSpent: 0n };
      item.budget = units(row.budget);
      item.budgetSpent = units(row.spent);
      money.set(currency, item);
    }
    const tz = cohort.tz.replace(/'/g, '');
    const start = `($1::date::timestamp AT TIME ZONE '${tz}')`;
    const end = `(($2::date + 1)::timestamp AT TIME ZONE '${tz}')`;
    const email = (
      await client.query<{ sent: number; opened: number; clicked: number }>(
        `SELECT count(*) FILTER (WHERE status = 'sent')::int AS sent, count(*) FILTER (WHERE status = 'sent' AND opened_at IS NOT NULL)::int AS opened, count(*) FILTER (WHERE status = 'sent' AND clicked_at IS NOT NULL)::int AS clicked
           FROM email.send_messages WHERE brand_id = ANY($3::uuid[]) AND sent_at >= ${start} AND sent_at < ${end}`,
        [query.from, query.to, cohort.brandIds],
      )
    ).rows[0]!;
    const whatsapp = (
      await client.query<{ sent: number; read: number }>(
        `SELECT count(*)::int AS sent, count(*) FILTER (WHERE status = 'read')::int AS read
           FROM messaging.messages WHERE channel = 'whatsapp' AND kind = 'campaign' AND status IN ('sent', 'delivered', 'read') AND brand_id = ANY($3::uuid[]) AND created_at >= ${start} AND created_at < ${end}`,
        [query.from, query.to, cohort.brandIds],
      )
    ).rows[0]!;
    const closedWon = Number(
      (
        await client.query<{ n: string }>(
          `SELECT count(*)::text AS n FROM pipeline.records WHERE kind = 'lead' AND status = 'won' AND brand_id = ANY($3::uuid[]) AND coalesce(closed_at, updated_at) >= ${start} AND coalesce(closed_at, updated_at) < ${end}`,
          [query.from, query.to, cohort.brandIds],
        )
      ).rows[0]!.n,
    );
    const counts: PeriodCounts = {
      leads: cohort.leads.length,
      mqls: cohort.leads.filter((lead) => lead.mql).length,
      sqls: cohort.leads.filter((lead) => lead.sql).length,
      won: cohort.leads.filter((lead) => lead.won).length,
      closedWon,
      emailSent: email.sent,
      emailOpened: email.opened,
      emailClicked: email.clicked,
      whatsappSent: whatsapp.sent,
      whatsappRead: whatsapp.read,
    };
    const campaignTable = (report.tables.find((table) => table.currency === cohort.companyCurrency) ?? report.tables[0] ?? null) as CampaignTable | null;
    return {
      brands: cohort.brands,
      brandIds: cohort.brandIds,
      timeZone: cohort.tz,
      companyCurrency: cohort.companyCurrency,
      campaignTable,
      period: { from: query.from, to: query.to, counts, money, revenueSource: cohort.revenueSource, financeNote: cohort.financeNote } satisfies Period,
    };
  }

  /**
   * M10-05: the aggregated figures of a period for the Analyst agent: totals per currency, per
   * campaign and per lead source. Counts and amounts only: no person, no contact detail.
   */
  async aggregate(company: CompanyContext, from: string, to: string) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const now = await this.period(client, company, { from, to, brandId: null });
      const cohort = await this.roi.collect(client, company, { from, to });
      const bySource = await this.roi.buildFrom(client, company, { from, to, by: 'source' }, cohort);
      const byCampaign = await this.roi.buildFrom(client, company, { from, to, by: 'campaign' }, cohort);
      const rowsOf = (tables: typeof bySource.tables) =>
        tables.flatMap((table) =>
          table.rows
            .filter((row) => row.leads > 0 || units(row.cost) > 0n || units(row.revenue) > 0n)
            .map((row) => ({ key: row.key, name: row.label, currency: table.currency, leads: row.leads, mqls: row.mqls, sqls: row.sqls, won: row.won, spend: row.cost, revenue: row.revenue, costPerLead: row.costPerLead, roi: row.roi })),
        );
      return {
        from,
        to,
        companyCurrency: now.companyCurrency,
        revenueSource: now.period.revenueSource,
        counts: now.period.counts,
        money: [...now.period.money.entries()].map(([currency, item]) => ({ currency, spend: moneyText(item.spend, currency), revenue: moneyText(item.revenue, currency), budget: item.budget === null ? null : moneyText(item.budget, currency), budgetUsed: item.budget === null ? null : percent(item.budgetSpent, item.budget) })),
        campaigns: rowsOf(byCampaign.tables).filter((row) => !row.key.startsWith('_')),
        sources: rowsOf(bySource.tables).filter((row) => !row.key.startsWith('_')),
        activeJourneys: Number((await client.query<{ n: string }>(`SELECT count(*)::text AS n FROM journeys.journeys WHERE status = 'live'`)).rows[0]!.n),
      };
    });
  }
}

type CampaignTable = { currency: string; rows: { key: string; label: string | null; leads: number; sqls: number; won: number; cost: string; revenue: string; roi: string | null }[] };
