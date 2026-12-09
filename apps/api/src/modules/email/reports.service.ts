// M06-05: email reports (WD-40). Per send: sent, delivered, hard and soft bounces, opens (unique,
// with machine opens — Apple Mail Privacy Protection — counted apart and left out of the open rate
// unless asked), clicks (unique and total, per link), unsubscribes, complaints, rates with their
// denominators, opens and clicks over time, and revenue from attributed orders per currency. The
// list shows the same headline figures for every send that started. CSV exports use the shared
// formula-safe cell writer and are audited; the per-recipient file needs contacts:view, and shows
// full addresses only with contacts:export (masked otherwise: Agency members cannot export contacts).
// Click tracking: the dispatcher rewrites each https link of an email to /r/<token>; the public
// click address records the click and answers the address recorded for that link of that send.
import { randomUUID } from 'node:crypto';
import { recordBroadcastClick } from '../messaging/broadcast-clicks.js';
import { recordPushClick } from '../push/push-clicks.js';
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { csvCell } from '../../security/csv-cell.js';
import { AuditService } from '../audit/audit.service.js';
import { isUuid } from '../contacts/contact-input.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { ChannelsService } from './channels.service.js';
import { EmailEventsService, maskEmail } from './events.service.js';
import type { NormalisedEvent } from './providers/types.js';
import {
  ATTRIBUTION_DAYS,
  type ClickForAttribution,
  type CurrencyTotal,
  attributeOrders,
  clickToken,
  landingAddress,
  type OrderForAttribution,
  rate,
  readClickToken,
  revenueByCurrency,
  rewriteLinks,
  trackableLinks,
} from './report-rules.js';
import { mocksAllowed } from '../../mocks.js';

/** At most this many tracked links per send (more are left as they are). */
export const MAX_LINKS_PER_SEND = 100;
const DAY_MS = 86_400_000;

type Counts = {
  send_id: string;
  sent: number;
  delivered: number;
  hard_bounced: number;
  soft_bounced: number;
  opened_any: number;
  opened_human: number;
  clicked: number;
  unsubscribed: number;
  complained: number;
  open_events: number;
  machine_open_events: number;
  link_clicks: number;
  provider_clicks: number;
};

type SendInfo = { id: string; name: string; status: string; brand_id: string; brand_name: string; campaign_id: string | null; campaign_name: string | null; subject: string; time_zone: string; started_at: Date | null; finished_at: Date | null; scheduled_at: Date | null };

const COUNTS_SQL = `
  SELECT m.send_id,
         count(*) FILTER (WHERE m.status = 'sent')::int AS sent,
         count(*) FILTER (WHERE m.status = 'sent' AND m.outcome IS DISTINCT FROM 'bounced' AND m.outcome IS DISTINCT FROM 'soft_bounced'
                          AND (m.outcome IS NOT NULL OR m.opened_at IS NOT NULL OR m.clicked_at IS NOT NULL))::int AS delivered,
         count(*) FILTER (WHERE m.outcome = 'bounced')::int AS hard_bounced,
         count(*) FILTER (WHERE m.outcome = 'soft_bounced')::int AS soft_bounced,
         count(*) FILTER (WHERE m.opened_at IS NOT NULL OR m.clicked_at IS NOT NULL)::int AS opened_any,
         count(*) FILTER (WHERE m.human_opened_at IS NOT NULL OR m.clicked_at IS NOT NULL)::int AS opened_human,
         count(*) FILTER (WHERE m.clicked_at IS NOT NULL)::int AS clicked,
         count(*) FILTER (WHERE m.outcome = 'unsubscribed')::int AS unsubscribed,
         count(*) FILTER (WHERE m.outcome = 'complained')::int AS complained,
         coalesce(sum(ev.opens), 0)::int AS open_events,
         coalesce(sum(ev.machine_opens), 0)::int AS machine_open_events,
         coalesce(sum(lc.clicks), 0)::int AS link_clicks,
         coalesce(sum(ev.clicks), 0)::int AS provider_clicks
    FROM email.send_messages m
    LEFT JOIN LATERAL (
      SELECT count(*) FILTER (WHERE e.type = 'opened') AS opens, count(*) FILTER (WHERE e.type = 'opened' AND e.machine_open) AS machine_opens,
             count(*) FILTER (WHERE e.type = 'clicked' AND (e.url IS NULL OR e.url NOT LIKE '%/r/%')) AS clicks
        FROM email.provider_events e WHERE e.send_message_id = m.id) ev ON true
    LEFT JOIN LATERAL (SELECT count(*) AS clicks FROM email.link_clicks c WHERE c.message_id = m.id) lc ON true
   WHERE m.send_id = ANY($1::uuid[])
   GROUP BY m.send_id`;

/** The headline figures of a send, with each rate's denominator stated in its name. */
function figures(row: Counts | undefined, includeMpp: boolean) {
  const c: Counts = row ?? { send_id: '', sent: 0, delivered: 0, hard_bounced: 0, soft_bounced: 0, opened_any: 0, opened_human: 0, clicked: 0, unsubscribed: 0, complained: 0, open_events: 0, machine_open_events: 0, link_clicks: 0, provider_clicks: 0 };
  const opened = includeMpp ? c.opened_any : c.opened_human;
  const totalOpens = Math.max(c.open_events, c.opened_any);
  const totalClicks = Math.max(c.link_clicks + c.provider_clicks, c.clicked);
  return {
    counts: {
      sent: c.sent,
      delivered: c.delivered,
      bounced: c.hard_bounced + c.soft_bounced,
      hardBounced: c.hard_bounced,
      softBounced: c.soft_bounced,
      opened,
      openedLikelyReal: c.opened_human,
      openedMachineOnly: c.opened_any - c.opened_human,
      totalOpens,
      machineOpens: c.machine_open_events,
      clicked: c.clicked,
      totalClicks,
      unsubscribed: c.unsubscribed,
      complained: c.complained,
    },
    // Denominators: delivery and bounce of sent; open, click, unsubscribe and complaint of
    // delivered; click-to-open of opened (the same open definition as the open rate).
    rates: {
      delivery: rate(c.delivered, c.sent),
      bounce: rate(c.hard_bounced + c.soft_bounced, c.sent),
      open: rate(opened, c.delivered),
      click: rate(c.clicked, c.delivered),
      clickToOpen: rate(c.clicked, opened),
      unsubscribe: rate(c.unsubscribed, c.delivered),
      complaint: rate(c.complained, c.delivered),
    },
  };
}

const truthy = (value: unknown) => value === '1' || value === 'true' || value === 'include';
const DATE = /^\d{4}-\d{2}-\d{2}$/;

@Injectable()
export class EmailReportsService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ChannelsService) private readonly channels: ChannelsService,
    @Inject(EmailEventsService) private readonly events: EmailEventsService,
  ) {}

  // ------------------------------------------------------------ click tracking (the dispatcher)

  /**
   * The email's https links (not WHIN-MKT's own unsubscribe and preference links) rewritten to this
   * message's signed click addresses. Links are recorded per send (at most 100; more stay as they are).
   */
  async trackLinks(client: pg.PoolClient, tenantId: string, sendId: string, messageId: string, html: string, own: string[]): Promise<string> {
    const origin = this.config.webOrigin;
    const urls = trackableLinks(html, (url) => own.includes(url) || url.startsWith(`${origin}/`));
    if (!urls.length) return html;
    await client.query(
      `INSERT INTO email.send_links (send_id, position, url)
       SELECT $1, coalesce((SELECT max(position) FROM email.send_links WHERE send_id = $1), 0) + u.n, u.url
         FROM unnest($2::text[]) WITH ORDINALITY AS u(url, n)
        WHERE (SELECT count(*) FROM email.send_links WHERE send_id = $1) + u.n <= $3
          AND NOT EXISTS (SELECT 1 FROM email.send_links WHERE send_id = $1 AND url = u.url)
       ON CONFLICT (tenant_id, send_id, url) DO NOTHING`,
      [sendId, urls, MAX_LINKS_PER_SEND],
    );
    const { rows } = await client.query<{ id: string; url: string }>('SELECT id, url FROM email.send_links WHERE send_id = $1 AND url = ANY($2::text[])', [sendId, urls]);
    const ids = new Map(rows.map((row) => [row.url, row.id]));
    return rewriteLinks(html, (url) => {
      const linkId = ids.get(url);
      return linkId ? `${origin}/r/${clickToken(this.config.authSecret, tenantId, messageId, linkId)}` : null;
    });
  }

  /**
   * GET /v1/public/email/click/:token — records the click and answers where to go: the address
   * recorded for that link of that send (with wmc=<click id>), never anything from the request.
   */
  async click(token: string, now = new Date()): Promise<{ url: string }> {
    const parts = readClickToken(this.config.authSecret, token);
    if (!parts) throw new ApiError(404, 'email_click_link_invalid');
    return this.database.inTenant(parts.tenantId, async (client) => {
      const found = await client.query<{ url: string; send_id: string }>(
        `SELECT l.url, l.send_id FROM email.send_links l JOIN email.send_messages m ON m.send_id = l.send_id WHERE l.id = $1 AND m.id = $2`,
        [parts.linkId, parts.messageId],
      );
      const row = found.rows[0];
      if (!row) {
        // M07-03: the same address on a WhatsApp / SMS broadcast's tracked link.
        const broadcast = await recordBroadcastClick(client, parts.messageId, parts.linkId, now);
        // M07-07: then a push's tracked link (the delivery and the push).
        const push = broadcast ? null : await recordPushClick(client, parts.messageId, parts.linkId, now);
        const target = broadcast ? landingAddress(broadcast.url, broadcast.clickId) : push?.url ? landingAddress(push.url, parts.messageId) : null;
        if (!target) throw new ApiError(404, 'email_click_link_invalid');
        return { url: target };
      }
      const clickId = await this.recordClick(client, row.send_id, parts.messageId, parts.linkId, now);
      const url = landingAddress(row.url, clickId);
      if (!url) throw new ApiError(404, 'email_click_link_invalid');
      return { url };
    });
  }

  private async recordClick(client: pg.PoolClient, sendId: string, messageId: string, linkId: string, at: Date, sample = false): Promise<string> {
    const { rows } = await client.query<{ id: string }>(`INSERT INTO email.link_clicks (send_id, message_id, link_id, clicked_at, sample) VALUES ($1, $2, $3, $4, $5) RETURNING id`, [sendId, messageId, linkId, at, sample]);
    // A click shows a person opened the email.
    await client.query(
      `UPDATE email.send_messages SET clicked_at = coalesce(clicked_at, $2), opened_at = coalesce(opened_at, $2), human_opened_at = coalesce(human_opened_at, $2),
              outcome = coalesce(outcome, 'delivered'), updated_at = now() WHERE id = $1`,
      [messageId, at],
    );
    return rows[0]!.id;
  }

  // ------------------------------------------------------------ the reports

  private async sendInfo(client: pg.PoolClient, company: CompanyContext, id: string): Promise<SendInfo> {
    if (!isUuid(id)) throw ApiError.notFound();
    const { rows } = await client.query<SendInfo>(
      `SELECT s.id, s.name, s.status, s.brand_id, b.name AS brand_name, s.campaign_id, c.name AS campaign_name, s.subject, s.time_zone, s.started_at, s.finished_at, s.scheduled_at
         FROM email.sends s JOIN tenant.brands b ON b.id = s.brand_id LEFT JOIN campaigns.campaigns c ON c.id = s.campaign_id WHERE s.id = $1`,
      [id],
    );
    const row = rows[0];
    if (!row || !mayUseBrand(company, row.brand_id)) throw ApiError.notFound();
    return row;
  }

  private async counts(client: pg.PoolClient, sendIds: string[]): Promise<Map<string, Counts>> {
    if (!sendIds.length) return new Map();
    const { rows } = await client.query<Counts>(COUNTS_SQL, [sendIds]);
    return new Map(rows.map((row) => [row.send_id, row]));
  }

  /**
   * Orders attributed to these sends (WD-40), per send: every click of the brands' emails by the
   * people who ordered is considered, so a later click on another email wins (last click).
   */
  private async revenue(client: pg.PoolClient, sendIds: string[]): Promise<Map<string, { currency: string; amount: string; orderId: string; rule: string }[]>> {
    const out = new Map<string, { currency: string; amount: string; orderId: string; rule: string }[]>();
    if (!sendIds.length) return out;
    const span = await client.query<{ first: Date | null; last: Date | null; brands: string[] }>(
      `SELECT min(at) AS first, max(at) AS last, (SELECT array_agg(DISTINCT brand_id) FROM email.sends WHERE id = ANY($1::uuid[])) AS brands FROM (
         SELECT clicked_at AS at FROM email.send_messages WHERE send_id = ANY($1::uuid[]) AND clicked_at IS NOT NULL
         UNION ALL SELECT clicked_at FROM email.link_clicks WHERE send_id = ANY($1::uuid[])) x`,
      [sendIds],
    );
    const { first, last, brands } = span.rows[0]!;
    if (!first || !last) return out;
    const orders = await client.query<{ id: string; brand_id: string; contact_id: string | null; email: string | null; click_id: string | null; currency: string; amount: string; ordered_at: Date }>(
      `SELECT id, brand_id, contact_id, email, click_id, currency, amount::text, ordered_at FROM sales.orders
        WHERE brand_id = ANY($1::uuid[]) AND ordered_at >= $2 AND ordered_at <= $3::timestamptz + make_interval(days => $4) ORDER BY ordered_at LIMIT 20000`,
      [brands, first, last, ATTRIBUTION_DAYS],
    );
    if (!orders.rows.length) return out;
    const emails = [...new Set(orders.rows.map((order) => order.email).filter((email): email is string => Boolean(email)))];
    const contacts = [...new Set(orders.rows.map((order) => order.contact_id).filter((id): id is string => Boolean(id)))];
    const clickIds = orders.rows.map((order) => order.click_id).filter((id): id is string => Boolean(id));
    const from = new Date(orders.rows[0]!.ordered_at.getTime() - ATTRIBUTION_DAYS * DAY_MS);
    const to = orders.rows[orders.rows.length - 1]!.ordered_at;
    const clicks = await client.query<{ id: string; send_id: string; brand_id: string; contact_id: string | null; email: string; at: Date }>(
      `SELECT c.id::text, c.send_id, m.brand_id, m.contact_id, m.email, c.clicked_at AS at FROM email.link_clicks c JOIN email.send_messages m ON m.id = c.message_id
        WHERE m.brand_id = ANY($1::uuid[]) AND c.clicked_at BETWEEN $2 AND $3 AND (m.email = ANY($4::text[]) OR m.contact_id = ANY($5::uuid[]) OR c.id = ANY($6::uuid[]))
       UNION ALL
       SELECT m.id::text, m.send_id, m.brand_id, m.contact_id, m.email, m.clicked_at FROM email.send_messages m
        WHERE m.brand_id = ANY($1::uuid[]) AND m.clicked_at BETWEEN $2 AND $3 AND (m.email = ANY($4::text[]) OR m.contact_id = ANY($5::uuid[]))
          AND NOT EXISTS (SELECT 1 FROM email.link_clicks c WHERE c.message_id = m.id)`,
      [brands, from, to, emails, contacts, clickIds],
    );
    const forRules: ClickForAttribution[] = clicks.rows.map((click) => ({ id: click.id, sendId: click.send_id, brandId: click.brand_id, contactId: click.contact_id, email: click.email, at: click.at }));
    const ordersForRules: OrderForAttribution[] = orders.rows.map((order) => ({ id: order.id, brandId: order.brand_id, contactId: order.contact_id, email: order.email, clickId: order.click_id, orderedAt: order.ordered_at }));
    const byId = new Map(orders.rows.map((order) => [order.id, order]));
    const wanted = new Set(sendIds);
    for (const attribution of attributeOrders(ordersForRules, forRules)) {
      if (!wanted.has(attribution.sendId)) continue;
      const order = byId.get(attribution.orderId)!;
      const list = out.get(attribution.sendId) ?? [];
      list.push({ currency: order.currency, amount: order.amount, orderId: order.id, rule: attribution.rule });
      out.set(attribution.sendId, list);
    }
    return out;
  }

  private revenueOf(orders: { currency: string; amount: string }[] | undefined, delivered: number): { orders: number; currencies: CurrencyTotal[] } {
    const list = orders ?? [];
    return { orders: list.length, currencies: revenueByCurrency(list, delivered) };
  }

  /** GET /v1/email/reports?brandId=&campaignId=&from=&to=&mpp=include — every send that started. */
  async list(company: CompanyContext, query: Record<string, unknown>) {
    const includeMpp = truthy(query.mpp);
    const brandId = typeof query.brandId === 'string' && isUuid(query.brandId) ? query.brandId : null;
    const campaignId = typeof query.campaignId === 'string' && isUuid(query.campaignId) ? query.campaignId : null;
    const from = typeof query.from === 'string' && DATE.test(query.from) ? query.from : null;
    const to = typeof query.to === 'string' && DATE.test(query.to) ? query.to : null;
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<SendInfo>(
        `SELECT s.id, s.name, s.status, s.brand_id, b.name AS brand_name, s.campaign_id, c.name AS campaign_name, s.subject, s.time_zone, s.started_at, s.finished_at, s.scheduled_at
           FROM email.sends s JOIN tenant.brands b ON b.id = s.brand_id LEFT JOIN campaigns.campaigns c ON c.id = s.campaign_id
          WHERE s.started_at IS NOT NULL AND ($1::uuid[] IS NULL OR s.brand_id = ANY($1::uuid[])) AND ($2::uuid IS NULL OR s.brand_id = $2) AND ($3::uuid IS NULL OR s.campaign_id = $3)
            AND ($4::date IS NULL OR (s.started_at AT TIME ZONE s.time_zone)::date >= $4::date) AND ($5::date IS NULL OR (s.started_at AT TIME ZONE s.time_zone)::date <= $5::date)
          ORDER BY s.started_at DESC, s.id LIMIT 200`,
        [company.brandIds, brandId, campaignId, from, to],
      );
      const ids = rows.map((row) => row.id);
      const counts = await this.counts(client, ids);
      const revenue = await this.revenue(client, ids);
      const brands = await client.query<{ id: string; name: string }>(`SELECT id, name FROM tenant.brands WHERE ($1::uuid[] IS NULL OR id = ANY($1::uuid[])) ORDER BY name`, [company.brandIds]);
      const campaigns = await client.query<{ id: string; name: string }>(
        `SELECT DISTINCT c.id, c.name FROM campaigns.campaigns c JOIN email.sends s ON s.campaign_id = c.id WHERE s.started_at IS NOT NULL AND ($1::uuid[] IS NULL OR s.brand_id = ANY($1::uuid[])) ORDER BY c.name`,
        [company.brandIds],
      );
      return {
        includeMpp,
        filters: { brandId, campaignId, from, to },
        brands: brands.rows,
        campaigns: campaigns.rows,
        items: rows.map((row) => {
          const f = figures(counts.get(row.id), includeMpp);
          return {
            id: row.id,
            name: row.name,
            status: row.status,
            brand: { id: row.brand_id, name: row.brand_name },
            campaign: row.campaign_id ? { id: row.campaign_id, name: row.campaign_name } : null,
            startedAt: row.started_at?.toISOString() ?? null,
            timeZone: row.time_zone,
            ...f,
            revenue: this.revenueOf(revenue.get(row.id), f.counts.delivered),
          };
        }),
      };
    });
  }

  /** GET /v1/email/sends/:id/report?mpp=include&bucket=hour|day */
  async report(company: CompanyContext, id: string, query: Record<string, unknown>) {
    const includeMpp = truthy(query.mpp);
    return this.database.inTenant(company.tenantId, async (client) => {
      const send = await this.sendInfo(client, company, id);
      if (!send.started_at) throw new ApiError(409, 'email_report_not_started');
      const counts = await this.counts(client, [send.id]);
      const f = figures(counts.get(send.id), includeMpp);
      const revenue = await this.revenue(client, [send.id]);
      const links = await this.links(client, send.id);
      const timeline = await this.timeline(client, send, includeMpp, query.bucket);
      return {
        send: {
          id: send.id,
          name: send.name,
          status: send.status,
          subject: send.subject,
          brand: { id: send.brand_id, name: send.brand_name },
          campaign: send.campaign_id ? { id: send.campaign_id, name: send.campaign_name } : null,
          startedAt: send.started_at.toISOString(),
          finishedAt: send.finished_at?.toISOString() ?? null,
          timeZone: send.time_zone,
        },
        includeMpp,
        ...f,
        links,
        timeline,
        revenue: { ...this.revenueOf(revenue.get(send.id), f.counts.delivered), windowDays: ATTRIBUTION_DAYS, source: 'whin_mkt_orders' },
        can: { exportRecipients: can(company, 'contacts:view'), fullAddresses: can(company, 'contacts:export'), simulate: can(company, 'integrations:manage') && mocksAllowed(this.config) },
      };
    });
  }

  private async links(client: pg.PoolClient, sendId: string) {
    const { rows } = await client.query<{ id: string; position: number; url: string; total: number; unique: number }>(
      `SELECT l.id, l.position, l.url, count(c.id)::int AS total, count(DISTINCT c.message_id)::int AS unique
         FROM email.send_links l LEFT JOIN email.link_clicks c ON c.link_id = l.id WHERE l.send_id = $1 GROUP BY l.id ORDER BY l.position`,
      [sendId],
    );
    return rows.map((row) => ({ id: row.id, position: row.position, url: row.url, uniqueClicks: row.unique, totalClicks: row.total }));
  }

  /**
   * Opens and clicks per hour (the first 48 hours) or per day (up to 30 days), in the send's time
   * zone. "auto": hours when everything happened within 48 hours of the start, else days.
   */
  private async timeline(client: pg.PoolClient, send: SendInfo, includeMpp: boolean, asked: unknown) {
    const events = `
      SELECT coalesce(e.occurred_at, e.received_at) AS at, 'open' AS kind FROM email.provider_events e JOIN email.send_messages m ON m.id = e.send_message_id
       WHERE m.send_id = $1 AND e.type = 'opened' AND ($2 OR NOT e.machine_open)
      UNION ALL SELECT clicked_at, 'click' FROM email.link_clicks WHERE send_id = $1`;
    const span = await client.query<{ last: Date | null }>(`SELECT max(at) AS last FROM (${events}) x`, [send.id, includeMpp]);
    const last = span.rows[0]!.last;
    const started = send.started_at!;
    const bucket: 'hour' | 'day' = asked === 'hour' || asked === 'day' ? asked : last && last.getTime() - started.getTime() > 48 * 3600_000 ? 'day' : 'hour';
    const { rows } = await client.query<{ at: string; opens: number; clicks: number }>(
      `WITH ev AS (${events}),
            b AS (SELECT date_trunc($3, at AT TIME ZONE $4) AS slot, kind FROM ev),
            r AS (SELECT date_trunc($3, $5::timestamptz AT TIME ZONE $4) AS first,
                         CASE WHEN $3 = 'hour' THEN date_trunc('hour', $5::timestamptz AT TIME ZONE $4) + interval '47 hours'
                              ELSE least(date_trunc('day', $5::timestamptz AT TIME ZONE $4) + interval '29 days',
                                         greatest(date_trunc('day', $5::timestamptz AT TIME ZONE $4) + interval '6 days', date_trunc('day', coalesce($6::timestamptz, $5::timestamptz) AT TIME ZONE $4))) END AS last)
       SELECT to_char(g, 'YYYY-MM-DD"T"HH24:00') AS at,
              count(b.kind) FILTER (WHERE b.kind = 'open')::int AS opens, count(b.kind) FILTER (WHERE b.kind = 'click')::int AS clicks
         FROM r, generate_series(r.first, r.last, CASE WHEN $3 = 'hour' THEN interval '1 hour' ELSE interval '1 day' END) g
         LEFT JOIN b ON b.slot = g
        GROUP BY g ORDER BY g`,
      [send.id, includeMpp, bucket, send.time_zone, started, last],
    );
    return { bucket, points: rows };
  }

  // ------------------------------------------------------------ CSV

  /** GET /v1/email/sends/:id/report/export?part=summary|links|recipients */
  async exportCsv(company: CompanyContext, id: string, query: Record<string, unknown>): Promise<{ csv: string; filename: string }> {
    const part = query.part === 'links' || query.part === 'recipients' ? query.part : 'summary';
    if (part === 'recipients' && !can(company, 'contacts:view')) throw ApiError.forbidden();
    const report = await this.report(company, id, query);
    let lines: (string | number | null)[][];
    if (part === 'summary') {
      const c = report.counts;
      const r = report.rates;
      lines = [
        ['metric', 'value', 'rate_percent', 'rate_of'],
        ['send', report.send.name, '', ''],
        ['started_at', report.send.startedAt, '', ''],
        ['sent', c.sent, '', ''],
        ['delivered', c.delivered, r.delivery, 'sent'],
        ['bounced_hard', c.hardBounced, '', ''],
        ['bounced_soft', c.softBounced, '', ''],
        ['bounced', c.bounced, r.bounce, 'sent'],
        [report.includeMpp ? 'opened_unique_incl_machine' : 'opened_unique_likely_real', c.opened, r.open, 'delivered'],
        ['opened_likely_real', c.openedLikelyReal, '', ''],
        ['opened_machine_only', c.openedMachineOnly, '', ''],
        ['opens_total', c.totalOpens, '', ''],
        ['opens_machine', c.machineOpens, '', ''],
        ['clicked_unique', c.clicked, r.click, 'delivered'],
        ['click_to_open', c.clicked, r.clickToOpen, 'opened'],
        ['clicks_total', c.totalClicks, '', ''],
        ['unsubscribed', c.unsubscribed, r.unsubscribe, 'delivered'],
        ['complained', c.complained, r.complaint, 'delivered'],
        ['attributed_orders', report.revenue.orders, '', ''],
        ...report.revenue.currencies.flatMap((total) => [
          [`revenue_${total.currency}`, total.revenue, '', ''],
          [`revenue_per_delivered_${total.currency}`, total.perRecipient, '', ''],
        ]),
      ];
    } else if (part === 'links') {
      lines = [['position', 'url', 'unique_clicks', 'total_clicks'], ...report.links.map((link) => [link.position, link.url, link.uniqueClicks, link.totalClicks])];
    } else {
      const rows = await this.database.inTenant(company.tenantId, (client) =>
        client.query<{ email: string; status: string; reason: string | null; outcome: string | null; sent_at: Date | null; opened_at: Date | null; human_opened_at: Date | null; clicked_at: Date | null; clicks: number }>(
          `SELECT m.email, m.status, m.reason, m.outcome, m.sent_at, m.opened_at, m.human_opened_at, m.clicked_at, (SELECT count(*)::int FROM email.link_clicks c WHERE c.message_id = m.id) AS clicks
             FROM email.send_messages m WHERE m.send_id = $1 ORDER BY m.email LIMIT 50000`,
          [report.send.id],
        ),
      );
      // Full addresses only for people who may take contacts out of the app (contacts:export).
      const full = can(company, 'contacts:export');
      lines = [
        ['email', 'status', 'reason', 'outcome', 'sent_at', 'opened', 'opened_by_machine_only', 'clicked', 'link_clicks'],
        ...rows.rows.map((row) => [
          full ? row.email : maskEmail(row.email),
          row.status,
          row.reason ?? '',
          row.outcome ?? '',
          row.sent_at?.toISOString() ?? '',
          row.opened_at || row.clicked_at ? 'yes' : 'no',
          row.opened_at && !row.human_opened_at && !row.clicked_at ? 'yes' : 'no',
          row.clicked_at ? 'yes' : 'no',
          row.clicks,
        ]),
      ];
    }
    await this.database.inTenant(company.tenantId, (client) =>
      this.audit.record(client, { action: 'export', record: { type: 'email_send', id: report.send.id, label: report.send.name }, after: { report: part, rows: lines.length - 1, machineOpensIncluded: report.includeMpp } }),
    );
    const csv = `﻿${lines.map((line) => line.map((cell) => csvCell(cell, true)).join(',')).join('\r\n')}\r\n`;
    const slug = report.send.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'email';
    return { csv, filename: `email-report-${slug}-${part}.csv` };
  }

  // ------------------------------------------------------------ local engagement (mock only)

  /**
   * POST /v1/email/sends/:id/simulate-engagement — local mock provider only: provider events for
   * the send's recipients through the same path real webhooks take (delivered for all, opens for
   * two in three, of which every fourth is an Apple machine open; no bounces, so nobody is suppressed), clicks
   * through the click recorder on the send's links, and a sample-shop order for the first clicker.
   * Running it again adds nothing new (events are stored once per id; clicked people are skipped).
   */
  async simulateEngagement(company: CompanyContext, id: string) {
    if (!mocksAllowed(this.config)) throw ApiError.notFound();
    const send = await this.database.inTenant(company.tenantId, (client) => this.sendInfo(client, company, id));
    if (!send.started_at) throw new ApiError(409, 'email_report_not_started');
    const config = await this.database.inTenant(company.tenantId, (client) => this.channels.configRow(client, send.brand_id));
    if (!config) throw new ApiError(409, 'email_provider_not_set');
    if (config.mode !== 'mock') throw new ApiError(409, 'email_mock_only');
    const messages = await this.database.inTenant(company.tenantId, (client) =>
      client.query<{ id: string; email: string; contact_id: string | null; provider_message_id: string | null; sent_at: Date; clicked: boolean }>(
        `SELECT m.id, m.email, m.contact_id, m.provider_message_id, m.sent_at, EXISTS (SELECT 1 FROM email.link_clicks c WHERE c.message_id = m.id) AS clicked
           FROM email.send_messages m WHERE m.send_id = $1 AND m.status = 'sent' ORDER BY m.email LIMIT 500`,
        [send.id],
      ),
    );
    const now = Date.now();
    const at = (sentAt: Date, minutes: number) => new Date(Math.min(sentAt.getTime() + minutes * 60_000, now - 1000)).toISOString();
    const events: NormalisedEvent[] = [];
    const list = messages.rows;
    list.forEach((message, index) => {
      const base = { email: message.email, bounce: null, messageId: message.provider_message_id, url: null, reason: null };
      events.push({ ...base, eventId: `simsend_${message.id}_delivered`, type: 'delivered', occurredAt: at(message.sent_at, 1) });
      if (index % 3 === 2) return;
      const machine = index % 4 === 0;
      events.push({ ...base, eventId: `simsend_${message.id}_open`, type: 'opened', occurredAt: at(message.sent_at, machine ? 2 : 30 + index * 17), ...(machine ? { userAgent: 'Mozilla/5.0', ip: '17.58.0.10' } : { userAgent: 'Mozilla/5.0 (Windows NT 10.0) Thunderbird/128.0', ip: '203.0.113.10' }) });
    });
    const ingested = await this.events.ingest(config, events);
    let clicks = 0;
    let orders = 0;
    await this.database.inTenant(company.tenantId, async (client) => {
      const links = await client.query<{ id: string }>('SELECT id FROM email.send_links WHERE send_id = $1 ORDER BY position', [send.id]);
      if (!links.rows.length) return;
      const currency = (await client.query<{ currency: string }>('SELECT currency FROM tenant.companies WHERE id = $1', [company.tenantId])).rows[0]!.currency;
      for (const [index, message] of list.entries()) {
        if (index % 3 !== 0 || message.clicked) continue;
        const link = links.rows[(index / 3) % links.rows.length]!;
        const clickedAt = new Date(at(message.sent_at, 45 + index * 17));
        const clickId = await this.recordClick(client, send.id, message.id, link.id, clickedAt);
        clicks += 1;
        if (orders === 0) {
          const inserted = await client.query(
            `INSERT INTO sales.orders (brand_id, source, external_id, contact_id, email, click_id, currency, amount, ordered_at)
             VALUES ($1, 'mock_shop', $2, $3, $4, $5, $6, '2499.00', least($7::timestamptz + interval '20 minutes', now())) ON CONFLICT DO NOTHING`,
            [send.brand_id, `SIM-${message.id.slice(0, 8)}-${randomUUID().slice(0, 4)}`, message.contact_id, message.email, clickId, currency, clickedAt],
          );
          orders += inserted.rowCount ?? 0;
        }
      }
      await this.audit.record(client, { action: 'send', record: { type: 'email_send', id: send.id, label: send.name }, after: { simulatedEngagement: true, events: ingested.stored, clicks, orders } });
    });
    return { events: ingested.stored, duplicates: ingested.duplicates, clicks, orders, recipients: list.length };
  }
}
