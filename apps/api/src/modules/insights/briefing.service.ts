// M25-06: the daily AI briefing. Each person may switch it on at an hour of their choice and pick
// channels. A briefing holds yesterday against the day before for the key figures (answered with
// the person's own rights), their open anomaly alerts, and the Inbox items waiting for their
// decision (Approve goes through the Inbox's own rules). The Analyst writes a short summary from
// those figures only (fake provider: deterministic); a summary that states a number the figures
// do not hold is replaced by one written by code (WD-243). Listening uses the device's own
// text-to-speech in the browser (free, nothing leaves the device).
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { registerLoop } from '../../background/loops.js';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { AgentsService } from '../ai/agents.service.js';
import { AiGateway } from '../ai/ai-gateway.js';
import { localParts } from '../analytics/weekly-report.service.js';
import { AuditService } from '../audit/audit.service.js';
import { objectWithOnly } from '../contacts/contact-input.js';
import { MAILER, type Mailer } from '../identity/mailer.js';
import type { CompanyContext } from '../identity/session-context.js';
import { InboxService } from '../inbox/inbox.service.js';
import { onlyActive } from '../platform/site-settings.js';
import { AnomaliesService } from './anomalies.service.js';
import { answerOf } from './answer.js';
import { InsightsService, mayAsk, mayUseMoney } from './insights.service.js';
import { companyMembers } from './members.js';
import { REPORT_CHANNELS, type ReportChannel } from './reports.service.js';
import { type BriefingBody, type BriefingFigure, codeSummary, numbersAreKnown, BRIEFING_WORDS as WORDS } from './briefing-text.js';
import { type Lang, metricOf, type MetricKey } from './semantic-layer.js';

const TICK_MS = 5 * 60_000;
/** Yesterday against the day before; money ones only with budget:view. */
export { codeSummary, numbersAreKnown };
export const BRIEFING_METRICS: MetricKey[] = ['leads', 'mqls', 'won', 'spend', 'cost_per_lead', 'email_sent', 'email_open_rate', 'whatsapp_sent'];

type Settings = { enabled: boolean; hour: number; channels: ReportChannel[] };

@Injectable()
export class BriefingService implements OnModuleInit {
  private readonly logger = new Logger('InsightsBriefing');

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(InboxService) private readonly inbox: InboxService,
    @Inject(InsightsService) private readonly insights: InsightsService,
    @Inject(AnomaliesService) private readonly anomalies: AnomaliesService,
    @Inject(AiGateway) private readonly gateway: AiGateway,
    @Inject(AgentsService) private readonly agents: AgentsService,
    @Inject(MAILER) private readonly mailer: Mailer,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onModuleInit(): void {
    // M19-01: a named loop (worker processes only, one at a time under its lease), not a timer.
    registerLoop({ name: 'insights.briefings', everyMs: TICK_MS, firstAfterMs: 60_000, run: () => this.tick() });
  }

  private async settings(client: pg.PoolClient, userId: string): Promise<Settings & { lastSentOn: string | null }> {
    const row = (await client.query<{ enabled: boolean; hour: number; channels: ReportChannel[]; last_sent_on: string | null }>('SELECT enabled, hour, channels, last_sent_on::text FROM insights.briefing_settings WHERE user_id = $1', [userId])).rows[0];
    return { enabled: row?.enabled ?? false, hour: row?.hour ?? 8, channels: row?.channels ?? ['in_app'], lastSentOn: row?.last_sent_on ?? null };
  }

  /** GET /v1/insights/briefing: my settings and my latest briefing. */
  async mine(company: CompanyContext) {
    if (!mayAsk(company)) throw ApiError.forbidden();
    return this.database.inTenant(company.tenantId, async (client) => {
      const settings = await this.settings(client, company.userId);
      const latest = (await client.query<{ id: string; body: BriefingBody; created_at: Date }>('SELECT id, body, created_at FROM insights.briefings WHERE user_id = $1 ORDER BY day DESC, created_at DESC LIMIT 1', [company.userId])).rows[0];
      return { settings: { enabled: settings.enabled, hour: settings.hour, channels: settings.channels }, channels: REPORT_CHANNELS, briefing: latest ? { id: latest.id, ...latest.body, at: latest.created_at.toISOString() } : null };
    });
  }

  /** PUT /v1/insights/briefing/settings { enabled?, hour?, channels? } (audited). */
  async updateSettings(company: CompanyContext, body: unknown) {
    if (!mayAsk(company)) throw ApiError.forbidden();
    const input = objectWithOnly(body ?? {}, ['enabled', 'hour', 'channels']);
    const problems = [];
    if (input.enabled !== undefined && typeof input.enabled !== 'boolean') problems.push({ field: 'enabled', code: 'field_invalid' as const });
    if (input.hour !== undefined && !(Number.isInteger(input.hour) && (input.hour as number) >= 0 && (input.hour as number) <= 23)) problems.push({ field: 'hour', code: 'field_invalid' as const });
    if (input.channels !== undefined && (!Array.isArray(input.channels) || !input.channels.length || new Set(input.channels).size !== input.channels.length || !input.channels.every((channel) => (REPORT_CHANNELS as readonly unknown[]).includes(channel)))) problems.push({ field: 'channels', code: 'field_invalid' as const });
    if (problems.length) throw ApiError.invalidFields(problems);
    return this.database.inTenant(company.tenantId, async (client) => {
      const before = await this.settings(client, company.userId);
      const after: Settings = { enabled: (input.enabled as boolean | undefined) ?? before.enabled, hour: (input.hour as number | undefined) ?? before.hour, channels: (input.channels as ReportChannel[] | undefined) ?? before.channels };
      await client.query(
        `INSERT INTO insights.briefing_settings (user_id, enabled, hour, channels) VALUES ($1, $2, $3, $4)
         ON CONFLICT (tenant_id, user_id) DO UPDATE SET enabled = $2, hour = $3, channels = $4, updated_at = now()`,
        [company.userId, after.enabled, after.hour, after.channels],
      );
      await this.audit.record(client, { action: 'update', record: { type: 'briefing_settings', id: company.userId, label: company.userName }, before: { enabled: before.enabled, hour: before.hour, channels: before.channels.join(', ') }, after: { enabled: after.enabled, hour: after.hour, channels: after.channels.join(', ') } });
      return after;
    });
  }

  /** POST /v1/insights/briefing/now: my briefing for today, made now (in the app only). */
  async now(company: CompanyContext, language: Lang) {
    if (!mayAsk(company)) throw ApiError.forbidden();
    const today = await this.database.inTenant(company.tenantId, async (client) => (await client.query<{ today: string }>(`SELECT (now() AT TIME ZONE time_zone)::date::text AS today FROM tenant.companies`)).rows[0]!.today);
    const body = await this.build(company, language, today);
    const id = await this.save(company, body, today);
    return { id, ...body, at: new Date().toISOString() };
  }

  /** The briefing's facts for one person, with their own rights, and the Analyst's summary. */
  async build(person: CompanyContext, language: Lang, today: string): Promise<BriefingBody> {
    const figures: BriefingFigure[] = [];
    for (const key of BRIEFING_METRICS) {
      const metric = metricOf(key)!;
      if (metric.money && !mayUseMoney(person)) continue;
      const result = await this.insights.runPlan(person, { metric: key, period: { code: 'yesterday' }, groupBy: null, compare: true, filters: {}, top: null });
      const answer = answerOf(result, language);
      for (const figure of answer.figures) figures.push({ metric: key, ...figure });
    }
    const alerts = (await this.anomalies.list(person, language)).items.filter((item) => item.status === 'open').slice(0, 5);
    const waiting = person.permissions.includes('approvals:decide') ? (await this.inbox.list(person, language, { view: 'waiting', limit: 5 })).items : [];
    const facts = {
      day: today,
      language,
      figures,
      anomalies: alerts.map((alert) => ({ id: alert.id, text: alert.text })),
      approvals: waiting.map((item) => ({ id: item.id, title: item.title, typeName: item.typeName, notice: item.notice, requestedBy: item.requestedBy.agentName ?? item.requestedBy.name })),
    };
    const fallback = codeSummary(facts);
    let summary = fallback;
    let ai = false;
    let confidence: string | null = null;
    let reasons: string[] = [];
    try {
      await this.agents.ensureFeature(person, 'analyst', 'insights.briefing');
      const reply = await this.gateway.complete({
        tenantId: person.tenantId,
        agent: 'analyst',
        purpose: 'insights.briefing',
        system: `You write a person's daily marketing briefing in ${language === 'ar' ? 'Arabic' : language === 'hi' ? 'Hindi' : 'English'}: two or three short sentences from the figures given, the most important first. Use only numbers that appear in the figures. Answer with JSON {"summary": "...", "confidence": 0-1, "reasons": ["..."]}.`,
        messages: [{ role: 'user', content: 'Write my briefing.' }],
        data: [{ label: 'briefing_facts', text: JSON.stringify({ figures: facts.figures.map((figure) => ({ label: figure.label, value: figure.valueText, before: figure.previousText, change: figure.change })), unusual: facts.anomalies.map((alert) => alert.text), waitingForApproval: facts.approvals.length }) }],
        json: true,
        validate: (value: unknown) => typeof (value as { summary?: unknown } | null)?.summary === 'string' && ((value as { summary: string }).summary.trim().length > 0),
        maxTokens: 400,
        meta: { facts },
      });
      const answer = reply.json as { summary: string; confidence?: number; reasons?: unknown };
      const text = answer.summary.trim().slice(0, 1200);
      if (numbersAreKnown(text, facts)) {
        summary = text;
        ai = true;
        confidence = typeof answer.confidence === 'number' && answer.confidence >= 0 && answer.confidence <= 1 ? answer.confidence.toFixed(2) : null;
        reasons = Array.isArray(answer.reasons) ? answer.reasons.filter((reason): reason is string => typeof reason === 'string').map((reason) => reason.slice(0, 200)).slice(0, 5) : [];
      }
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      // The agent is off, over a limit or the budget: the briefing goes out with the code's summary.
    }
    return { ...facts, summary, ai, confidence, reasons };
  }

  private async save(person: CompanyContext, body: BriefingBody, day: string, deliveries: { channel: ReportChannel; status: string }[] = [{ channel: 'in_app', status: 'sent' }]): Promise<string> {
    return this.database.inTenant(person.tenantId, async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO insights.briefings (user_id, day, language, body, deliveries) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (tenant_id, user_id, day) DO UPDATE SET language = $3, body = $4, deliveries = $5, created_at = now() RETURNING id`,
        [person.userId, day, body.language, JSON.stringify(body), JSON.stringify(deliveries)],
      );
      return rows[0]!.id;
    });
  }

  /** One person's scheduled briefing: built, kept, sent on their channels, audited. */
  async deliver(tenantId: string, userId: string, today: string): Promise<{ channel: ReportChannel; status: string }[]> {
    const member = (await this.database.inTenant(tenantId, (client) => companyMembers(client, tenantId, [userId])))[0];
    if (!member || !mayAsk(member.context)) return [];
    const settings = await this.database.inTenant(tenantId, (client) => this.settings(client, userId));
    const body = await this.build(member.context, member.language, today);
    const words = WORDS[member.language];
    const deliveries: { channel: ReportChannel; status: string }[] = [];
    for (const channel of settings.channels) {
      if (channel === 'in_app') deliveries.push({ channel, status: 'sent' });
      else if (channel === 'email') {
        const lines = [words.hello(member.name), '', body.summary, '', ...body.figures.map((figure) => `- ${figure.label}: ${figure.valueText}${figure.change ? ` (${figure.change})` : ''}`), ...body.anomalies.map((alert) => `- ${alert.text}`), '', `${this.config.webOrigin}/insights/briefing`];
        try {
          await this.mailer.send({ to: member.email, subject: words.subject(today), text: lines.join('\n'), html: `<div dir="${member.language === 'ar' ? 'rtl' : 'ltr'}" lang="${member.language}">${lines.map((line) => `<p>${line.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)}</p>`).join('')}</div>` });
          deliveries.push({ channel, status: 'sent' });
        } catch {
          deliveries.push({ channel, status: 'failed' });
        }
      } else deliveries.push({ channel, status: 'practice' });
    }
    const id = await this.save(member.context, body, today, deliveries);
    await this.database.inTenant(tenantId, async (client) => {
      await client.query('UPDATE insights.briefing_settings SET last_sent_on = $2 WHERE user_id = $1', [userId, today]);
      await this.audit.record(client, { action: 'send', record: { type: 'briefing', id, label: `${member.name} ${today}` }, after: { channels: deliveries.map((item) => `${item.channel}:${item.status}`).join(', '), ai: body.ai } });
    });
    return deliveries;
  }

  /** The scheduler: each person with the briefing on, once a day at or after their hour (company time). */
  async tick(now = new Date()): Promise<{ sent: string[] }> {
    const people = await onlyActive(this.database.pool, (await this.database.pool.query<{ tenant_id: string; user_id: string; time_zone: string; hour: number; last_sent_on: string | null }>('SELECT tenant_id, user_id, time_zone, hour, last_sent_on::text AS last_sent_on FROM insights.briefing_people()')).rows);
    const sent: string[] = [];
    for (const person of people) {
      const local = localParts(now, person.time_zone);
      if (local.hour < person.hour || person.last_sent_on === local.date) continue;
      // Claimed before anything is sent: of two processes (or two ticks) only one gets the day.
      const claimed = await this.database.inTenant(person.tenant_id, async (client) =>
        (await client.query('UPDATE insights.briefing_settings SET last_sent_on = $2::date WHERE user_id = $1 AND enabled AND last_sent_on IS DISTINCT FROM $2::date RETURNING user_id', [person.user_id, local.date])).rowCount === 1,
      );
      if (!claimed) continue;
      try {
        await this.deliver(person.tenant_id, person.user_id, local.date);
        sent.push(person.user_id);
      } catch (error) {
        // Nothing was kept: give the day back so a later tick tries again.
        await this.database.inTenant(person.tenant_id, (client) => client.query('UPDATE insights.briefing_settings SET last_sent_on = $3::date WHERE user_id = $1 AND last_sent_on = $2::date', [person.user_id, local.date, person.last_sent_on])).catch(() => undefined);
        this.logger.warn(`A briefing failed: ${(error as Error).message.split('\n')[0]}`);
      }
    }
    return { sent };
  }
}
