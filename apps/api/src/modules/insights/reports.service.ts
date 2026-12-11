// M25-05: scheduled AI reports. A report keeps up to 5 questions, each with the plan the Analyst
// read it into when the report was saved, so a run needs no AI: each plan is answered from the
// database with each recipient's own rights (no money without budget:view; Agency only its
// brands) and written by code in the report's language. Channels: the in-app copy (kept for the
// recipient only, with an Inbox notice addressed to that recipient that holds no figures), email (the local test mailbox on
// localhost), Slack and WhatsApp through practice mocks that record the message and send nothing
// (WD-241). Managing needs company:edit; create, change, pause, resume, delete and every run are
// audited.
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { registerLoop } from '../../background/loops.js';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { messageIn } from '../../errors/messages.js';
import { AGENTS } from '../ai/agents.js';
import { localParts } from '../analytics/weekly-report.service.js';
import { AuditService } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { MAILER, type EmailMessage, type Mailer } from '../identity/mailer.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import { InboxService } from '../inbox/inbox.service.js';
import { onlyActive } from '../platform/site-settings.js';
import { type AnswerBody, answerOf } from './answer.js';
import { AskService } from './ask.service.js';
import { InsightsService, mayAsk, mayUseMoney } from './insights.service.js';
import { companyMembers, type Member } from './members.js';
import { type Lang, metricOf, type Plan } from './semantic-layer.js';

const TICK_MS = 5 * 60_000;
export const REPORT_NOTICE_TYPE = 'insights.report';
export const REPORT_CHANNELS = ['in_app', 'email', 'slack', 'whatsapp'] as const;
export type ReportChannel = (typeof REPORT_CHANNELS)[number];
const FREQUENCIES = ['daily', 'weekly', 'monthly'] as const;
const MAX_REPORTS = 30;

type ReportQuestion = { question: string; plan: Plan };
type ReportRow = {
  id: string;
  name: string;
  questions: ReportQuestion[];
  frequency: (typeof FREQUENCIES)[number];
  weekday: number | null;
  month_day: number | null;
  hour: number;
  language: Lang;
  channels: ReportChannel[];
  recipients: string[];
  status: 'active' | 'paused';
  last_run_on: string | null;
  last_run_at: Date | null;
  created_by: string;
  created_by_name: string;
  created_at: Date;
  updated_at: Date;
};
const COLUMNS = `id, name, questions, frequency, weekday, month_day, hour, language, channels, recipients, status, last_run_on::text, last_run_at, created_by, created_by_name, created_at, updated_at`;

export type ReportSection = { question: string; status: 'answered' | 'hidden' | 'failed'; answer: AnswerBody };

/** May set up scheduled reports: Owners and Marketing managers (company:edit). */
export const mayManageReports = (company: CompanyContext) => mayAsk(company) && can(company, 'company:edit');

const WORDS: Record<Lang, { subject: (name: string, date: string) => string; hello: (name: string) => string; open: string; footer: string; notice: (name: string) => string; practice: string }> = {
  en: {
    subject: (name, date) => `${name} — ${date}`,
    hello: (name) => `Hello ${name},`,
    open: 'Open Ask your data',
    footer: 'Answered from your company\'s data with your own rights. The AI only read the questions when the report was set up.',
    notice: (name) => `Scheduled report "${name}" is ready`,
    practice: 'Practice mock: recorded, nothing was sent.',
  },
  ar: {
    subject: (name, date) => `${name} — ${date}`,
    hello: (name) => `مرحبًا ${name}،`,
    open: 'افتح اسأل بياناتك',
    footer: 'أُجيب من بيانات شركتك بصلاحياتك أنت. قرأ الذكاء الاصطناعي الأسئلة فقط عند إعداد التقرير.',
    notice: (name) => `التقرير المجدول "${name}" جاهز`,
    practice: 'محاكاة تدريبية: سُجّلت الرسالة ولم يُرسل شيء.',
  },
  hi: {
    subject: (name, date) => `${name} — ${date}`,
    hello: (name) => `नमस्ते ${name},`,
    open: 'अपने डेटा से पूछें खोलें',
    footer: 'आपकी कंपनी के डेटा से, आपके अपने अधिकारों के साथ जवाब दिया गया। AI ने सवाल सिर्फ़ रिपोर्ट बनाते समय पढ़े।',
    notice: (name) => `तय रिपोर्ट "${name}" तैयार है`,
    practice: 'अभ्यास मॉक: संदेश दर्ज हुआ, कुछ भेजा नहीं गया।',
  },
};

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/** Is the report due at this local moment (company time zone)? */
export function isDue(report: Pick<ReportRow, 'frequency' | 'weekday' | 'month_day' | 'hour' | 'last_run_on' | 'status'>, local: { date: string; weekday: number; hour: number }): boolean {
  if (report.status !== 'active' || local.hour < report.hour || report.last_run_on === local.date) return false;
  if (report.frequency === 'weekly') return local.weekday === report.weekday;
  if (report.frequency === 'monthly') return Number(local.date.slice(8, 10)) === report.month_day;
  return true;
}

@Injectable()
export class ReportsService implements OnModuleInit {
  private readonly logger = new Logger('InsightsReports');

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(InboxService) private readonly inbox: InboxService,
    @Inject(InsightsService) private readonly insights: InsightsService,
    @Inject(AskService) private readonly asks: AskService,
    @Inject(MAILER) private readonly mailer: Mailer,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onModuleInit(): void {
    this.inbox.registerType(REPORT_NOTICE_TYPE, {
      permission: 'analytics:view',
      notice: true,
      describe: {
        name: { en: 'Scheduled AI report', ar: 'تقرير ذكاء اصطناعي مجدول', hi: 'तय AI रिपोर्ट' },
        fields: { name: { en: 'Report', ar: 'التقرير', hi: 'रिपोर्ट' }, recipients: { en: 'Recipients', ar: 'المستلمون', hi: 'पाने वाले' } },
        reasons: {
          insights_report_ready: {
            en: 'Each recipient\'s own copy (with their own rights) is in Ask your data → Reports.',
            ar: 'نسخة كل مستلم (بصلاحياته) في اسأل بياناتك ← التقارير.',
            hi: 'हर पाने वाले की अपनी प्रति (उसके अपने अधिकारों के साथ) अपने डेटा से पूछें → रिपोर्ट में है।',
          },
        },
      },
    });
    // M19-01: a named loop (worker processes only, one at a time under its lease), not a timer.
    registerLoop({ name: 'insights.reports', everyMs: TICK_MS, firstAfterMs: 60_000, run: () => this.tick() });
  }

  private view(row: ReportRow, members: Map<string, string>) {
    return {
      id: row.id,
      name: row.name,
      questions: row.questions.map((item) => ({ question: item.question, metric: item.plan.metric })),
      frequency: row.frequency,
      weekday: row.weekday,
      monthDay: row.month_day,
      hour: row.hour,
      language: row.language,
      channels: row.channels,
      recipients: row.recipients.map((id) => ({ id, name: members.get(id) ?? null })),
      status: row.status,
      lastRunAt: row.last_run_at?.toISOString() ?? null,
      createdBy: row.created_by_name || null,
      updatedAt: row.updated_at.toISOString(),
    };
  }

  /** GET /v1/insights/reports: the company's reports (managers), and my own copies. */
  async list(company: CompanyContext) {
    if (!mayAsk(company)) throw ApiError.forbidden();
    return this.database.inTenant(company.tenantId, async (client) => {
      const manage = mayManageReports(company);
      const members = await companyMembers(client, company.tenantId);
      const names = new Map(members.map((member) => [member.id, member.name]));
      const reports = manage ? (await client.query<ReportRow>(`SELECT ${COLUMNS} FROM insights.reports ORDER BY name, id`)).rows : [];
      const deliveries = manage
        ? (await client.query<{ id: string; report_id: string; recipient_name: string; channel: string; status: string; detail: string | null; created_at: Date }>(
            `SELECT id, report_id, recipient_name, channel, status, detail, created_at FROM (
               SELECT d.*, row_number() OVER (PARTITION BY report_id ORDER BY created_at DESC, id) AS n FROM insights.report_deliveries d) x
              WHERE n <= 20 ORDER BY created_at DESC, id`,
          )).rows
        : [];
      const mine = await client.query<{ id: string; report_id: string; name: string; body: { sections: ReportSection[]; language: Lang }; created_at: Date }>(
        `SELECT d.id, d.report_id, r.name, d.body, d.created_at FROM insights.report_deliveries d JOIN insights.reports r ON r.id = d.report_id
          WHERE d.recipient_id = $1 AND d.channel = 'in_app' AND d.status = 'sent' ORDER BY d.created_at DESC, d.id LIMIT 20`,
        [company.userId],
      );
      return {
        canManage: manage,
        channels: REPORT_CHANNELS,
        members: manage ? members.filter((member) => member.context.permissions.includes('analytics:view')).map((member) => ({ id: member.id, name: member.name, role: member.role })) : [],
        items: reports.map((row) => ({ ...this.view(row, names), deliveries: deliveries.filter((item) => item.report_id === row.id).map((item) => ({ id: item.id, recipient: item.recipient_name, channel: item.channel, status: item.status, detail: item.detail, at: item.created_at.toISOString() })) })),
        mine: mine.rows.map((row) => ({ id: row.id, reportId: row.report_id, name: row.name, language: row.body.language, sections: row.body.sections, at: row.created_at.toISOString() })),
      };
    });
  }

  /** The fields of a report; each new question is read into a plan (the Analyst; the person's AI limit applies). */
  private async readInput(company: CompanyContext, body: unknown, current: ReportRow | null) {
    const input = objectWithOnly(body ?? {}, ['name', 'questions', 'frequency', 'weekday', 'monthDay', 'hour', 'language', 'channels', 'recipients']);
    const problems: FieldProblem[] = [];
    const name = typeof input.name === 'string' ? input.name.trim() : (current?.name ?? '');
    if (!name || name.length > 120) problems.push({ field: 'name', code: name ? 'field_too_long' : 'field_required' });
    const frequency = input.frequency ?? current?.frequency;
    if (!(FREQUENCIES as readonly unknown[]).includes(frequency)) problems.push({ field: 'frequency', code: 'field_invalid' });
    const weekday = frequency === 'weekly' ? (input.weekday ?? current?.weekday ?? 1) : null;
    if (weekday !== null && !(Number.isInteger(weekday) && (weekday as number) >= 1 && (weekday as number) <= 7)) problems.push({ field: 'weekday', code: 'field_invalid' });
    const monthDay = frequency === 'monthly' ? (input.monthDay ?? current?.month_day ?? 1) : null;
    if (monthDay !== null && !(Number.isInteger(monthDay) && (monthDay as number) >= 1 && (monthDay as number) <= 28)) problems.push({ field: 'monthDay', code: 'field_invalid' });
    const hour = input.hour ?? current?.hour ?? 8;
    if (!(Number.isInteger(hour) && (hour as number) >= 0 && (hour as number) <= 23)) problems.push({ field: 'hour', code: 'field_invalid' });
    const language = input.language ?? current?.language ?? 'en';
    if (!['en', 'ar', 'hi'].includes(language as string)) problems.push({ field: 'language', code: 'field_invalid' });
    const channels = input.channels ?? current?.channels;
    if (!Array.isArray(channels) || !channels.length || new Set(channels).size !== channels.length || !channels.every((channel) => (REPORT_CHANNELS as readonly unknown[]).includes(channel))) problems.push({ field: 'channels', code: 'field_invalid' });
    const recipients = input.recipients ?? current?.recipients;
    if (!Array.isArray(recipients) || !recipients.length || recipients.length > 50 || !recipients.every(isUuid) || new Set(recipients).size !== recipients.length) problems.push({ field: 'recipients', code: 'field_invalid' });
    const texts = input.questions ?? current?.questions.map((item) => item.question);
    if (!Array.isArray(texts) || !texts.length || texts.length > 5 || !texts.every((text) => typeof text === 'string' && text.trim().length > 0 && text.trim().length <= 500)) problems.push({ field: 'questions', code: 'field_invalid' });
    if (problems.length) throw ApiError.invalidFields(problems);
    const members = await this.database.inTenant(company.tenantId, (client) => companyMembers(client, company.tenantId, recipients as string[]));
    if (members.length !== (recipients as string[]).length) throw ApiError.invalidFields([{ field: 'recipients', code: 'field_invalid' }]);
    // Unchanged questions keep their plan; new ones are read by the Analyst.
    const questions: ReportQuestion[] = [];
    for (const [index, raw] of (texts as string[]).entries()) {
      const text = raw.trim().replace(/\s+/g, ' ');
      const kept = current?.questions.find((item) => item.question === text);
      if (kept) {
        questions.push(kept);
        continue;
      }
      const plan = await this.asks.readPlan(company, text);
      if (!plan) problems.push({ field: `questions.${index}`, code: 'insights_report_question' });
      else questions.push({ question: text, plan });
    }
    if (problems.length) throw ApiError.invalidFields(problems);
    return { name, questions, frequency: frequency as ReportRow['frequency'], weekday: weekday as number | null, monthDay: monthDay as number | null, hour: hour as number, language: language as Lang, channels: channels as ReportChannel[], recipients: recipients as string[] };
  }

  private summary(row: { name: string; questions: ReportQuestion[]; frequency: string; hour: number; language: string; channels: string[]; recipients: string[] }) {
    return { name: row.name, questions: row.questions.map((item) => item.question).join(' | '), schedule: `${row.frequency} ${row.hour}:00`, language: row.language, channels: row.channels.join(', '), recipients: row.recipients.length };
  }

  private async names(client: pg.PoolClient, tenantId: string) {
    return new Map((await companyMembers(client, tenantId)).map((member) => [member.id, member.name]));
  }

  private async own(client: pg.PoolClient, id: string): Promise<ReportRow> {
    if (!isUuid(id)) throw ApiError.notFound();
    const row = (await client.query<ReportRow>(`SELECT ${COLUMNS} FROM insights.reports WHERE id = $1 FOR UPDATE`, [id])).rows[0];
    if (!row) throw ApiError.notFound();
    return row;
  }

  /** POST /v1/insights/reports */
  async create(company: CompanyContext, body: unknown) {
    if (!mayManageReports(company)) throw ApiError.forbidden();
    const count = await this.database.inTenant(company.tenantId, async (client) => (await client.query<{ n: number }>('SELECT count(*)::int AS n FROM insights.reports')).rows[0]!.n);
    if (count >= MAX_REPORTS) throw new ApiError(409, 'insights_reports_full');
    const input = await this.readInput(company, body, null);
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<ReportRow>(
        `INSERT INTO insights.reports (name, questions, frequency, weekday, month_day, hour, language, channels, recipients, created_by, created_by_name)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING ${COLUMNS}`,
        [input.name, JSON.stringify(input.questions), input.frequency, input.weekday, input.monthDay, input.hour, input.language, input.channels, input.recipients, company.userId, company.userName],
      );
      const row = rows[0]!;
      await this.audit.record(client, { action: 'create', record: { type: 'insights_report', id: row.id, label: row.name }, after: this.summary(row) });
      return this.view(row, await this.names(client, company.tenantId));
    });
  }

  /** PUT /v1/insights/reports/:id */
  async update(company: CompanyContext, id: string, body: unknown) {
    if (!mayManageReports(company)) throw ApiError.forbidden();
    const current = await this.database.inTenant(company.tenantId, (client) => this.own(client, id));
    const input = await this.readInput(company, body, current);
    return this.database.inTenant(company.tenantId, async (client) => {
      const before = await this.own(client, id);
      const { rows } = await client.query<ReportRow>(
        `UPDATE insights.reports SET name = $2, questions = $3, frequency = $4, weekday = $5, month_day = $6, hour = $7, language = $8, channels = $9, recipients = $10, updated_at = now()
          WHERE id = $1 RETURNING ${COLUMNS}`,
        [id, input.name, JSON.stringify(input.questions), input.frequency, input.weekday, input.monthDay, input.hour, input.language, input.channels, input.recipients],
      );
      const row = rows[0]!;
      await this.audit.record(client, { action: 'update', record: { type: 'insights_report', id, label: row.name }, before: this.summary(before), after: this.summary(row) });
      return this.view(row, await this.names(client, company.tenantId));
    });
  }

  /** PUT /v1/insights/reports/:id/status { status: active | paused } */
  async setStatus(company: CompanyContext, id: string, body: unknown) {
    if (!mayManageReports(company)) throw ApiError.forbidden();
    const input = objectWithOnly(body ?? {}, ['status']);
    if (input.status !== 'active' && input.status !== 'paused') throw ApiError.invalidFields([{ field: 'status', code: 'field_invalid' }]);
    return this.database.inTenant(company.tenantId, async (client) => {
      const before = await this.own(client, id);
      const { rows } = await client.query<ReportRow>(`UPDATE insights.reports SET status = $2, updated_at = now() WHERE id = $1 RETURNING ${COLUMNS}`, [id, input.status]);
      if (before.status !== input.status) await this.audit.record(client, { action: input.status === 'paused' ? 'pause' : 'resume', record: { type: 'insights_report', id, label: before.name }, before: { status: before.status }, after: { status: input.status } });
      return this.view(rows[0]!, await this.names(client, company.tenantId));
    });
  }

  /** DELETE /v1/insights/reports/:id */
  async remove(company: CompanyContext, id: string): Promise<void> {
    if (!mayManageReports(company)) throw ApiError.forbidden();
    await this.database.inTenant(company.tenantId, async (client) => {
      const before = await this.own(client, id);
      await client.query('DELETE FROM insights.reports WHERE id = $1', [id]);
      await this.audit.record(client, { action: 'delete', record: { type: 'insights_report', id, label: before.name }, before: this.summary(before) });
    });
  }

  /** POST /v1/insights/reports/:id/run: Run now. */
  async runNow(company: CompanyContext, id: string) {
    if (!mayManageReports(company)) throw ApiError.forbidden();
    const report = await this.database.inTenant(company.tenantId, (client) => this.own(client, id));
    return this.deliver(company.tenantId, report, { id: company.userId, name: company.userName }, 'manual', new Date());
  }

  /** Answers the report's questions for one reader, with the reader's rights, in the report's language. */
  async sectionsFor(reader: CompanyContext, report: Pick<ReportRow, 'questions' | 'language'>): Promise<ReportSection[]> {
    const sections: ReportSection[] = [];
    for (const item of report.questions) {
      const metric = metricOf(item.plan.metric);
      const empty = (text: string): AnswerBody => ({ text, figures: [], chart: null, table: null, truncated: false });
      if (!mayAsk(reader)) {
        sections.push({ question: item.question, status: 'hidden', answer: empty(messageIn('forbidden', report.language)) });
        continue;
      }
      if (metric?.money && !mayUseMoney(reader)) {
        sections.push({ question: item.question, status: 'hidden', answer: empty(messageIn('insights_money_hidden', report.language)) });
        continue;
      }
      try {
        const result = await this.insights.runPlan(reader, item.plan);
        sections.push({ question: item.question, status: 'answered', answer: answerOf(result, report.language) });
      } catch (error) {
        if (!(error instanceof ApiError)) throw error;
        sections.push({ question: item.question, status: 'failed', answer: empty(messageIn(error.code as Parameters<typeof messageIn>[0], report.language)) });
      }
    }
    return sections;
  }

  /** One run: every recipient, every channel, each delivery recorded; one Inbox notice and one audit entry. */
  async deliver(tenantId: string, report: ReportRow, by: { id: string; name: string }, trigger: 'manual' | 'schedule', now: Date) {
    const runId = crypto.randomUUID();
    const { members, company } = await this.database.inTenant(tenantId, async (client) => ({
      members: await companyMembers(client, tenantId, report.recipients),
      company: (await client.query<{ display_name: string; time_zone: string }>('SELECT display_name, time_zone FROM tenant.companies')).rows[0]!,
    }));
    const date = localParts(now, company.time_zone).date;
    const words = WORDS[report.language];
    const deliveries: { recipient: Member | { id: string; name: string }; channel: ReportChannel; status: 'sent' | 'practice' | 'skipped' | 'failed'; detail: string | null; body: Record<string, unknown> }[] = [];
    for (const id of report.recipients) {
      const member = members.find((each) => each.id === id);
      if (!member || !mayAsk(member.context)) {
        for (const channel of report.channels) deliveries.push({ recipient: member ?? { id, name: '' }, channel, status: 'skipped', detail: member ? 'no_access' : 'not_a_member', body: {} });
        continue;
      }
      const sections = await this.sectionsFor(member.context, report);
      const body = { language: report.language, sections };
      const text = [words.hello(member.name), '', ...sections.flatMap((section) => [section.question, section.answer.text, ''])].join('\n');
      for (const channel of report.channels) {
        if (channel === 'in_app') deliveries.push({ recipient: member, channel, status: 'sent', detail: null, body });
        else if (channel === 'email') {
          try {
            await this.mailer.send(this.email(member, report, sections, date, company.display_name));
            deliveries.push({ recipient: member, channel, status: 'sent', detail: member.email, body: {} });
          } catch (error) {
            deliveries.push({ recipient: member, channel, status: 'failed', detail: (error as Error).message.split('\n')[0]!.slice(0, 200), body: {} });
          }
        } else deliveries.push({ recipient: member, channel, status: 'practice', detail: words.practice, body: { text } });
      }
    }
    await this.database.inTenant(tenantId, async (client) => {
      for (const item of deliveries) {
        await client.query(
          `INSERT INTO insights.report_deliveries (report_id, run_id, recipient_id, recipient_name, channel, status, detail, body) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [report.id, runId, item.recipient.id, item.recipient.name, item.channel, item.status, item.detail, JSON.stringify(item.body)],
        );
      }
      await client.query(`UPDATE insights.reports SET last_run_at = $2, last_run_on = CASE WHEN $3 THEN $4::date ELSE last_run_on END WHERE id = $1`, [report.id, now, trigger === 'schedule', date]);
      // One notice for each recipient whose copy is in the app, addressed to them alone (fix round 1).
      for (const item of deliveries) {
        if (item.channel !== 'in_app' || item.status !== 'sent') continue;
        await this.inbox.raise(client, {
          type: REPORT_NOTICE_TYPE,
          title: words.notice(report.name).slice(0, 200),
          record: { type: 'insights_report', id: report.id, label: report.name },
          requestedBy: { type: 'agent', agentName: AGENTS.analyst.name, onBehalfOf: { id: by.id, name: by.name } },
          after: { name: report.name, recipients: report.recipients.length },
          reasons: [{ code: 'insights_report_ready' }],
          risk: 'low',
          recipientId: item.recipient.id,
        });
      }
      await this.audit.record(client, {
        action: 'send',
        record: { type: 'insights_report', id: report.id, label: report.name },
        after: { trigger, channels: report.channels.join(', '), recipients: report.recipients.length, sent: deliveries.filter((item) => item.status === 'sent').length, practice: deliveries.filter((item) => item.status === 'practice').length, skipped: deliveries.filter((item) => item.status === 'skipped').length },
      });
    });
    return { runId, deliveries: deliveries.map((item) => ({ recipient: item.recipient.name, channel: item.channel, status: item.status })) };
  }

  private email(member: Member, report: Pick<ReportRow, 'name' | 'language'>, sections: ReportSection[], date: string, companyName: string): EmailMessage {
    const words = WORDS[report.language];
    const url = `${this.config.webOrigin}/insights/reports`;
    const text = [words.hello(member.name), '', ...sections.flatMap((section) => [section.question, section.answer.text, ...(section.answer.table ? section.answer.table.rows.map((row) => `- ${Object.values(row).join(' · ')}`) : []), '']), url, '', words.footer].join('\n');
    const dir = report.language === 'ar' ? 'rtl' : 'ltr';
    const html = `<div dir="${dir}" lang="${report.language}" style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#1f2a37;max-width:560px"><p>${escapeHtml(words.hello(member.name))}</p>${sections
      .map((section) => `<h3 style="font-size:15px;margin:16px 0 4px">${escapeHtml(section.question)}</h3><p>${escapeHtml(section.answer.text)}</p>${section.answer.table ? `<ul>${section.answer.table.rows.map((row) => `<li>${escapeHtml(Object.values(row).join(' · '))}</li>`).join('')}</ul>` : ''}`)
      .join('')}<p style="margin:24px 0"><a href="${escapeHtml(url)}" style="display:inline-block;background:#0b2545;color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:999px;font-weight:bold">${escapeHtml(words.open)}</a></p><p style="color:#5b6472;font-size:13px">${escapeHtml(words.footer)}</p></div>`;
    return { to: member.email, subject: words.subject(`${report.name} · ${companyName}`, date), text, html };
  }

  /** The scheduler: every company with an active report; each report due now (company time) runs once that day. */
  async tick(now = new Date()): Promise<{ ran: string[] }> {
    const companies = await onlyActive(this.database.pool, (await this.database.pool.query<{ tenant_id: string; time_zone: string }>('SELECT * FROM insights.companies_with_reports()')).rows);
    const ran: string[] = [];
    for (const company of companies) {
      const local = localParts(now, company.time_zone);
      const due = await this.database.inTenant(company.tenant_id, async (client) => (await client.query<ReportRow>(`SELECT ${COLUMNS} FROM insights.reports WHERE status = 'active' ORDER BY id`)).rows.filter((row) => isDue(row, local)));
      for (const report of due) {
        // Claimed before anything is sent: of two processes (or two ticks) only one gets the day.
        const claimed = await this.database.inTenant(company.tenant_id, async (client) =>
          (await client.query(`UPDATE insights.reports SET last_run_on = $2::date WHERE id = $1 AND status = 'active' AND last_run_on IS DISTINCT FROM $2::date RETURNING id`, [report.id, local.date])).rowCount === 1,
        );
        if (!claimed) continue;
        try {
          await this.deliver(company.tenant_id, report, { id: report.created_by, name: report.created_by_name }, 'schedule', now);
          ran.push(report.id);
        } catch (error) {
          // Nothing was recorded: give the day back so a later tick tries again.
          await this.database.inTenant(company.tenant_id, (client) => client.query(`UPDATE insights.reports SET last_run_on = $3::date WHERE id = $1 AND last_run_on = $2::date`, [report.id, local.date, report.last_run_on])).catch(() => undefined);
          this.logger.warn(`A scheduled report failed: ${(error as Error).message.split('\n')[0]}`);
        }
      }
    }
    return { ran };
  }
}
