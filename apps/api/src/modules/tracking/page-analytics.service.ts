// M11-04 page analytics (Website & UTM › Pages and Live): which pages work, from the M11-01 data.
//   - Pages, sources and campaigns: page views, visitors and visits (sessions) of visitors who agreed
//     to analytics, the pages visits started on, and conversions: the brand's form answers (all of
//     them: a form answer needs no cookie) and the custom events the brand counts as goals (visitors
//     with consent only). A visit's source and campaign are those of its first page view (UTM tags,
//     the short link's campaign, else the referring site, else "direct") — WD-137.
//   - Live: the last 30 minutes (the screen asks again every 15 seconds); no person is shown.
//   - Export: the same numbers as CSV, days in the company's time zone; audited.
// Only numbers and page addresses (no query) come out: never a visitor, a contact or an id. No money
// is shown, so budget:view changes nothing here. analytics:view reads; content:edit sets the goals.
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { csvCell } from '../../security/csv-cell.js';
import { AuditService } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { EVENT_NAME } from './tracking-rules.js';

/** WD-137: the custom events counted as conversions until the brand chooses its own. */
export const DEFAULT_GOAL_EVENTS = ['newsletter_signup', 'sign_up', 'lead', 'contact', 'book_demo', 'booking', 'purchase', 'download'];
const MAX_GOALS = 20;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const LIVE_MINUTES = 30;
/** Live: a visitor is "on the site now" when seen in the last 5 minutes. */
const ACTIVE_MINUTES = 5;
const MAX_DAYS = 366;
const ROWS = 50;

type Counts = { views: number; visitors: number; visits: number; entries: number; goals: number; goalVisits: number; forms: number };
const zero = (): Counts => ({ views: 0, visitors: 0, visits: 0, entries: 0, goals: 0, goalVisits: 0, forms: 0 });
/** Goal rate = visits with at least one goal event ÷ visits (never over 100 %; M11 system test CW11, WD-137 as changed by WD-146). */
const withTotals = (row: Counts) => ({ ...row, conversions: row.goals + row.forms, goalRate: row.visits ? Math.min(100, Math.round((row.goalVisits * 1000) / row.visits) / 10) : null });

/** The address's path (no query), or null. */
function pathOf(page: string | null): string | null {
  if (!page) return null;
  try {
    return new URL(page, 'https://x.example').pathname.slice(0, 300) || '/';
  } catch {
    return null;
  }
}

function hostOfUrl(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).host.toLowerCase() || null;
  } catch {
    return null;
  }
}

/** A campaign key: the campaign's id, or "utm:<utm_campaign>" when only the tag names it. */
export function campaignKey(campaignId: string | null, utm: Record<string, unknown> | null): string | null {
  if (campaignId) return campaignId;
  const tag = typeof utm?.utm_campaign === 'string' ? utm.utm_campaign.trim() : '';
  return tag ? `utm:${tag.slice(0, 100)}` : null;
}

export function sourceOf(utm: Record<string, unknown> | null, referrerHost: string | null): string {
  const source = typeof utm?.utm_source === 'string' ? utm.utm_source.trim() : '';
  return (source || referrerHost || 'direct').slice(0, 100);
}

type Range = { from: string; to: string; tz: string };

@Injectable()
export class PageAnalyticsService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  private async brand(client: pg.PoolClient, company: CompanyContext, brandId: string): Promise<{ id: string; name: string }> {
    if (!isUuid(brandId)) throw ApiError.notFound();
    const { rows } = await client.query<{ id: string; name: string }>(`SELECT id, name FROM tenant.brands WHERE id = $1 AND status = 'active'`, [brandId]);
    if (!rows[0] || !mayUseBrand(company, rows[0].id)) throw ApiError.notFound();
    return rows[0];
  }

  private async site(client: pg.PoolClient, brandId: string): Promise<{ id: string; goals: string[] | null } | null> {
    const { rows } = await client.query<{ id: string; goal_events: string[] | null }>('SELECT s.id, t.goal_events FROM pages.sites s LEFT JOIN tracking.site_settings t ON t.site_id = s.id WHERE s.brand_id = $1', [brandId]);
    return rows[0] ? { id: rows[0].id, goals: rows[0].goal_events } : null;
  }

  /** from / to (YYYY-MM-DD, the company's days); by default the last 30 days up to today. */
  private async range(client: pg.PoolClient, query: Record<string, unknown>): Promise<Range> {
    const company = (await client.query<{ time_zone: string; today: string }>(`SELECT time_zone, (now() AT TIME ZONE time_zone)::date::text AS today FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`)).rows[0]!;
    const to = typeof query.to === 'string' && query.to ? query.to : company.today;
    const start = new Date(`${to}T00:00:00Z`);
    start.setUTCDate(start.getUTCDate() - 29);
    const from = typeof query.from === 'string' && query.from ? query.from : Number.isNaN(start.getTime()) ? '' : start.toISOString().slice(0, 10);
    const valid = (text: string) => DATE.test(text) && !Number.isNaN(new Date(`${text}T00:00:00Z`).getTime()) && new Date(`${text}T00:00:00Z`).toISOString().slice(0, 10) === text;
    const problems: FieldProblem[] = [];
    if (!valid(from)) problems.push({ field: 'from', code: 'field_invalid' });
    if (!valid(to)) problems.push({ field: 'to', code: 'field_invalid' });
    if (!problems.length && (from > to || (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 >= MAX_DAYS)) problems.push({ field: 'to', code: 'field_invalid' });
    if (problems.length) throw ApiError.invalidFields(problems);
    return { from, to, tz: company.time_zone };
  }

  private campaignFilter(value: unknown): string | null {
    if (value === undefined || value === null || value === '') return null;
    if (typeof value === 'string' && (isUuid(value) || /^utm:.{1,100}$/.test(value))) return value;
    throw ApiError.invalidFields([{ field: 'campaign', code: 'field_invalid' }]);
  }

  /** The numbers of the Pages tab (and of its CSV). */
  private async build(client: pg.PoolClient, company: CompanyContext, brandId: string, query: Record<string, unknown>) {
    const brand = await this.brand(client, company, brandId);
    const range = await this.range(client, query);
    const campaign = this.campaignFilter(query.campaign);
    const site = await this.site(client, brand.id);
    const goals = site?.goals ?? DEFAULT_GOAL_EVENTS;
    const base = { brand, from: range.from, to: range.to, timeZone: range.tz, campaign, goalEvents: goals, goalEventsSaved: site?.goals !== null && site?.goals !== undefined, canEditGoals: can(company, 'content:edit') };
    const pages = new Map<string, Counts>();
    const sources = new Map<string, Counts>();
    const campaigns = new Map<string, Counts & { linkClicks: number }>();
    const days = new Map<string, Counts>();
    const totals = zero();
    let allViews = 0;
    const at = <T extends Counts>(map: Map<string, T>, key: string, make: () => T) => {
      if (!map.has(key)) map.set(key, make());
      return map.get(key)!;
    };

    if (site) {
      // Visits of visitors with consent: each event with its visit's first page view (source, campaign).
      const params = [site.id, range.from, range.to, range.tz, goals, campaign];
      const visits = `
        WITH ev AS (
          SELECT e.kind, e.name, e.path, e.visitor_id, e.occurred_at, e.utm, e.referrer_host, e.campaign_id,
                 coalesce(e.session_hash, e.visitor_id::text || to_char(e.occurred_at AT TIME ZONE 'UTC', 'YYYYMMDDHH24')) AS visit
            FROM tracking.events e
           WHERE e.site_id = $1 AND e.occurred_at >= ($2::date::timestamp AT TIME ZONE $4) AND e.occurred_at < (($3::date + 1)::timestamp AT TIME ZONE $4)
        ), entry AS (
          SELECT DISTINCT ON (visit) visit, path AS landing,
                 coalesce(nullif(btrim(utm->>'utm_source'), ''), referrer_host, 'direct') AS source,
                 CASE WHEN campaign_id IS NOT NULL THEN campaign_id::text WHEN nullif(btrim(utm->>'utm_campaign'), '') IS NOT NULL THEN 'utm:' || left(btrim(utm->>'utm_campaign'), 100) END AS campaign
            FROM ev WHERE kind = 'page_view' ORDER BY visit, occurred_at
        )
        SELECT ev.*, coalesce(entry.source, 'direct') AS source, entry.campaign, entry.landing, (ev.kind = 'event' AND ev.name = ANY($5::text[])) AS goal,
               to_char(ev.occurred_at AT TIME ZONE $4, 'YYYY-MM-DD') AS day
          FROM ev LEFT JOIN entry USING (visit)
         WHERE $6::text IS NULL OR entry.campaign = $6::text`;
      const per = (group: string) =>
        client.query<{ key: string | null; views: number; visitors: number; visits: number; goals: number; goal_visits: number }>(
          `SELECT ${group} AS key, count(*) FILTER (WHERE kind = 'page_view')::int AS views, count(DISTINCT visitor_id) FILTER (WHERE kind = 'page_view')::int AS visitors,
                  count(DISTINCT visit) FILTER (WHERE kind = 'page_view')::int AS visits, count(*) FILTER (WHERE goal)::int AS goals, count(DISTINCT visit) FILTER (WHERE goal)::int AS goal_visits
             FROM (${visits}) v GROUP BY 1`,
          params,
        );
      for (const row of (await per('path')).rows) Object.assign(at(pages, row.key!, zero), { views: row.views, visitors: row.visitors, visits: row.visits, goals: row.goals, goalVisits: row.goal_visits });
      for (const row of (await per('source')).rows) Object.assign(at(sources, row.key!, zero), { views: row.views, visitors: row.visitors, visits: row.visits, goals: row.goals, goalVisits: row.goal_visits });
      for (const row of (await per(`coalesce(campaign, '')`)).rows) Object.assign(at(campaigns, row.key!, () => ({ ...zero(), linkClicks: 0 })), { views: row.views, visitors: row.visitors, visits: row.visits, goals: row.goals, goalVisits: row.goal_visits });
      for (const row of (await per('day')).rows) Object.assign(at(days, row.key!, zero), { views: row.views, visitors: row.visitors, visits: row.visits, goals: row.goals, goalVisits: row.goal_visits });
      const entries = await client.query<{ landing: string; entries: number }>(`SELECT landing, count(DISTINCT visit)::int AS entries FROM (${visits}) v WHERE landing IS NOT NULL GROUP BY landing`, params);
      for (const row of entries.rows) at(pages, row.landing, zero).entries = row.entries;
      const all = (await client.query<{ views: number; visitors: number; visits: number; goals: number; goal_visits: number }>(`SELECT count(*) FILTER (WHERE kind = 'page_view')::int AS views, count(DISTINCT visitor_id) FILTER (WHERE kind = 'page_view')::int AS visitors, count(DISTINCT visit) FILTER (WHERE kind = 'page_view')::int AS visits, count(*) FILTER (WHERE goal)::int AS goals, count(DISTINCT visit) FILTER (WHERE goal)::int AS goal_visits FROM (${visits}) v`, params)).rows[0]!;
      Object.assign(totals, { views: all.views, visitors: all.visitors, visits: all.visits, entries: all.visits, goals: all.goals, goalVisits: all.goal_visits });
      // Every counted view (with and without consent), by the site's UTC days (WD-137).
      if (!campaign) allViews = (await client.query<{ views: number }>('SELECT coalesce(sum(views), 0)::int AS views FROM tracking.daily_stats WHERE site_id = $1 AND day BETWEEN $2::date AND $3::date', [site.id, range.from, range.to])).rows[0]!.views;
      // Short-link clicks of each campaign in the range.
      const clicks = await client.query<{ campaign_id: string; clicks: number }>(
        `SELECT l.campaign_id, count(*)::int AS clicks FROM tracking.link_clicks c JOIN tracking.links l ON l.id = c.link_id
          WHERE l.brand_id = $1 AND l.campaign_id IS NOT NULL AND c.clicked_at >= ($2::date::timestamp AT TIME ZONE $4) AND c.clicked_at < (($3::date + 1)::timestamp AT TIME ZONE $4) GROUP BY 1`,
        [brand.id, range.from, range.to, range.tz],
      );
      for (const row of clicks.rows) if (!campaign || campaign === row.campaign_id) at(campaigns, row.campaign_id, () => ({ ...zero(), linkClicks: 0 })).linkClicks = row.clicks;
    }

    // Form answers of the brand (received, not spam): the page they were sent from, its UTM tags.
    const forms = await client.query<{ page: string | null; referrer: string | null; utm: Record<string, unknown>; campaign_id: string | null; day: string }>(
      `SELECT page, referrer, utm, campaign_id, to_char(received_at AT TIME ZONE $4, 'YYYY-MM-DD') AS day FROM forms.submissions
        WHERE brand_id = $1 AND status = 'received' AND received_at >= ($2::date::timestamp AT TIME ZONE $4) AND received_at < (($3::date + 1)::timestamp AT TIME ZONE $4)`,
      [brand.id, range.from, range.to, range.tz],
    );
    for (const row of forms.rows) {
      const key = campaignKey(row.campaign_id, row.utm);
      if (campaign && key !== campaign) continue;
      at(pages, pathOf(row.page) ?? '', zero).forms += 1;
      at(sources, sourceOf(row.utm, hostOfUrl(row.referrer)), zero).forms += 1;
      at(campaigns, key ?? '', () => ({ ...zero(), linkClicks: 0 })).forms += 1;
      at(days, row.day, zero).forms += 1;
      totals.forms += 1;
    }

    // Campaign names (the company's campaigns only; a tag with no campaign is shown as the tag).
    const ids = [...campaigns.keys()].filter(isUuid);
    const names = new Map((await client.query<{ id: string; name: string }>('SELECT id, name FROM campaigns.campaigns WHERE id = ANY($1::uuid[])', [ids])).rows.map((row) => [row.id, row.name]));
    const sort = <T extends Counts>(rows: [string, T][]) => rows.sort((a, b) => b[1].views + b[1].goals + b[1].forms - (a[1].views + a[1].goals + a[1].forms) || a[0].localeCompare(b[0]));
    const daysList: { day: string; counts: Counts }[] = [];
    for (let day = new Date(`${range.from}T00:00:00Z`); day.toISOString().slice(0, 10) <= range.to; day.setUTCDate(day.getUTCDate() + 1)) {
      const key = day.toISOString().slice(0, 10);
      daysList.push({ day: key, counts: days.get(key) ?? zero() });
    }
    return {
      ...base,
      totals: { ...withTotals(totals), allViews: campaign ? null : allViews },
      pages: sort([...pages.entries()]).slice(0, ROWS).map(([path, row]) => ({ path: path || null, ...withTotals(row) })),
      sources: sort([...sources.entries()]).slice(0, ROWS).map(([source, row]) => ({ source, ...withTotals(row) })),
      campaigns: sort([...campaigns.entries()]).map(([key, row]) => ({
        key: key || null,
        campaignId: isUuid(key) ? key : null,
        name: isUuid(key) ? (names.get(key) ?? null) : null,
        utmCampaign: key.startsWith('utm:') ? key.slice(4) : null,
        linkClicks: row.linkClicks,
        ...withTotals(row),
      })),
      days: daysList.map(({ day, counts }) => ({ day, ...withTotals(counts) })),
    };
  }

  /** GET /v1/tracking/sites/:brandId/pages?from&to&campaign */
  async report(company: CompanyContext, brandId: string, query: Record<string, unknown>) {
    return this.database.inTenant(company.tenantId, (client) => this.build(client, company, brandId, query));
  }

  /** GET /v1/tracking/sites/:brandId/pages/export.csv: numbers only, formula-safe, days in the company's time zone; audited. */
  async exportCsv(company: CompanyContext, brandId: string, query: Record<string, unknown>): Promise<{ csv: string; filename: string }> {
    return this.database.inTenant(company.tenantId, async (client) => {
      const report = await this.build(client, company, brandId, query);
      const lines: string[] = [];
      const row = (cells: (string | number | null)[]) => lines.push(cells.map((cell) => csvCell(cell ?? '')).join(','));
      const numbers = ['views', 'visitors', 'visits', 'goal_conversions', 'form_conversions', 'conversions', 'goal_rate_percent'];
      const values = (item: ReturnType<typeof withTotals>) => [item.views, item.visitors, item.visits, item.goals, item.forms, item.conversions, item.goalRate];
      row(['brand', 'from', 'to', 'time_zone', 'campaign', 'goal_events']);
      row([report.brand.name, report.from, report.to, report.timeZone, report.campaign, report.goalEvents.join(' ')]);
      lines.push('');
      row(['page', 'entries', ...numbers]);
      for (const item of report.pages) row([item.path ?? '(unknown page)', item.entries, ...values(item)]);
      lines.push('');
      row(['source', ...numbers]);
      for (const item of report.sources) row([item.source, ...values(item)]);
      lines.push('');
      row(['campaign', 'utm_campaign', 'short_link_clicks', ...numbers]);
      for (const item of report.campaigns) row([item.name ?? (item.campaignId ? '(campaign)' : item.utmCampaign ? '' : '(no campaign)'), item.utmCampaign, item.linkClicks, ...values(item)]);
      lines.push('');
      row([`day (${report.timeZone})`, ...numbers]);
      for (const item of report.days) row([item.day, ...values(item)]);
      await this.audit.record(client, { action: 'export', record: { type: 'page_analytics', id: report.brand.id, label: `${report.brand.name} ${report.from}..${report.to}` }, after: { from: report.from, to: report.to, campaign: report.campaign } });
      return { csv: `﻿${lines.join('\r\n')}\r\n`, filename: `page-analytics-${report.from}-${report.to}.csv` };
    });
  }

  /** GET /v1/tracking/sites/:brandId/live — the last 30 minutes, per minute; no person. */
  async live(company: CompanyContext, brandId: string, now = new Date()) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const brand = await this.brand(client, company, brandId);
      const site = await this.site(client, brand.id);
      const since = new Date(now.getTime() - LIVE_MINUTES * 60_000);
      const goals = site?.goals ?? DEFAULT_GOAL_EVENTS;
      const empty = { brand, at: now.toISOString(), minutes: LIVE_MINUTES, activeNow: 0, views: 0, visitors: 0, goals: 0, forms: 0, perMinute: Array.from({ length: LIVE_MINUTES }, () => 0), pages: [], sources: [], recent: [] };
      const forms = (await client.query<{ count: number }>(`SELECT count(*)::int AS count FROM forms.submissions WHERE brand_id = $1 AND status = 'received' AND received_at > $2 AND received_at <= $3`, [brand.id, since, now])).rows[0]!.count;
      if (!site) return { ...empty, forms };
      const window = `SELECT e.kind, e.name, e.path, e.visitor_id, e.occurred_at, coalesce(nullif(btrim(e.utm->>'utm_source'), ''), e.referrer_host) AS source
                        FROM tracking.events e WHERE e.site_id = $1 AND e.occurred_at > $2 AND e.occurred_at <= $3`;
      const params = [site.id, since, now];
      const totals = (
        await client.query<{ views: number; visitors: number; active: number; goals: number }>(
          `SELECT count(*) FILTER (WHERE kind = 'page_view')::int AS views, count(DISTINCT visitor_id)::int AS visitors,
                  count(DISTINCT visitor_id) FILTER (WHERE occurred_at > $3::timestamptz - interval '${ACTIVE_MINUTES} minutes')::int AS active,
                  count(*) FILTER (WHERE kind = 'event' AND name = ANY($4::text[]))::int AS goals
             FROM (${window}) w`,
          [...params, goals],
        )
      ).rows[0]!;
      const minutes = await client.query<{ minute: number; views: number }>(
        `SELECT floor(extract(epoch FROM ($3::timestamptz - occurred_at)) / 60)::int AS minute, count(*)::int AS views FROM (${window}) w WHERE kind = 'page_view' GROUP BY 1`,
        params,
      );
      const perMinute = Array.from({ length: LIVE_MINUTES }, () => 0);
      // Oldest minute first: index 0 is 30 minutes ago, the last index is this minute.
      for (const row of minutes.rows) if (row.minute >= 0 && row.minute < LIVE_MINUTES) perMinute[LIVE_MINUTES - 1 - row.minute] = (perMinute[LIVE_MINUTES - 1 - row.minute] ?? 0) + row.views;
      const pages = await client.query<{ path: string; views: number; visitors: number }>(`SELECT path, count(*)::int AS views, count(DISTINCT visitor_id)::int AS visitors FROM (${window}) w WHERE kind = 'page_view' GROUP BY path ORDER BY views DESC, path LIMIT 10`, params);
      const sources = await client.query<{ source: string; views: number }>(`SELECT coalesce(source, 'direct') AS source, count(*)::int AS views FROM (${window}) w WHERE kind = 'page_view' GROUP BY 1 ORDER BY views DESC, 1 LIMIT 10`, params);
      const recent = await client.query<{ kind: string; name: string | null; path: string; source: string | null; occurred_at: Date }>(`SELECT kind, name, path, source, occurred_at FROM (${window}) w ORDER BY occurred_at DESC LIMIT 20`, params);
      return {
        ...empty,
        activeNow: totals.active,
        views: totals.views,
        visitors: totals.visitors,
        goals: totals.goals,
        forms,
        perMinute,
        pages: pages.rows,
        sources: sources.rows,
        recent: recent.rows.map((row) => ({ kind: row.kind, name: row.name, path: row.path, source: row.source, goal: row.kind === 'event' && row.name !== null && goals.includes(row.name), at: row.occurred_at.toISOString() })),
      };
    });
  }

  /** GET /v1/tracking/sites/:brandId/goals — the goal events and the event names seen in the last 90 days. */
  async goals(company: CompanyContext, brandId: string) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const brand = await this.brand(client, company, brandId);
      const site = await this.site(client, brand.id);
      const seen = site ? (await client.query<{ name: string }>(`SELECT DISTINCT name FROM tracking.events WHERE site_id = $1 AND kind = 'event' AND occurred_at > now() - interval '90 days' ORDER BY name LIMIT 100`, [site.id])).rows.map((row) => row.name) : [];
      return { brand, goalEvents: site?.goals ?? DEFAULT_GOAL_EVENTS, saved: Boolean(site?.goals), defaults: DEFAULT_GOAL_EVENTS, seen, canEdit: can(company, 'content:edit') };
    });
  }

  /** PUT /v1/tracking/sites/:brandId/goals { goalEvents } — content:edit; audited. */
  async saveGoals(company: CompanyContext, brandId: string, body: unknown) {
    const input = objectWithOnly(body, ['goalEvents']);
    const problems: FieldProblem[] = [];
    if (!Array.isArray(input.goalEvents) || input.goalEvents.length > MAX_GOALS) problems.push({ field: 'goalEvents', code: 'field_invalid' });
    const names: string[] = [];
    (Array.isArray(input.goalEvents) ? input.goalEvents : []).forEach((value, index) => {
      const name = typeof value === 'string' ? value.trim() : '';
      if (!EVENT_NAME.test(name)) problems.push({ field: `goalEvents.${index}`, code: 'tracking_event_name_invalid' });
      else if (!names.includes(name)) names.push(name);
    });
    if (problems.length) throw ApiError.invalidFields(problems);
    await this.database.inTenant(company.tenantId, async (client) => {
      const brand = await this.brand(client, company, brandId);
      const site = await this.site(client, brand.id);
      if (!site) throw new ApiError(409, 'tracking_no_site');
      await client.query(
        `INSERT INTO tracking.site_settings (site_id, brand_id, goal_events, updated_by) VALUES ($1, $2, $3, $4)
         ON CONFLICT (site_id) DO UPDATE SET goal_events = EXCLUDED.goal_events, updated_by = EXCLUDED.updated_by, updated_at = now()`,
        [site.id, brand.id, names, company.userId],
      );
      await this.audit.record(client, { action: 'update', record: { type: 'site_tracking', id: site.id, label: brand.name }, before: { goalEvents: (site.goals ?? DEFAULT_GOAL_EVENTS).join(', ') }, after: { goalEvents: names.join(', ') } });
    });
    return this.goals(company, brandId);
  }
}
