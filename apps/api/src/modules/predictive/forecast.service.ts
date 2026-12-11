// M24-04 Revenue forecast (WD-276): the company's monthly revenue (purchases minus refunds in its
// currency) forecast with Holt / Holt-Winters, this quarter and next with an 80% range, checked on
// the last 3 months against the naive guess; and a campaign forecast from the company's past sends
// on the same channel. Company totals only: no one person is predicted here. Cached for an hour;
// "Recompute now" clears it. The campaign forecast's rate is cached per channel the same way (review
// issue 7) and reads only the channel's MAX_SENDS most recent finished sends.
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { CacheService } from '../../cache/cache.service.js';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { isUuid } from '../contacts/contact-input.js';
import type { CompanyContext } from '../identity/session-context.js';
import { SegmentsService } from '../segments/segments.service.js';
import { campaignRate, fitSeries, forecastAt, forecastSum, HORIZON, holdoutOf, MIN_MONTHS, type SendHistory } from './forecast-rules.js';
import { money, round } from './numeric.js';

export const FORECAST_KEY = 'predict:forecast';
export const FORECAST_TTL_MS = 3_600_000;
export const CAMPAIGN_CHANNELS = ['email', 'whatsapp', 'sms', 'push'] as const;
export type CampaignChannel = (typeof CAMPAIGN_CHANNELS)[number];
/** The campaign rate of a channel, cached for an hour (sends count only 30 days after they finish, so an hour adds nothing new). */
export const campaignKey = (channel: CampaignChannel) => `predict:campaign:${channel}`;
/** The most past sends of a channel the campaign forecast reads (the most recent). */
export const MAX_SENDS = 200;
/** Revenue counts for a send when the recipient bought within this many days of the message. */
export const SEND_WINDOW_DAYS = 30;
const MAX_AUDIENCE = 10_000_000;
const HISTORY_SHOWN = 24;

/** "2026-12" of a UTC month index (months since year 0). */
const label = (index: number) => `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
const monthIndex = (date: Date) => date.getUTCFullYear() * 12 + date.getUTCMonth();
const quarterLabel = (index: number) => `${Math.floor(index / 12)}-Q${Math.floor((index % 12) / 3) + 1}`;

const NET = `CASE WHEN e.type = 'purchase' THEN e.amount ELSE -e.amount END`;

@Injectable()
export class ForecastService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(CacheService) private readonly cache: CacheService,
    @Inject(SegmentsService) private readonly segments: SegmentsService,
  ) {}

  private async currency(client: pg.PoolClient): Promise<string> {
    return (await client.query<{ currency: string }>('SELECT currency FROM tenant.companies')).rows[0]!.currency.trim();
  }

  /** GET /v1/predictions/forecast (scores:view). */
  async revenue(company: CompanyContext, now = new Date()) {
    return this.cache.wrap(company.tenantId, FORECAST_KEY, FORECAST_TTL_MS, () => this.compute(company.tenantId, now));
  }

  /** A new fit ("Recompute now") clears the cached forecasts (revenue and each channel's campaign rate). */
  async clear(tenantId: string): Promise<void> {
    await this.cache.clear(tenantId, [FORECAST_KEY, ...CAMPAIGN_CHANNELS.map(campaignKey)]);
  }

  async compute(tenantId: string, now = new Date()) {
    return this.database.inTenant(tenantId, async (client) => {
      const currency = await this.currency(client);
      const { rows } = await client.query<{ month: string; revenue: string }>(
        `SELECT to_char(e.occurred_at AT TIME ZONE 'UTC', 'YYYY-MM') AS month, sum(${NET})::text AS revenue
           FROM contacts.events e JOIN contacts.contacts c ON c.id = e.contact_id
          WHERE e.type IN ('purchase', 'purchase_refunded') AND e.currency = $1 AND e.amount IS NOT NULL AND e.occurred_at <= $2 AND c.erased_at IS NULL
          GROUP BY 1 ORDER BY 1`,
        [currency, now],
      );
      const current = monthIndex(now);
      const indexOf = (month: string) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1;
      const byMonth = new Map(rows.map((row) => [indexOf(row.month), Number(row.revenue)]));
      const firstWithRevenue = rows.find((row) => Number(row.revenue) !== 0);
      const start = firstWithRevenue ? Math.min(indexOf(firstWithRevenue.month), current) : current;
      // Complete months only: from the first with revenue to the one before this one.
      const series: number[] = [];
      for (let index = start; index < current; index += 1) series.push(byMonth.get(index) ?? 0);
      const soFar = byMonth.get(current) ?? 0;
      const history = series.slice(-HISTORY_SHOWN).map((value, offset) => ({ month: label(current - Math.min(series.length, HISTORY_SHOWN) + offset), revenue: money(value) }));
      const base = { currency, computedAt: now.toISOString(), months: history, thisMonthSoFar: money(soFar) };
      const fit = fitSeries(series);
      if (!fit) return { ...base, outcome: 'refused' as const, refusal: { code: 'too_little_revenue_history', have: series.length, need: MIN_MONTHS }, method: null, params: null, forecast: [], quarters: null, holdout: null };

      const forecast = Array.from({ length: HORIZON }, (_, offset) => {
        const one = forecastAt(fit, offset + 1);
        return { month: label(current + offset), value: money(one.value), low: money(one.low), high: money(one.high) };
      });
      // This quarter: the months of it already over, this month so far, and the forecast for the rest.
      const quarterStart = current - (current % 3);
      const monthStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
      const monthEnd = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);
      const restOfMonth = Math.max(0, Math.min(1, (monthEnd - now.getTime()) / (monthEnd - monthStart)));
      const actual = Array.from({ length: current - quarterStart }, (_, offset) => byMonth.get(quarterStart + offset) ?? 0).reduce((sum, value) => sum + value, 0) + soFar;
      const restHs = Array.from({ length: quarterStart + 3 - current }, (_, offset) => offset + 1);
      const rest = forecastSum(fit, restHs, restOfMonth);
      const nextHs = [1, 2, 3].map((offset) => quarterStart + 3 - current + offset);
      const next = forecastSum(fit, nextHs);
      const holdout = holdoutOf(series);
      return {
        ...base,
        outcome: 'fitted' as const,
        refusal: null,
        method: fit.method,
        params: { alpha: fit.alpha, beta: fit.beta, gamma: fit.gamma, months: fit.months, spread: money(fit.sigma) },
        forecast,
        quarters: {
          this: { quarter: quarterLabel(quarterStart), actual: money(actual), rest: money(rest.value), total: money(actual + rest.value), low: money(actual + rest.low), high: money(actual + rest.high) },
          next: { quarter: quarterLabel(quarterStart + 3), total: money(next.value), low: money(next.low), high: money(next.high) },
        },
        holdout: holdout && {
          months: holdout.months,
          mape: holdout.mape,
          naiveMape: holdout.naiveMape,
          rows: holdout.rows.map((row) => ({ month: label(start + row.index), actual: money(row.actual), forecast: money(row.forecast), naive: money(row.naive) })),
        },
      };
    });
  }

  /**
   * The channel's past sends (finished 30 to 395 days ago, the MAX_SENDS most recent): recipients and
   * their revenue within 30 days.
   */
  private async sends(client: pg.PoolClient, channel: CampaignChannel, currency: string, now: Date): Promise<SendHistory[]> {
    const window = `finished_at <= $2::timestamptz - interval '${SEND_WINDOW_DAYS} days' AND finished_at > $2::timestamptz - interval '395 days'`;
    const chosen =
      channel === 'email'
        ? `SELECT id, finished_at FROM email.sends WHERE status = 'sent' AND ${window}`
        : channel === 'push'
          ? `SELECT id, finished_at FROM push.sends WHERE status = 'sent' AND ${window}`
          : `SELECT id, finished_at FROM messaging.broadcasts WHERE status = 'sent' AND channel = '${channel}' AND ${window}`;
    const recipients =
      channel === 'email'
        ? `SELECT s.id, s.finished_at AS at, m.contact_id, m.sent_at FROM chosen s JOIN email.send_messages m ON m.send_id = s.id
            WHERE m.status = 'sent' AND m.contact_id IS NOT NULL AND m.sent_at IS NOT NULL`
        : channel === 'push'
          ? `SELECT s.id, s.finished_at AS at, d.contact_id, d.sent_at FROM chosen s JOIN push.deliveries d ON d.send_id = s.id
              WHERE d.status IN ('sent', 'delivered') AND d.sent_at IS NOT NULL`
          : `SELECT b.id, b.finished_at AS at, r.contact_id, r.sent_at FROM chosen b JOIN messaging.broadcast_recipients r ON r.broadcast_id = b.id
              WHERE r.status = 'sent' AND r.sent_at IS NOT NULL`;
    const { rows } = await client.query<{ id: string; at: Date; recipients: number; revenue: string }>(
      `WITH chosen AS (${chosen} ORDER BY finished_at DESC, id LIMIT ${MAX_SENDS}), r AS (${recipients})
       SELECT r.id, min(r.at) AS at, count(DISTINCT r.contact_id)::int AS recipients, coalesce(sum(x.revenue), 0)::text AS revenue
         FROM r LEFT JOIN LATERAL (
           SELECT sum(${NET}) AS revenue FROM contacts.events e
            WHERE e.contact_id = r.contact_id AND e.type IN ('purchase', 'purchase_refunded') AND e.currency = $1 AND e.amount IS NOT NULL
              AND e.occurred_at > r.sent_at AND e.occurred_at <= r.sent_at + interval '${SEND_WINDOW_DAYS} days') x ON true
        GROUP BY r.id`,
      [currency, now],
    );
    return rows.map((row) => ({ at: row.at.getTime(), recipients: row.recipients, revenue: Math.max(0, Number(row.revenue)) }));
  }

  /** The channel's rate from its past sends, with the company currency. */
  private async rateOf(tenantId: string, channel: CampaignChannel, now: Date) {
    return this.database.inTenant(tenantId, async (client) => {
      const currency = await this.currency(client);
      return { currency, rate: campaignRate(await this.sends(client, channel, currency, now)) };
    });
  }

  /** GET /v1/predictions/forecast/campaign?channel=&segmentId= | &audience= (campaigns:view). */
  async campaign(company: CompanyContext, query: Record<string, unknown>, at?: Date) {
    const channel = query.channel as CampaignChannel;
    if (!CAMPAIGN_CHANNELS.includes(channel)) throw ApiError.invalidFields([{ field: 'channel', code: 'invalid_choice' }]);
    let audience: number;
    let segmentName: string | null = null;
    if (query.segmentId !== undefined) {
      if (!isUuid(query.segmentId)) throw ApiError.invalidFields([{ field: 'segmentId', code: 'invalid_choice' }]);
      segmentName = await this.database.inTenant(company.tenantId, async (client) => {
        const { rows } = await client.query<{ name: string }>(
          `SELECT name FROM segments.segments s WHERE id = $1 AND status = 'active' AND ($2::uuid[] IS NULL OR s.brand_id IS NULL OR s.brand_id = ANY($2::uuid[]))`,
          [query.segmentId, company.brandIds],
        );
        return rows[0]?.name ?? null;
      });
      if (segmentName === null) throw ApiError.invalidFields([{ field: 'segmentId', code: 'invalid_choice' }]);
      audience = await this.segments.count(company.tenantId, query.segmentId as string);
    } else {
      audience = Number(query.audience);
      if (!Number.isInteger(audience) || audience < 1 || audience > MAX_AUDIENCE) throw ApiError.invalidFields([{ field: 'audience', code: 'field_invalid' }]);
    }
    // Cached per channel for an hour (a given time, as in tests, reads afresh).
    const { currency, rate } = at ? await this.rateOf(company.tenantId, channel, at) : await this.cache.wrap(company.tenantId, campaignKey(channel), FORECAST_TTL_MS, () => this.rateOf(company.tenantId, channel, new Date()));
    const base = { currency, channel, audience, segmentName, windowDays: SEND_WINDOW_DAYS };
    if (rate.outcome === 'refused') return { ...base, outcome: 'refused' as const, refusal: rate.refusal, revenue: null, low: null, high: null, basis: null };
    return {
      ...base,
      outcome: 'fitted' as const,
      refusal: null,
      revenue: money(rate.perRecipient * audience),
      low: money(rate.low * audience),
      high: money(rate.high * audience),
      basis: { sends: rate.sends, recipients: rate.recipients, perRecipient: round(rate.perRecipient, 4), checked: rate.check.judged, mape: rate.check.mape },
    };
  }
}
