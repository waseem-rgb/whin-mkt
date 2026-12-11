// M25-07: anomaly alerts. Once a day per company (from 06:00 company time) yesterday is checked
// against the 28 days before it for leads, spend (per currency), cost per lead, email open rate and
// WhatsApp read rate, with the robust rule in anomaly-rules.ts and minimum volumes. Each metric,
// currency and day is flagged at most once (like the ads pacing alerts) and raises an Inbox notice
// addressed to each person who may see it (money only with budget:view; fix round 1). The figures
// are company-wide, so Agency members (brand-scoped) do not see anomaly alerts (WD-242). Settings (on/off, sensitivity)
// need company:edit; settings and dismissals are audited.
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { registerLoop } from '../../background/loops.js';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { AGENTS } from '../ai/agents.js';
import { localParts } from '../analytics/weekly-report.service.js';
import { AuditService } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { permissionsOf } from '../identity/permissions.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import { InboxService } from '../inbox/inbox.service.js';
import { onlyActive } from '../platform/site-settings.js';
import { showValue } from './answer.js';
import { check, SENSITIVITIES, type Sensitivity } from './anomaly-rules.js';
import { InsightsService, mayAsk, mayUseMoney } from './insights.service.js';
import { companyMembers } from './members.js';
import { type Lang, metricOf, type MetricKey, type Plan, shiftDate } from './semantic-layer.js';

const TICK_MS = 30 * 60_000;
const CHECK_FROM_HOUR = 6;
export const ANOMALY_TYPE = 'insights.anomaly';
export const ANOMALY_MONEY_TYPE = 'insights.anomaly-money';
export const ANOMALY_METRICS = ['leads', 'spend', 'cost_per_lead', 'email_open_rate', 'whatsapp_read_rate'] as const;

type Row = {
  id: string;
  metric: MetricKey;
  currency: string;
  day: string;
  value: string;
  median: string;
  low: string;
  high: string;
  score: string;
  direction: 'up' | 'down';
  status: 'open' | 'dismissed';
  dismissed_by_name: string | null;
  dismissed_at: Date | null;
  created_at: Date;
};
const COLUMNS = 'id, metric, currency, day::text, value::text, median::text, low::text, high::text, score::text, direction, status, dismissed_by_name, dismissed_at, created_at';

/** Anomaly alerts are company-wide figures: people who see every brand and analytics. */
export const mayReadAnomalies = (company: CompanyContext) => mayAsk(company) && company.brandIds === null;
export const mayEditAnomalySettings = (company: CompanyContext) => mayReadAnomalies(company) && can(company, 'company:edit');

const fixed = (value: number, decimals = 2) => value.toFixed(decimals);
const names = (key: MetricKey) => metricOf(key)!.name;

@Injectable()
export class AnomaliesService implements OnModuleInit {
  private readonly logger = new Logger('InsightsAnomalies');

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(InboxService) private readonly inbox: InboxService,
    @Inject(InsightsService) private readonly insights: InsightsService,
  ) {}

  onModuleInit(): void {
    const describe = {
      name: { en: 'Unusual figure', ar: 'رقم غير معتاد', hi: 'असामान्य आँकड़ा' },
      fields: { day: { en: 'Day', ar: 'اليوم', hi: 'दिन' }, value: { en: 'Value', ar: 'القيمة', hi: 'मान' }, expected: { en: 'Usual range', ar: 'النطاق المعتاد', hi: 'सामान्य दायरा' } },
      reasons: {
        insights_anomaly: { en: '{en}', ar: '{ar}', hi: '{hi}' },
        insights_anomaly_why: { en: 'Open Ask your data → Alerts and use "Why did this happen?" to see what changed.', ar: 'افتح اسأل بياناتك ← التنبيهات واستخدم "لماذا حدث هذا؟" لمعرفة ما تغيّر.', hi: 'अपने डेटा से पूछें → अलर्ट खोलें और "ऐसा क्यों हुआ?" से देखें कि क्या बदला।' },
      },
    };
    this.inbox.registerType(ANOMALY_TYPE, { permission: 'analytics:view', notice: true, describe });
    this.inbox.registerType(ANOMALY_MONEY_TYPE, { permission: 'budget:view', notice: true, describe });
    // M19-01: a named loop (worker processes only, one at a time under its lease), not a timer.
    registerLoop({ name: 'insights.anomalies', everyMs: TICK_MS, firstAfterMs: 60_000, run: () => this.tick() });
  }

  private async settings(client: pg.PoolClient): Promise<{ enabled: boolean; sensitivity: Sensitivity; lastCheckedOn: string | null }> {
    const row = (await client.query<{ enabled: boolean; sensitivity: Sensitivity; last_checked_on: string | null }>('SELECT enabled, sensitivity, last_checked_on::text FROM insights.anomaly_settings')).rows[0];
    return { enabled: row?.enabled ?? true, sensitivity: row?.sensitivity ?? 'normal', lastCheckedOn: row?.last_checked_on ?? null };
  }

  /** The words of an alert in one language: "Leads on 2026-12-10: 20, usually 2 – 6 (up)." */
  private text(row: Pick<Row, 'metric' | 'currency' | 'day' | 'value' | 'low' | 'high' | 'direction'>, language: Lang) {
    const metric = metricOf(row.metric)!;
    const currency = row.currency || null;
    const show = (value: string) => showValue(metric.unit === 'count' ? String(Math.round(Number(value))) : value, metric, currency);
    const value = show(row.value);
    const range = `${show(row.low)} – ${show(row.high)}`;
    const name = metric.name[language];
    if (language === 'ar') return `${name} يوم ${row.day}: ${value}، والمعتاد ${range} (${row.direction === 'up' ? 'أعلى' : 'أقل'} من المعتاد).`;
    if (language === 'hi') return `${row.day} को ${name}: ${value}, आम तौर पर ${range} (सामान्य से ${row.direction === 'up' ? 'ज़्यादा' : 'कम'})।`;
    return `${name} on ${row.day}: ${value}, usually ${range} (${row.direction === 'up' ? 'higher' : 'lower'} than usual).`;
  }

  private view(row: Row, language: Lang) {
    const metric = metricOf(row.metric)!;
    const currency = row.currency || null;
    const show = (value: string) => showValue(metric.unit === 'count' ? String(Math.round(Number(value))) : value, metric, currency);
    // The plan behind it, for "Why did this happen?" (yesterday against the day before).
    const plan: Plan = { metric: row.metric, period: { code: 'range', from: row.day, to: row.day }, groupBy: null, compare: true, filters: {}, top: null };
    return {
      id: row.id,
      metric: row.metric,
      metricName: metric.name[language],
      money: metric.money,
      currency,
      day: row.day,
      valueText: show(row.value),
      expectedText: `${show(row.low)} – ${show(row.high)}`,
      medianText: show(row.median),
      score: row.score,
      direction: row.direction,
      text: this.text(row, language),
      status: row.status,
      dismissedBy: row.dismissed_by_name,
      dismissedAt: row.dismissed_at?.toISOString() ?? null,
      plan,
    };
  }

  /** GET /v1/insights/anomalies: the last 30 days' alerts the reader may see, and the settings. */
  async list(company: CompanyContext, language: Lang) {
    if (!mayAsk(company)) throw ApiError.forbidden();
    return this.database.inTenant(company.tenantId, async (client) => {
      const settings = await this.settings(client);
      const base = { settings: { enabled: settings.enabled, sensitivity: settings.sensitivity }, canEdit: mayEditAnomalySettings(company), visible: mayReadAnomalies(company) };
      if (!mayReadAnomalies(company)) return { ...base, items: [] };
      const { rows } = await client.query<Row>(`SELECT ${COLUMNS} FROM insights.anomalies WHERE day >= current_date - 30 ORDER BY day DESC, score DESC, id`);
      return { ...base, items: rows.filter((row) => !metricOf(row.metric)?.money || mayUseMoney(company)).map((row) => this.view(row, language)) };
    });
  }

  /** PUT /v1/insights/anomalies/settings { enabled?, sensitivity? } (audited). */
  async updateSettings(company: CompanyContext, body: unknown) {
    if (!mayEditAnomalySettings(company)) throw ApiError.forbidden();
    const input = objectWithOnly(body ?? {}, ['enabled', 'sensitivity']);
    if (input.enabled !== undefined && typeof input.enabled !== 'boolean') throw ApiError.invalidFields([{ field: 'enabled', code: 'field_invalid' }]);
    if (input.sensitivity !== undefined && !(SENSITIVITIES as readonly unknown[]).includes(input.sensitivity)) throw ApiError.invalidFields([{ field: 'sensitivity', code: 'field_invalid' }]);
    return this.database.inTenant(company.tenantId, async (client) => {
      const before = await this.settings(client);
      const after = { enabled: (input.enabled as boolean | undefined) ?? before.enabled, sensitivity: (input.sensitivity as Sensitivity | undefined) ?? before.sensitivity };
      await client.query(
        `INSERT INTO insights.anomaly_settings (tenant_id, enabled, sensitivity, updated_by_name) VALUES (app.current_tenant_id(), $1, $2, $3)
         ON CONFLICT (tenant_id) DO UPDATE SET enabled = $1, sensitivity = $2, updated_by_name = $3, updated_at = now()`,
        [after.enabled, after.sensitivity, company.userName],
      );
      await this.audit.record(client, { action: 'update', record: { type: 'anomaly_settings', id: null, label: 'Anomaly alerts' }, before: { enabled: before.enabled, sensitivity: before.sensitivity }, after });
      return after;
    });
  }

  /** POST /v1/insights/anomalies/:id/dismiss (audited). */
  async dismiss(company: CompanyContext, id: string, language: Lang) {
    if (!mayAsk(company)) throw ApiError.forbidden();
    // People limited to some brands do not see company-wide alerts at all.
    if (!mayReadAnomalies(company) || !isUuid(id)) throw ApiError.notFound();
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = (await client.query<Row>(`SELECT ${COLUMNS} FROM insights.anomalies WHERE id = $1 FOR UPDATE`, [id])).rows[0];
      if (!row || (metricOf(row.metric)?.money && !mayUseMoney(company))) throw ApiError.notFound();
      if (row.status === 'dismissed') return this.view(row, language);
      const updated = (await client.query<Row>(`UPDATE insights.anomalies SET status = 'dismissed', dismissed_by_name = $2, dismissed_at = now() WHERE id = $1 RETURNING ${COLUMNS}`, [id, company.userName])).rows[0]!;
      await this.audit.record(client, { action: 'dismiss', record: { type: 'anomaly', id, label: `${names(row.metric).en} ${row.day}` }, before: { status: 'open' }, after: { status: 'dismissed' } });
      return this.view(updated, language);
    });
  }

  /** POST /v1/insights/anomalies/check: check yesterday now (company:edit). */
  async checkNow(company: CompanyContext) {
    if (!mayEditAnomalySettings(company)) throw ApiError.forbidden();
    const today = await this.database.inTenant(company.tenantId, async (client) => (await client.query<{ today: string }>(`SELECT (now() AT TIME ZONE time_zone)::date::text AS today FROM tenant.companies`)).rows[0]!.today);
    const found = await this.detect(company.tenantId, shiftDate(today, -1));
    return { day: shiftDate(today, -1), found: found.length };
  }

  /** The company's first Owner: the reader the check runs as (every brand, every figure). */
  private async owner(tenantId: string): Promise<CompanyContext | null> {
    return this.database.inTenant(tenantId, async (client) => {
      const row = (await client.query<{ id: string; name: string }>(`SELECT u.id, u.name FROM identity.memberships m JOIN identity.users u ON u.id = m.user_id WHERE m.tenant_id = $1 AND m.role = 'owner' ORDER BY m.created_at, u.id LIMIT 1`, [tenantId])).rows[0];
      return row ? { tenantId, role: 'owner', userId: row.id, userName: row.name, permissions: permissionsOf('owner'), brandIds: null } : null;
    });
  }

  /** One metric per day over 29 days (28 of history and `day`), per currency. */
  private async series(owner: CompanyContext, metric: MetricKey, day: string): Promise<Map<string, Map<string, number>>> {
    const from = shiftDate(day, -28);
    const result = await this.insights.runPlan(owner, { metric, period: { code: 'range', from, to: day }, groupBy: 'day', compare: false, filters: {}, top: null });
    const out = new Map<string, Map<string, number>>();
    for (const row of result.rows) {
      if (row.value === null) continue;
      const currency = metricOf(metric)!.currency === 'row' ? (row.currency ?? '') : metricOf(metric)!.currency === 'company' ? result.companyCurrency : '';
      if (!out.has(currency)) out.set(currency, new Map());
      out.get(currency)!.set(row.key, Number(row.value));
    }
    return out;
  }

  /**
   * Checks `day` for one company and records what is unusual (each metric, currency and day once).
   * Returns the new alerts' ids.
   */
  async detect(tenantId: string, day: string): Promise<string[]> {
    const owner = await this.owner(tenantId);
    if (!owner) return [];
    const { sensitivity } = await this.database.inTenant(tenantId, (client) => this.settings(client));
    const days = Array.from({ length: 28 }, (_, index) => shiftDate(day, index - 28));
    const leads = (await this.series(owner, 'leads', day)).get('') ?? new Map<string, number>();
    const emailSent = (await this.series(owner, 'email_sent', day)).get('') ?? new Map<string, number>();
    const whatsappSent = (await this.series(owner, 'whatsapp_sent', day)).get('') ?? new Map<string, number>();
    const leadHistory = days.map((each) => leads.get(each) ?? 0);
    const medianLeads = [...leadHistory].sort((a, b) => a - b)[14] ?? 0;
    const found: { metric: MetricKey; currency: string; result: NonNullable<ReturnType<typeof check>> }[] = [];

    // Leads: counted every day (a missing day is 0); at least 2 a day usually, or 10 yesterday.
    {
      const value = leads.get(day) ?? 0;
      if (medianLeads >= 2 || value >= 10) {
        const result = check(leadHistory, value, sensitivity, 1);
        if (result) found.push({ metric: 'leads', currency: '', result });
      }
    }
    // Spend per currency (a missing day is 0); only where there is usually spend.
    for (const [currency, values] of await this.series(owner, 'spend', day)) {
      const history = days.map((each) => values.get(each) ?? 0);
      if (history.filter((value) => value > 0).length < 14) continue;
      const result = check(history, values.get(day) ?? 0, sensitivity, 1);
      if (result) found.push({ metric: 'spend', currency, result });
    }
    // Cost per lead: days with at least 3 leads.
    for (const [currency, values] of await this.series(owner, 'cost_per_lead', day)) {
      const value = values.get(day);
      if (value === undefined || (leads.get(day) ?? 0) < 3) continue;
      const history = days.filter((each) => values.has(each) && (leads.get(each) ?? 0) >= 3).map((each) => values.get(each)!);
      const result = check(history, value, sensitivity, 0.01);
      if (result) found.push({ metric: 'cost_per_lead', currency, result });
    }
    // Rates: days with at least 50 sent.
    for (const [metric, sent] of [['email_open_rate', emailSent], ['whatsapp_read_rate', whatsappSent]] as const) {
      const values = (await this.series(owner, metric, day)).get('') ?? new Map<string, number>();
      const value = values.get(day);
      if (value === undefined || (sent.get(day) ?? 0) < 50) continue;
      const history = days.filter((each) => values.has(each) && (sent.get(each) ?? 0) >= 50).map((each) => values.get(each)!);
      const result = check(history, value, sensitivity, 1);
      if (result) found.push({ metric, currency: '', result });
    }

    if (!found.length) return [];
    return this.database.inTenant(tenantId, async (client) => {
      // Each alert's notice goes to each person allowed to see it (every brand; money with budget:view).
      const readers = (await companyMembers(client, tenantId)).filter((member) => mayReadAnomalies(member.context));
      const ids: string[] = [];
      for (const item of found) {
        const decimals = metricOf(item.metric)!.unit === 'percent' ? 1 : 2;
        const values = { value: fixed(item.result.value, decimals), median: fixed(item.result.median, decimals), low: fixed(item.result.low, decimals), high: fixed(item.result.high, decimals) };
        const inserted = await client.query<Row>(
          `INSERT INTO insights.anomalies (metric, currency, day, value, median, low, high, score, direction) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           ON CONFLICT (tenant_id, metric, currency, day) DO NOTHING RETURNING ${COLUMNS}`,
          [item.metric, item.currency, day, values.value, values.median, values.low, values.high, fixed(item.result.score), item.result.direction],
        );
        const row = inserted.rows[0];
        if (!row) continue;
        const money = metricOf(item.metric)!.money;
        let first: string | null = null;
        for (const reader of readers) {
          if (money && !mayUseMoney(reader.context)) continue;
          const requestId = await this.inbox.raise(client, {
            type: money ? ANOMALY_MONEY_TYPE : ANOMALY_TYPE,
            title: `Unusual ${names(item.metric).en.toLowerCase()}${item.currency ? ` (${item.currency})` : ''} on ${day}`,
            record: { type: 'anomaly', id: row.id, label: `${names(item.metric).en} ${day}` },
            requestedBy: { type: 'agent', agentName: AGENTS.analyst.name, onBehalfOf: { id: owner.userId, name: owner.userName } },
            after: { day, value: values.value, expected: `${values.low} – ${values.high}` },
            reasons: [{ code: 'insights_anomaly', params: { en: this.text(row, 'en'), ar: this.text(row, 'ar'), hi: this.text(row, 'hi') } }, { code: 'insights_anomaly_why' }],
            risk: 'low',
            recipientId: reader.id,
          });
          first ??= requestId;
        }
        // The first notice, for reference (each reader has their own).
        if (first) await client.query('UPDATE insights.anomalies SET inbox_request_id = $2 WHERE id = $1', [row.id, first]);
        ids.push(row.id);
      }
      return ids;
    });
  }

  /** The scheduler: each company with alerts on, once a day from 06:00 company time. */
  async tick(now = new Date()): Promise<{ checked: string[] }> {
    const companies = await onlyActive(this.database.pool, (await this.database.pool.query<{ tenant_id: string; time_zone: string }>('SELECT * FROM insights.companies_for_anomalies()')).rows);
    const checked: string[] = [];
    for (const company of companies) {
      const local = localParts(now, company.time_zone);
      if (local.hour < CHECK_FROM_HOUR) continue;
      // Claimed before the check: of two processes (or two ticks) only one checks the day.
      const claim = await this.database.inTenant(company.tenant_id, async (client) => {
        const before = (await this.settings(client)).lastCheckedOn;
        const { rowCount } = await client.query(
          `INSERT INTO insights.anomaly_settings (tenant_id, last_checked_on) VALUES (app.current_tenant_id(), $1) ON CONFLICT (tenant_id) DO UPDATE SET last_checked_on = $1
            WHERE insights.anomaly_settings.last_checked_on IS DISTINCT FROM $1::date RETURNING tenant_id`,
          [local.date],
        );
        return { claimed: rowCount === 1, before };
      });
      if (!claim.claimed) continue;
      try {
        await this.detect(company.tenant_id, shiftDate(local.date, -1));
        checked.push(company.tenant_id);
      } catch (error) {
        // Give the day back so a later tick checks again (each alert is recorded once anyway).
        await this.database.inTenant(company.tenant_id, (client) => client.query('UPDATE insights.anomaly_settings SET last_checked_on = $2::date WHERE last_checked_on = $1::date', [local.date, claim.before])).catch(() => undefined);
        this.logger.warn(`Anomaly check of a company failed: ${(error as Error).message.split('\n')[0]}`);
      }
    }
    return { checked };
  }
}
