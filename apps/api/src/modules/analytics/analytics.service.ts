// M10: Analytics & ROI.
//  - M10-04 attribution: the touchpoints of each lead's contact in the lookback window share the
//    lead's conversions (lead, MQL, SQL, won deal and its revenue) by the chosen model; credits are
//    integers that add up to exactly the conversion (WD-115); currencies are never mixed (WD-87).
//  - M10-03 campaign ROI: Cost per lead & ROI (M08-10) by campaign is the base — the same cohort,
//    costs and revenue (Won amounts, or WHIN-Finance's paid invoices when linked) — with leads, MQL,
//    SQL, won deals and revenue credited by the chosen model; budget, ROI and ROAS per campaign.
//  - M10-02 funnel: page views → leads → MQL → SQL → won → paid (WHIN-Finance) with conversion,
//    drop-off, time between stages and cohorts by entry week or month.
// Everything works without WHIN-Finance and WHIN-CRM (ADR-0002) and says where each figure comes from.
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { csvCell } from '../../security/csv-cell.js';
import { AuditService } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { type Cohort, type CohortLead, LeadRoiService, localDate, moneyText, roiOf, units } from '../leads/lead-roi.service.js';
import { SOURCES } from '../leads/pipeline-rules.js';
import { allocate, COUNT_UNIT, countText, HALF_LIFE_DAYS, inWindow, isModel, type Model, MODELS, weightsOf } from './attribution-rules.js';
import { CHANNELS, channelOfLead, loadTouches, type Touch } from './touchpoints.js';
import { type Path, pathWeights, readiness, type Readiness, removalEffects, weightsByKey } from '../attribution/markov-rules.js';

const DAY_MS = 86_400_000;
const NO_CAMPAIGN = '_none';
const NO_TOUCH = '_no_touch';
const DEFAULT_SETTINGS = { lookbackDays: 30, includeSends: false, defaultModel: 'linear' as Model };

type By = 'campaign' | 'channel';
type Settings = { lookbackDays: number; includeSends: boolean; defaultModel: Model; updatedBy: string | null; updatedAt: string | null };
/** Credits of one key: counts in hundredths (all currencies), won deals and revenue per currency (revenue in ten-thousandths). */
type Credits = { leads: bigint; mqls: bigint; sqls: bigint; won: Map<string, bigint>; revenue: Map<string, bigint> };
type ModelResult = Map<string, Credits>;
/** M28-01: the rule-based models and the data-driven one (not a setting: it needs enough data). */
type AnyModel = Model | 'data_driven';
const DATA_STAGES = ['won', 'sql', 'mql'] as const;
type DataStage = (typeof DATA_STAGES)[number];
type DataDriven = { stage: DataStage; paths: Path[]; ready: Readiness; weights: Map<string, bigint> | null; effects: { key: string; effect: number; share: number }[] };

/** "0.4567" → "45.7" (a 0..1 share as a percentage with one decimal). */
const percentOf = (value: number) => (Math.round(value * 1000) / 10).toFixed(1);

const emptyCredits = (): Credits => ({ leads: 0n, mqls: 0n, sqls: 0n, won: new Map(), revenue: new Map() });
const addTo = (map: Map<string, bigint>, currency: string, value: bigint) => map.set(currency, (map.get(currency) ?? 0n) + value);

function decimalsOf(currency: string): number {
  return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
}

/** Revenue is shared in the currency's smallest unit (paise, fils) when the amount is exact to it, so the shown parts add up. */
function shareMoney(amount: bigint, currency: string, weights: bigint[]): bigint[] {
  const step = 10n ** BigInt(4 - decimalsOf(currency));
  if (amount % step !== 0n) return allocate(amount, weights);
  return allocate(amount / step, weights).map((part) => part * step);
}

/** A percentage with one decimal, rounded half up, from integers. Null when there is nothing to divide by. */
export function percent(part: bigint | number, whole: bigint | number): string | null {
  const p = BigInt(part);
  const w = BigInt(whole);
  if (w <= 0n) return null;
  const tenths = (p * 2000n + w) / (2n * w);
  return `${tenths / 10n}.${tenths % 10n}`;
}

/** Return on ad spend: revenue ÷ spend, two decimals (rounded down). Null without spend or revenue. */
export function roasOf(revenue: bigint, cost: bigint): string | null {
  if (cost <= 0n || revenue <= 0n) return null;
  const hundredths = (revenue * 100n) / cost;
  return `${hundredths / 100n}.${(hundredths % 100n).toString().padStart(2, '0')}`;
}

/** Median of whole milliseconds, as days with one decimal. Null for no values. */
function medianDays(values: number[]): string | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const ms = sorted.length % 2 ? sorted[middle]! : Math.floor((sorted[middle - 1]! + sorted[middle]!) / 2);
  const tenths = Math.round(ms / (DAY_MS / 10));
  return `${Math.floor(tenths / 10)}.${tenths % 10}`;
}

/** The Monday of a date's week (ISO week). */
function mondayOf(date: string): string {
  const day = new Date(`${date}T00:00:00Z`);
  const offset = (day.getUTCDay() + 6) % 7;
  day.setUTCDate(day.getUTCDate() - offset);
  return day.toISOString().slice(0, 10);
}

/** The times a lead reached each stage (ms). */
function stageTimes(lead: CohortLead) {
  const created = lead.created_at.getTime();
  const mql = lead.mql ? (lead.mql_at?.getTime() ?? created) : null;
  const sql = lead.sql ? (lead.sql_at?.getTime() ?? mql ?? created) : null;
  const won = lead.won ? (lead.closed_at?.getTime() ?? lead.updated_at.getTime()) : null;
  return { created, mql, sql, won };
}

/** The lead's own touchpoint (its source, channel and campaign at the time it was created). */
function ownTouch(lead: CohortLead): Touch {
  return {
    id: `lead:${lead.id}`,
    at: lead.created_at.getTime(),
    contactId: lead.contact_id,
    brandId: lead.brand_id,
    kind: 'lead',
    channel: channelOfLead(lead.source, lead.channel, lead.utm?.utm_medium, lead.utm?.utm_source),
    campaignId: lead.campaign_id,
  };
}

@Injectable()
export class AnalyticsService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(LeadRoiService) private readonly roi: LeadRoiService,
  ) {}

  // ------------------------------------------------------------ settings

  private async readSettings(client: pg.PoolClient): Promise<Settings> {
    const row = (await client.query<{ lookback_days: number; include_sends: boolean; default_model: string; updated_by_name: string; updated_at: Date }>(`SELECT lookback_days, include_sends, default_model, updated_by_name, updated_at FROM analytics.settings`)).rows[0];
    if (!row) return { ...DEFAULT_SETTINGS, updatedBy: null, updatedAt: null };
    return { lookbackDays: row.lookback_days, includeSends: row.include_sends, defaultModel: isModel(row.default_model) ? row.default_model : 'linear', updatedBy: row.updated_by_name || null, updatedAt: row.updated_at.toISOString() };
  }

  /** GET /v1/analytics/settings */
  async settings(company: CompanyContext) {
    return this.database.inTenant(company.tenantId, async (client) => ({ ...(await this.readSettings(client)), halfLifeDays: HALF_LIFE_DAYS, models: MODELS, canEdit: can(company, 'company:edit') }));
  }

  /** PUT /v1/analytics/settings { lookbackDays?, includeSends?, defaultModel? } (company:edit). Audited. */
  async updateSettings(company: CompanyContext, body: unknown) {
    if (!can(company, 'company:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['lookbackDays', 'includeSends', 'defaultModel']);
    const problems: FieldProblem[] = [];
    if (input.lookbackDays !== undefined && !(Number.isInteger(input.lookbackDays) && (input.lookbackDays as number) >= 1 && (input.lookbackDays as number) <= 365)) problems.push({ field: 'lookbackDays', code: 'field_invalid' });
    if (input.includeSends !== undefined && typeof input.includeSends !== 'boolean') problems.push({ field: 'includeSends', code: 'field_invalid' });
    if (input.defaultModel !== undefined && !isModel(input.defaultModel)) problems.push({ field: 'defaultModel', code: 'invalid_choice' });
    if (problems.length) throw ApiError.invalidFields(problems);
    return this.database.inTenant(company.tenantId, async (client) => {
      const existing = (await client.query(`SELECT 1 FROM analytics.settings FOR UPDATE`)).rowCount;
      const before = await this.readSettings(client);
      const next = { lookbackDays: (input.lookbackDays as number | undefined) ?? before.lookbackDays, includeSends: (input.includeSends as boolean | undefined) ?? before.includeSends, defaultModel: (input.defaultModel as Model | undefined) ?? before.defaultModel };
      await client.query(
        `INSERT INTO analytics.settings (lookback_days, include_sends, default_model, updated_by, updated_by_name, updated_at) VALUES ($1, $2, $3, $4, $5, now())
         ON CONFLICT (tenant_id) DO UPDATE SET lookback_days = EXCLUDED.lookback_days, include_sends = EXCLUDED.include_sends, default_model = EXCLUDED.default_model, updated_by = EXCLUDED.updated_by, updated_by_name = EXCLUDED.updated_by_name, updated_at = now()`,
        [next.lookbackDays, next.includeSends, next.defaultModel, company.userId, company.userName],
      );
      await this.audit.record(client, {
        action: existing ? 'update' : 'create',
        record: { type: 'analytics_settings', id: company.tenantId, label: 'attribution' },
        ...(existing ? { before: { lookbackDays: before.lookbackDays, includeSends: before.includeSends, defaultModel: before.defaultModel } } : {}),
        after: next,
      });
      return { ...(await this.readSettings(client)), halfLifeDays: HALF_LIFE_DAYS, models: MODELS, canEdit: true };
    });
  }

  // ------------------------------------------------------------ shared

  /** The brand filter: a brand the person may see, else 404 (another company's brand is never named). */
  private async checkBrand(client: pg.PoolClient, company: CompanyContext, brandId: unknown): Promise<void> {
    if (brandId === undefined || brandId === null || brandId === '') return;
    if (!isUuid(brandId) || !mayUseBrand(company, brandId)) throw ApiError.notFound();
    if (!(await client.query(`SELECT 1 FROM tenant.brands WHERE id = $1 AND status = 'active'`, [brandId])).rowCount) throw ApiError.notFound();
  }

  private lookback(query: Record<string, unknown>, settings: Settings): number {
    if (query.lookbackDays === undefined || query.lookbackDays === '') return settings.lookbackDays;
    const value = Number(query.lookbackDays);
    if (!Number.isInteger(value) || value < 1 || value > 365) throw ApiError.invalidFields([{ field: 'lookbackDays', code: 'field_invalid' }]);
    return value;
  }

  private model(query: Record<string, unknown>, settings: Settings): Model {
    if (query.model === undefined || query.model === '') return settings.defaultModel;
    if (!isModel(query.model)) throw ApiError.invalidFields([{ field: 'model', code: 'invalid_choice' }]);
    return query.model;
  }

  /** Campaign names (and budgets) by id. */
  private async campaigns(client: pg.PoolClient, ids: string[]) {
    if (!ids.length) return new Map<string, { name: string; budget: string | null; currency: string; brandId: string | null }>();
    const { rows } = await client.query<{ id: string; name: string; budget: string | null; currency: string; brand_id: string | null }>(`SELECT id, name, budget::text AS budget, currency, brand_id FROM campaigns.campaigns WHERE id = ANY($1::uuid[])`, [ids]);
    return new Map(rows.map((row) => [row.id, { name: row.name, budget: row.budget, currency: row.currency.trim(), brandId: row.brand_id }]));
  }

  /** The touchpoints of every lead of the cohort, in time order, per lead (its own touch always included). */
  private async touchesOf(client: pg.PoolClient, cohort: Cohort, lookbackDays: number, includeSends: boolean): Promise<{ perLead: Map<string, Touch[]>; count: number }> {
    const contactIds = [...new Set(cohort.leads.map((lead) => lead.contact_id).filter((id): id is string => id !== null))];
    const perLead = new Map<string, Touch[]>();
    if (!cohort.leads.length) return { perLead, count: 0 };
    const earliest = Math.min(...cohort.leads.map((lead) => lead.created_at.getTime())) - lookbackDays * DAY_MS;
    const latest = Math.max(...cohort.leads.map((lead) => Object.values(stageTimes(lead)).reduce<number>((top, at) => (at !== null && at > top ? at : top), 0)));
    const all = await loadTouches(client, { contactIds, brandIds: [...new Set(cohort.leads.map((lead) => lead.brand_id))], from: new Date(earliest), to: new Date(latest), includeSends });
    const byContact = new Map<string, Touch[]>();
    for (const touch of all) {
      if (!touch.contactId) continue;
      const list = byContact.get(touch.contactId) ?? [];
      list.push(touch);
      byContact.set(touch.contactId, list);
    }
    const seen = new Set<string>();
    for (const lead of cohort.leads) {
      const own = ownTouch(lead);
      const list = (lead.contact_id ? (byContact.get(lead.contact_id) ?? []) : []).filter((touch) => touch.id !== own.id && (touch.brandId === null || touch.brandId === lead.brand_id));
      const touches = [...list, own].sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      perLead.set(lead.id, touches);
      for (const touch of touches) seen.add(touch.id);
    }
    return { perLead, count: seen.size };
  }

  /** Credits every conversion of the cohort under one model, by campaign or channel. */
  private attribute(cohort: Cohort, perLead: Map<string, Touch[]>, model: AnyModel, by: By, lookbackDays: number, learned: Map<string, bigint> | null = null): ModelResult {
    const result: ModelResult = new Map();
    const keyOf = (touch: Touch) => (by === 'campaign' ? (touch.campaignId ?? NO_CAMPAIGN) : touch.channel);
    const credits = (key: string) => {
      let found = result.get(key);
      if (!found) result.set(key, (found = emptyCredits()));
      return found;
    };
    for (const lead of cohort.leads) {
      const touches = perLead.get(lead.id) ?? [ownTouch(lead)];
      const own = touches.find((touch) => touch.id === `lead:${lead.id}`) ?? ownTouch(lead);
      const times = stageTimes(lead);
      // Shares `value` for a conversion at `at` and hands each touchpoint's part to `give`.
      const share = (at: number, value: bigint, give: (key: string, part: bigint) => void, money?: string) => {
        if (model === 'recorded') return give(keyOf(own), value);
        const window = inWindow(touches, at, lookbackDays);
        if (!window.length) return give(NO_TOUCH, value);
        const weights = model === 'data_driven' ? pathWeights(window.map(keyOf), learned ?? new Map()) : weightsOf(model, window, at);
        const parts = money ? shareMoney(value, money, weights) : allocate(value, weights);
        window.forEach((touch, index) => {
          if (parts[index]! !== 0n) give(keyOf(touch), parts[index]!);
        });
      };
      share(times.created, COUNT_UNIT, (key, part) => (credits(key).leads += part));
      if (times.mql !== null) share(times.mql, COUNT_UNIT, (key, part) => (credits(key).mqls += part));
      if (times.sql !== null) share(times.sql, COUNT_UNIT, (key, part) => (credits(key).sqls += part));
      if (times.won !== null) {
        const currency = cohort.wonCurrencyOf(lead);
        share(times.won, COUNT_UNIT, (key, part) => addTo(credits(key).won, currency, part));
        for (const money of cohort.revenueOf(lead)) share(times.won, money.amount, (key, part) => addTo(credits(key).revenue, money.currency, part), money.currency);
      }
    }
    return result;
  }

  /**
   * M28-01 (WD-400): learns the data-driven weights from the cohort's real paths. A lead's path is
   * its touchpoints in the lookback window before it reached the stage (converting) or before its
   * last touchpoint (not converting). The deepest stage with enough paths is used: won, SQL, MQL.
   */
  private learnDataDriven(cohort: Cohort, perLead: Map<string, Touch[]>, by: By, lookbackDays: number): DataDriven {
    const keyOf = (touch: Touch) => (by === 'campaign' ? (touch.campaignId ?? NO_CAMPAIGN) : touch.channel);
    let found: DataDriven | null = null;
    for (const stage of DATA_STAGES) {
      const paths: Path[] = cohort.leads.map((lead) => {
        const touches = perLead.get(lead.id) ?? [ownTouch(lead)];
        const at = stageTimes(lead)[stage];
        const end = at ?? touches.reduce((top, touch) => (touch.at > top ? touch.at : top), 0);
        return { keys: inWindow(touches, end, lookbackDays).map(keyOf), converted: at !== null };
      });
      // Review fix: the "no campaign" placeholder is not a second campaign.
      const ready = readiness(paths, [NO_CAMPAIGN, NO_TOUCH]);
      found = { stage, paths, ready, weights: null, effects: [] };
      if (ready.status === 'ready') break;
    }
    if (found!.ready.status === 'ready') {
      const learned = removalEffects(found!.paths);
      found!.weights = weightsByKey(learned);
      found!.effects = learned.effects;
    }
    return found!;
  }

  // ------------------------------------------------------------ M10-04 attribution

  /** GET /v1/analytics/attribution?from&to&brandId&by=campaign|channel&model&lookbackDays */
  async attribution(company: CompanyContext, query: Record<string, unknown>) {
    return this.database.inTenant(company.tenantId, async (client) => {
      await this.checkBrand(client, company, query.brandId);
      const settings = await this.readSettings(client);
      const lookbackDays = this.lookback(query, settings);
      const model = this.model(query, settings);
      const by: By = query.by === 'channel' ? 'channel' : 'campaign';
      const cohort = await this.roi.collect(client, company, query);
      const { perLead, count } = await this.touchesOf(client, cohort, lookbackDays, settings.includeSends);
      const results = new Map<AnyModel, ModelResult>(MODELS.map((each) => [each, this.attribute(cohort, perLead, each, by, lookbackDays)]));
      // M28-01: the data-driven model, beside the others, only when the paths are enough (WD-400).
      const learned = this.learnDataDriven(cohort, perLead, by, lookbackDays);
      if (learned.weights) results.set('data_driven', this.attribute(cohort, perLead, 'data_driven', by, lookbackDays, learned.weights));
      const keys = new Set<string>();
      for (const result of results.values()) for (const key of result.keys()) keys.add(key);
      const names = by === 'campaign' ? await this.campaigns(client, [...keys].filter(isUuid)) : new Map();
      const currencies = new Set<string>([cohort.companyCurrency]);
      for (const result of results.values()) for (const item of result.values()) for (const currency of [...item.won.keys(), ...item.revenue.keys()]) currencies.add(currency);
      const order = [...keys].sort((a, b) => (a.startsWith('_') ? 1 : 0) - (b.startsWith('_') ? 1 : 0) || (by === 'channel' ? CHANNELS.indexOf(a as never) - CHANNELS.indexOf(b as never) : (names.get(a)?.name ?? a).localeCompare(names.get(b)?.name ?? b)));
      // MF-1 (WD-125): revenue only with budget:view; counts and won-deal credits for everyone.
      const moneyVisible = can(company, 'budget:view');
      const view = (item: Credits) => ({
        leads: countText(item.leads),
        mqls: countText(item.mqls),
        sqls: countText(item.sqls),
        won: Object.fromEntries([...currencies].map((currency) => [currency, countText(item.won.get(currency) ?? 0n)])),
        ...(moneyVisible ? { revenue: Object.fromEntries([...currencies].map((currency) => [currency, moneyText(item.revenue.get(currency) ?? 0n, currency)])) } : {}),
      });
      const models = [...results.keys()].map((each) => {
        const result = results.get(each)!;
        const total = emptyCredits();
        for (const item of result.values()) {
          total.leads += item.leads;
          total.mqls += item.mqls;
          total.sqls += item.sqls;
          for (const [currency, value] of item.won) addTo(total.won, currency, value);
          for (const [currency, value] of item.revenue) addTo(total.revenue, currency, value);
        }
        return { model: each, rows: order.map((key) => ({ key, ...view(result.get(key) ?? emptyCredits()) })), total: view(total) };
      });
      // A few won deals with their path, so the models can be seen at work (names masked without contacts:view).
      const masked = !can(company, 'contacts:view');
      const paths = cohort.leads
        .filter((lead) => lead.won)
        .slice(-20)
        .map((lead) => {
          const at = stageTimes(lead).won!;
          const window = inWindow(perLead.get(lead.id) ?? [], at, lookbackDays);
          const revenue = cohort.revenueOf(lead)[0] ?? null;
          return {
            id: lead.id,
            name: masked ? null : lead.display_name,
            wonAt: new Date(at).toISOString(),
            revenue: revenue && moneyVisible ? { amount: moneyText(revenue.amount, revenue.currency), currency: revenue.currency } : null,
            touches: window.map((touch) => ({ at: new Date(touch.at).toISOString(), kind: touch.kind, channel: touch.channel, campaignId: touch.campaignId })),
            shares: Object.fromEntries([
              ...MODELS.filter((each) => each !== 'recorded').map((each) => [each, window.length ? allocate(10_000n, weightsOf(each as Exclude<Model, 'recorded'>, window, at)).map((part) => countText(part)) : []]),
              ...(learned.weights ? [['data_driven', window.length ? allocate(10_000n, pathWeights(window.map((touch) => (by === 'campaign' ? (touch.campaignId ?? NO_CAMPAIGN) : touch.channel)), learned.weights)).map((part) => countText(part)) : []]] : []),
            ]),
          };
        });
      const pathCampaigns = by === 'campaign' ? names : await this.campaigns(client, [...new Set(paths.flatMap((path) => path.touches.map((touch) => touch.campaignId)).filter((id): id is string => id !== null))]);
      if (by === 'campaign') {
        const missing = [...new Set(paths.flatMap((path) => path.touches.map((touch) => touch.campaignId)).filter((id): id is string => id !== null && !names.has(id)))];
        for (const [id, value] of await this.campaigns(client, missing)) pathCampaigns.set(id, value);
      }
      return {
        from: cohort.from,
        to: cohort.to,
        brandId: cohort.brandIds.length === 1 && query.brandId ? cohort.brandIds[0] : null,
        brands: cohort.brands,
        timeZone: cohort.tz,
        companyCurrency: cohort.companyCurrency,
        by,
        model,
        lookbackDays,
        halfLifeDays: HALF_LIFE_DAYS,
        includeSends: settings.includeSends,
        revenueSource: cohort.revenueSource,
        financeConnected: cohort.financeConnected,
        financeNote: cohort.financeNote,
        currencies: [...currencies],
        touchpoints: count,
        conversions: { leads: cohort.leads.length, mqls: cohort.leads.filter((lead) => lead.mql).length, sqls: cohort.leads.filter((lead) => lead.sql).length, won: cohort.leads.filter((lead) => lead.won).length },
        labels: Object.fromEntries(order.filter(isUuid).map((key) => [key, names.get(key)?.name ?? null])),
        models,
        paths: paths.map((path) => ({ ...path, touches: path.touches.map((touch) => ({ ...touch, campaign: touch.campaignId ? (pathCampaigns.get(touch.campaignId)?.name ?? null) : null })) })),
        masked,
        moneyVisible,
        // M28-01: how the data-driven model learned, or what it still needs (WD-400).
        dataDriven: {
          method: 'markov' as const,
          stage: learned.stage,
          converting: learned.paths.filter((path) => path.converted).length,
          nonConverting: learned.paths.filter((path) => !path.converted).length,
          ...(learned.ready.status === 'ready'
            ? { status: 'ready' as const, confidence: learned.ready.confidence, missing: [] }
            : { status: 'not_enough_data' as const, confidence: null, missing: learned.ready.missing }),
          effects: learned.effects
            .filter((item) => item.effect > 0)
            .sort((a, b) => b.effect - a.effect || (a.key < b.key ? -1 : 1))
            .map((item) => ({ key: item.key, label: by === 'campaign' && isUuid(item.key) ? (names.get(item.key)?.name ?? null) : null, effect: percentOf(item.effect), share: percentOf(item.share) })),
        },
      };
    });
  }

  // ------------------------------------------------------------ M10-03 campaign ROI

  private async roiReport(client: pg.PoolClient, company: CompanyContext, query: Record<string, unknown>) {
    await this.checkBrand(client, company, query.brandId);
    const settings = await this.readSettings(client);
    const lookbackDays = this.lookback(query, settings);
    const model = this.model(query, settings);
    const cohort = await this.roi.collect(client, company, query);
    // M08-10 by campaign: the same costs (spend entries, replies, typed costs) and revenue.
    const base = await this.roi.buildFrom(client, company, { ...query, by: 'campaign' }, cohort);
    const { perLead } = model === 'recorded' ? { perLead: new Map<string, Touch[]>() } : await this.touchesOf(client, cohort, lookbackDays, settings.includeSends);
    const credited = this.attribute(cohort, perLead, model, 'campaign', lookbackDays);
    const cost = new Map<string, Map<string, bigint>>();
    for (const table of base.tables) for (const row of table.rows) if (units(row.cost) > 0n) addTo(cost.get(row.key) ?? (cost.set(row.key, new Map()), cost.get(row.key)!), table.currency, units(row.cost));
    // CW-4 (WD-127): a budget belongs to the campaigns that ran in the range (not drafts or
    // archived, dates overlapping it, in the brands shown) or had spend in it. Those campaigns always
    // have a row, under every model, so the total budget and budget used never move with the model.
    const everyBrand = cohort.brandIds.length === cohort.brands.length && company.brandIds === null;
    const running = (
      await client.query<{ id: string }>(
        `SELECT id FROM campaigns.campaigns
          WHERE status NOT IN ('draft', 'archived') AND (starts_on IS NULL OR starts_on <= $2::date) AND (ends_on IS NULL OR ends_on >= $1::date)
            AND (brand_id = ANY($3::uuid[]) OR ($4::boolean AND brand_id IS NULL))`,
        [cohort.from, cohort.to, cohort.brandIds, everyBrand],
      )
    ).rows.map((row) => row.id);
    const budgeted = new Set<string>([...cost.keys(), ...running]);
    const keys = new Set<string>([...cost.keys(), ...credited.keys(), ...running]);
    const info = await this.campaigns(client, [...keys].filter(isUuid));
    const moneyVisible = can(company, 'budget:view');
    const currencies = new Set<string>(base.tables.map((table) => table.currency));
    for (const item of credited.values()) for (const currency of [...item.revenue.keys(), ...item.won.keys()]) currencies.add(currency);
    for (const key of budgeted) if (info.get(key)?.budget) currencies.add(info.get(key)!.currency);
    const order = [...keys].sort((a, b) => (a.startsWith('_') ? 1 : 0) - (b.startsWith('_') ? 1 : 0) || (info.get(a)?.name ?? a).localeCompare(info.get(b)?.name ?? b));
    const tables = [...currencies].map((currency) => {
      const rowOf = (key: string, item: Credits, spent: bigint, budget: bigint | null) => {
        const revenue = item.revenue.get(currency) ?? 0n;
        return {
          key,
          label: info.get(key)?.name ?? null,
          budget: budget === null ? null : moneyText(budget, currency),
          spend: moneyText(spent, currency),
          budgetUsed: budget === null ? null : percent(spent, budget),
          leads: countText(item.leads),
          mqls: countText(item.mqls),
          sqls: countText(item.sqls),
          won: countText(item.won.get(currency) ?? 0n),
          revenue: moneyText(revenue, currency),
          roi: roiOf(revenue, spent),
          roas: roasOf(revenue, spent),
          raw: { spent, revenue },
        };
      };
      const all = order.map((key) => {
        const campaign = info.get(key);
        const budget = campaign?.budget && campaign.currency === currency && budgeted.has(key) ? units(campaign.budget) : null;
        return rowOf(key, credited.get(key) ?? emptyCredits(), cost.get(key)?.get(currency) ?? 0n, budget);
      });
      const rows = all.filter((row) => currencies.size === 1 || row.raw.spent > 0n || row.raw.revenue > 0n || row.budget !== null || Number(row.leads) > 0);
      const total = emptyCredits();
      let totalSpent = 0n;
      for (const item of credited.values()) {
        total.leads += item.leads;
        total.mqls += item.mqls;
        total.sqls += item.sqls;
        for (const [c, value] of item.won) addTo(total.won, c, value);
        for (const [c, value] of item.revenue) addTo(total.revenue, c, value);
      }
      for (const map of cost.values()) totalSpent += map.get(currency) ?? 0n;
      const totalBudget = all.reduce<bigint | null>((sum, row) => (row.budget === null ? sum : (sum ?? 0n) + units(row.budget)), null);
      const charted = rows.filter((row) => row.raw.spent > 0n || row.raw.revenue > 0n).slice(0, 8);
      const max = charted.reduce((top, row) => [row.raw.spent, row.raw.revenue, top].reduce((a, b) => (b > a ? b : a)), 0n);
      const level = (value: bigint) => {
        if (max <= 0n || value <= 0n) return '0';
        const hundredths = (value * 10_000n) / max;
        return `${hundredths / 100n}.${(hundredths % 100n).toString().padStart(2, '0')}`;
      };
      const full = ({ raw: _raw, ...rest }: ReturnType<typeof rowOf>) => rest;
      // MF-1 (WD-125): without budget:view, no budget, spend, budget used, revenue, ROI, ROAS or chart.
      const counts = ({ key, label, leads, mqls, sqls, won }: ReturnType<typeof rowOf>) => ({ key, label, leads, mqls, sqls, won });
      const strip = moneyVisible ? full : counts;
      return {
        currency,
        rows: rows.map(strip),
        total: strip(rowOf('_total', total, totalSpent, totalBudget)),
        chart: moneyVisible ? { max: moneyText(max, currency), items: charted.map((row) => ({ key: row.key, label: row.label, spend: row.spend, revenue: row.revenue, spendLevel: level(row.raw.spent), revenueLevel: level(row.raw.revenue) })) } : null,
      };
    });
    const crm = (await client.query<{ status: string }>(`SELECT status FROM integrations.connections WHERE system = 'crm'`)).rows[0]?.status === 'connected';
    return {
      cohort,
      report: {
        from: cohort.from,
        to: cohort.to,
        brandId: cohort.brandIds.length === 1 && query.brandId ? cohort.brandIds[0] : null,
        brands: cohort.brands,
        timeZone: cohort.tz,
        companyCurrency: cohort.companyCurrency,
        model,
        models: MODELS,
        lookbackDays,
        halfLifeDays: HALF_LIFE_DAYS,
        sources: { spend: 'mkt' as const, revenue: cohort.revenueSource, stages: crm ? ('crm' as const) : ('mkt' as const) },
        financeConnected: cohort.financeConnected,
        financeNote: cohort.financeNote,
        crmConnected: crm,
        wonWithoutAmount: base.wonWithoutAmount,
        countsAllCurrencies: currencies.size > 1,
        moneyVisible,
        tables,
      },
    };
  }

  /** GET /v1/analytics/roi?from&to&brandId&model&lookbackDays */
  async campaignRoi(company: CompanyContext, query: Record<string, unknown>) {
    return this.database.inTenant(company.tenantId, async (client) => (await this.roiReport(client, company, query)).report);
  }

  /** GET /v1/analytics/roi/export.csv: formula-safe; won people's names masked without contacts:view; audited. */
  async campaignRoiCsv(company: CompanyContext, query: Record<string, unknown>): Promise<{ csv: string; filename: string }> {
    return this.database.inTenant(company.tenantId, async (client) => {
      const { cohort, report } = await this.roiReport(client, company, query);
      const masked = !can(company, 'contacts:view');
      const visible = report.moneyVisible;
      const lines: string[] = [];
      const row = (cells: (string | number | null)[]) => lines.push(cells.map((cell) => csvCell(cell ?? '')).join(','));
      row(visible ? ['model', report.model, 'revenue_source', report.sources.revenue, 'spend_source', report.sources.spend, 'from', report.from, 'to', report.to] : ['model', report.model, 'from', report.from, 'to', report.to]);
      // MF-1 (WD-125): without budget:view the CSV holds counts only.
      row(visible ? ['campaign', 'name', 'currency', 'budget', 'spend', 'budget_used_percent', 'leads', 'mqls', 'sqls', 'won', 'revenue', 'roi_percent', 'roas'] : ['campaign', 'name', 'currency', 'leads', 'mqls', 'sqls', 'won']);
      for (const table of report.tables) {
        for (const item of [...table.rows, table.total] as Record<string, string | null>[]) {
          row(visible ? [item.key!, item.label ?? '', table.currency, item.budget!, item.spend!, item.budgetUsed!, item.leads!, item.mqls!, item.sqls!, item.won!, item.revenue!, item.roi!, item.roas!] : [item.key!, item.label ?? '', table.currency, item.leads!, item.mqls!, item.sqls!, item.won!]);
        }
      }
      lines.push('');
      row(visible ? ['won_deal', 'lead_created', 'source', 'campaign', 'name', 'revenue', 'currency'] : ['won_deal', 'lead_created', 'source', 'campaign', 'name']);
      for (const lead of cohort.leads.filter((each) => each.won)) {
        // CW-5: the day the lead came in, in the company's time zone (not UTC).
        const cells = [lead.id, localDate(lead.created_at, cohort.tz), lead.source, lead.campaign_name ?? '', masked ? '•••' : (lead.display_name ?? '')];
        const money = visible ? cohort.revenueOf(lead) : [];
        if (!money.length) row(visible ? [...cells, '', ''] : cells);
        for (const each of money) row([...cells, moneyText(each.amount, each.currency), each.currency]);
      }
      await this.audit.record(client, { action: 'export', record: { type: 'campaign_roi', id: null, label: `${report.model} ${report.from}..${report.to}` }, after: { model: report.model, from: report.from, to: report.to, brandId: report.brandId, rows: report.tables.reduce((n, table) => n + table.rows.length, 0), masked, money: visible } });
      return { csv: `﻿${lines.join('\r\n')}\r\n`, filename: `campaign-roi-${report.model}-${report.from}-${report.to}.csv` };
    });
  }

  // ------------------------------------------------------------ M10-02 funnel

  private async funnelReport(client: pg.PoolClient, company: CompanyContext, query: Record<string, unknown>) {
    await this.checkBrand(client, company, query.brandId);
    const problems: FieldProblem[] = [];
    const source = typeof query.source === 'string' && query.source ? query.source : null;
    if (source && !(SOURCES as readonly string[]).includes(source)) problems.push({ field: 'source', code: 'invalid_choice' });
    const channel = typeof query.channel === 'string' && query.channel ? query.channel : null;
    if (channel && !(CHANNELS as readonly string[]).includes(channel)) problems.push({ field: 'channel', code: 'invalid_choice' });
    const country = typeof query.country === 'string' && query.country ? query.country.toUpperCase() : null;
    if (country && !/^[A-Z]{2}$/.test(country)) problems.push({ field: 'country', code: 'field_invalid' });
    const period: 'week' | 'month' = query.cohort === 'week' ? 'week' : 'month';
    if (problems.length) throw ApiError.invalidFields(problems);
    const campaignId = typeof query.campaignId === 'string' && query.campaignId ? query.campaignId : null;
    if (campaignId) {
      if (!isUuid(campaignId)) throw ApiError.notFound();
      const found = (await client.query<{ brand_id: string | null }>(`SELECT brand_id FROM campaigns.campaigns WHERE id = $1`, [campaignId])).rows[0];
      if (!found || (found.brand_id !== null && !mayUseBrand(company, found.brand_id))) throw ApiError.notFound();
    }
    const cohort = await this.roi.collect(client, company, query);
    const leads = cohort.leads.filter(
      (lead) =>
        (!campaignId || lead.campaign_id === campaignId) &&
        (!source || lead.source === source) &&
        (!country || lead.country === country) &&
        (!channel || channelOfLead(lead.source, lead.channel, lead.utm?.utm_medium, lead.utm?.utm_source) === channel),
    );
    // Page views of the brands' landing pages and site script in the range (counts per day; no person, no campaign).
    const views = Number(
      (
        await client.query<{ n: string }>(
          `SELECT (COALESCE((SELECT sum(s.views) FROM pages.page_stats s JOIN pages.pages p ON p.id = s.page_id WHERE p.brand_id = ANY($1::uuid[]) AND s.day BETWEEN $2::date AND $3::date), 0)
                 + COALESCE((SELECT sum(s.views) FROM pages.site_stats s JOIN pages.sites t ON t.id = s.site_id WHERE t.brand_id = ANY($1::uuid[]) AND s.day BETWEEN $2::date AND $3::date), 0))::text AS n`,
          [cohort.brandIds, cohort.from, cohort.to],
        )
      ).rows[0]!.n,
    );
    const filtered = Boolean(campaignId || source || country || channel);
    const crm = (await client.query<{ status: string }>(`SELECT status FROM integrations.connections WHERE system = 'crm'`)).rows[0]?.status === 'connected';
    const paidStage = cohort.revenueSource === 'finance';
    const times = leads.map((lead) => ({ lead, ...stageTimes(lead) }));
    // M28-04 (WD-404): when the brands' leads have opportunities (B2B deals), the funnel shows them between SQL and won.
    const opportunityStage = Boolean((await client.query(`SELECT 1 FROM attribution.opportunities WHERE brand_id = ANY($1::uuid[]) LIMIT 1`, [cohort.brandIds])).rowCount);
    const withOpportunity = opportunityStage
      ? new Set((await client.query<{ lead_id: string }>(`SELECT DISTINCT lead_id FROM attribution.opportunities WHERE lead_id = ANY($1::uuid[])`, [leads.map((lead) => lead.id)])).rows.map((row) => row.lead_id))
      : new Set<string>();
    const opportunityFromCrm = opportunityStage && Boolean((await client.query(`SELECT 1 FROM attribution.opportunities WHERE origin = 'crm' AND brand_id = ANY($1::uuid[]) LIMIT 1`, [cohort.brandIds])).rowCount);
    const count = { leads: leads.length, mqls: times.filter((t) => t.mql !== null).length, sqls: times.filter((t) => t.sql !== null).length, won: times.filter((t) => t.won !== null).length, paid: paidStage ? leads.filter((lead) => lead.won && cohort.revenueOf(lead).length > 0).length : 0 };
    // CW-8 (WD-128): a stage reached "before" the one before it (dirty data) counts as 0 days.
    const gaps = {
      mqls: times.filter((t) => t.mql !== null).map((t) => Math.max(0, t.mql! - t.created)),
      sqls: times.filter((t) => t.sql !== null).map((t) => Math.max(0, t.sql! - (t.mql ?? t.created))),
      won: times.filter((t) => t.won !== null && t.sql !== null).map((t) => Math.max(0, t.won! - t.sql!)),
    };
    // WD-128: a stage's conversion and drop-off count only the leads that reached it AND the stage
    // before it, so no rate passes 100 %. Leads that reached a stage without the one before (won
    // without ever being MQL or SQL) still count in the stage, and are shown as "skipped".
    const through = {
      mqls: count.mqls,
      sqls: times.filter((t) => t.sql !== null && t.mql !== null).length,
      won: times.filter((t) => t.won !== null && t.sql !== null).length,
      paid: count.paid,
    };
    type Stage = { key: string; count: number | null; source: 'mkt' | 'crm' | 'finance'; rate: string | null; dropOff: number | null; medianDays: string | null; skipped: number };
    const stages: Stage[] = [];
    const push = (key: string, value: number | null, stageSource: Stage['source'], median: string | null, reached: number | null = value) => {
      const previous = stages[stages.length - 1];
      const comparable = previous && previous.count !== null && value !== null && reached !== null && !(previous.key === 'visitors' && filtered);
      stages.push({ key, count: value, source: stageSource, rate: comparable ? percent(reached!, previous.count!) : null, dropOff: comparable ? Math.max(0, previous.count! - reached!) : null, medianDays: median, skipped: value !== null && reached !== null ? value - reached : 0 });
    };
    push('visitors', views, 'mkt', null);
    push('leads', count.leads, 'mkt', null);
    push('mqls', count.mqls, 'mkt', medianDays(gaps.mqls), through.mqls);
    push('sqls', count.sqls, crm ? 'crm' : 'mkt', medianDays(gaps.sqls), through.sqls);
    if (opportunityStage) {
      const opportunities = times.filter((t) => withOpportunity.has(t.lead.id));
      push('opportunities', opportunities.length, opportunityFromCrm ? 'crm' : 'mkt', null, opportunities.filter((t) => t.sql !== null).length);
      push('won', count.won, crm ? 'crm' : 'mkt', medianDays(gaps.won), times.filter((t) => t.won !== null && withOpportunity.has(t.lead.id)).length);
    } else push('won', count.won, crm ? 'crm' : 'mkt', medianDays(gaps.won), through.won);
    if (paidStage) push('paid', count.paid, 'finance', null, through.paid);
    // Cohorts by the week or month the lead came in (company time zone).
    const cohorts = new Map<string, { leads: number; mqls: number; sqls: number; won: number; paid: number }>();
    for (const t of times) {
      const day = localDate(t.lead.created_at, cohort.tz);
      const key = period === 'week' ? mondayOf(day) : day.slice(0, 7);
      const item = cohorts.get(key) ?? { leads: 0, mqls: 0, sqls: 0, won: 0, paid: 0 };
      item.leads += 1;
      if (t.mql !== null) item.mqls += 1;
      if (t.sql !== null) item.sqls += 1;
      if (t.won !== null) item.won += 1;
      if (paidStage && t.lead.won && cohort.revenueOf(t.lead).length) item.paid += 1;
      cohorts.set(key, item);
    }
    const max = Math.max(0, ...stages.map((stage) => stage.count ?? 0));
    return {
      from: cohort.from,
      to: cohort.to,
      brandId: cohort.brandIds.length === 1 && query.brandId ? cohort.brandIds[0] : null,
      brands: cohort.brands,
      timeZone: cohort.tz,
      filters: { campaignId, source, channel, country, cohort: period },
      visitorsFiltered: filtered,
      crmConnected: crm,
      financeConnected: cohort.financeConnected,
      financeNote: cohort.financeNote,
      stages: stages.map((stage) => ({ ...stage, level: max > 0 && stage.count !== null ? (percent(stage.count, max) ?? '0') : '0' })),
      overall: percent(count.won, count.leads),
      cohorts: [...cohorts.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => ({ period: key, ...item, wonRate: percent(item.won, item.leads) })),
      paidStage,
      options: {
        sources: SOURCES,
        channels: CHANNELS,
        campaigns: (await client.query<{ id: string; name: string; brand_id: string | null }>(`SELECT id, name, brand_id FROM campaigns.campaigns WHERE status <> 'archived' ORDER BY name LIMIT 500`)).rows.filter((row) => row.brand_id === null || mayUseBrand(company, row.brand_id)).map((row) => ({ id: row.id, name: row.name })),
        countries: [...new Set(cohort.leads.map((lead) => lead.country).filter((value): value is string => Boolean(value)))].sort(),
      },
    };
  }

  /** GET /v1/analytics/funnel?from&to&brandId&campaignId&source&channel&country&cohort=week|month */
  async funnel(company: CompanyContext, query: Record<string, unknown>) {
    return this.database.inTenant(company.tenantId, (client) => this.funnelReport(client, company, query));
  }

  /** GET /v1/analytics/funnel/export.csv: counts only (no personal data); formula-safe; audited. */
  async funnelCsv(company: CompanyContext, query: Record<string, unknown>): Promise<{ csv: string; filename: string }> {
    return this.database.inTenant(company.tenantId, async (client) => {
      const report = await this.funnelReport(client, company, query);
      const lines: string[] = [];
      const row = (cells: (string | number | null)[]) => lines.push(cells.map((cell) => csvCell(cell ?? '')).join(','));
      row(['stage', 'count', 'source', 'conversion_percent', 'drop_off', 'median_days_from_previous', 'skipped_previous_stage']);
      for (const stage of report.stages) row([stage.key, stage.count, stage.source, stage.rate, stage.dropOff, stage.medianDays, stage.skipped]);
      lines.push('');
      row([`cohort_${report.filters.cohort}`, 'leads', 'mqls', 'sqls', 'won', 'paid', 'won_percent']);
      for (const item of report.cohorts) row([item.period, item.leads, item.mqls, item.sqls, item.won, report.paidStage ? item.paid : '', item.wonRate]);
      await this.audit.record(client, { action: 'export', record: { type: 'funnel', id: null, label: `${report.from}..${report.to}` }, after: { from: report.from, to: report.to, brandId: report.brandId, ...report.filters } });
      return { csv: `﻿${lines.join('\r\n')}\r\n`, filename: `funnel-${report.from}-${report.to}.csv` };
    });
  }
}
