// M25-01: Ask your data. The model (the Analyst agent, through the AI gateway) only reads the
// question into a plan over the semantic layer: metric, period, grouping, filters, comparison.
// The numbers come from the database through the safe runner, and the words of the answer are
// written by code from those numbers (WD-240). For a list question the model may write one
// SELECT over the insights views; that runs only for people who see every brand and money, and
// only after the checker and the read-only role (M25-03). Each question is kept in the person's
// own history.
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { type ErrorCode, LANGUAGES, messageIn } from '../../errors/messages.js';
import { AgentsService } from '../ai/agents.service.js';
import { AiGateway } from '../ai/ai-gateway.js';
import { ToolRegistry } from '../ai/tool-registry.js';
import { INSIGHT_WIDGET, MAX_WIDGETS, mayEditDashboards } from '../analytics/dashboards.service.js';
import { AuditService } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { type AnswerBody, answerOf, freeTable, freeText, planReading, unknownText } from './answer.js';
import type { InsightsAnswer } from './fake-insights.js';
import { languageOfQuestion } from './fake-insights.js';
import { InsightsQueryRunner, INSIGHTS_ROLE, SHOWN_LIMITS } from './insights-query.js';
import { checkedPlan, InsightsService, mayAsk, mayUseMoney } from './insights.service.js';
import { DIMENSIONS, FILTER_KEYS, type Lang, METRICS, type MetricDef, metricOf, PERIOD_CODES, type Plan } from './semantic-layer.js';

export type QuestionStatus = 'answered' | 'unknown' | 'refused';

export type QuestionView = {
  id: string;
  conversationId: string;
  question: string;
  language: Lang;
  status: QuestionStatus;
  kind: 'plan' | 'sql' | null;
  plan: Plan | null;
  answer: AnswerBody;
  working: Record<string, unknown> | null;
  errorCode: string | null;
  createdAt: string;
};

type QuestionRow = {
  id: string;
  conversation_id: string;
  question: string;
  language: Lang;
  status: QuestionStatus;
  kind: 'plan' | 'sql' | null;
  plan: Plan | null;
  answer: AnswerBody;
  working: Record<string, unknown> | null;
  error_code: string | null;
  created_at: Date;
};

const QUESTION_COLUMNS = 'id, conversation_id, question, language, status, kind, plan, answer, working, error_code, created_at';
const MAX_QUESTION = 500;
const MAX_CONVERSATIONS = 50;

const view = (row: QuestionRow): QuestionView => ({
  id: row.id,
  conversationId: row.conversation_id,
  question: row.question,
  language: row.language,
  status: row.status,
  kind: row.kind,
  plan: row.plan,
  answer: row.answer,
  working: row.working,
  errorCode: row.error_code,
  createdAt: row.created_at.toISOString(),
});

/** The instructions for a real model: the catalogue it may plan over, and the one JSON answer. */
function systemPrompt(today: string): string {
  const metrics = (METRICS as readonly MetricDef[]).map((metric) => `- ${metric.key}: ${metric.meaning.en} Words: ${[...metric.words.en, ...metric.words.hi, ...metric.words.ar].join(', ')}`).join('\n');
  return [
    'You turn a marketer\'s question about their own marketing figures into a query plan. You never write numbers yourself.',
    `Today is ${today}. Questions may be in English, Hindi (Devanagari or Hinglish) or Arabic.`,
    'Metrics:',
    metrics,
    `Periods: ${PERIOD_CODES.join(', ')} (last_n_days needs "days"; range needs "from" and "to" as YYYY-MM-DD).`,
    `Grouping (groupBy): ${DIMENSIONS.join(', ')} or null. Filters: ${FILTER_KEYS.join(', ')} (names as written). top: 1-50 or null. compare: true to compare with the period before.`,
    'Answer with one JSON object:',
    '{"kind":"plan","language":"en|hi|ar","confidence":0-1,"plan":{"metric":"...","period":{"code":"..."},"groupBy":null,"compare":false,"filters":{},"top":null}}',
    'Only when no metric fits and the question asks for a list of campaigns or brands: {"kind":"sql","language":"..","confidence":0-1,"explanation":"..","sql":"SELECT ... FROM insights.campaigns ..."} (one read-only SELECT over insights.leads, insights.spend, insights.email_messages, insights.whatsapp_messages, insights.campaigns, insights.brands).',
    'When the question is not about these figures: {"kind":"unknown","language":"..","confidence":0-1}.',
    'If a previous plan is given, a short follow-up ("and last month?", "by campaign") changes only what it names.',
  ].join('\n');
}

const validAnswer = (value: unknown): boolean => {
  if (!value || typeof value !== 'object') return false;
  const answer = value as { kind?: unknown; plan?: unknown; sql?: unknown };
  if (answer.kind === 'plan') return Boolean(answer.plan) && typeof answer.plan === 'object';
  if (answer.kind === 'sql') return typeof answer.sql === 'string' && answer.sql.length > 0 && answer.sql.length <= 4000;
  return answer.kind === 'unknown';
};

@Injectable()
export class AskService implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(AiGateway) private readonly gateway: AiGateway,
    @Inject(AgentsService) private readonly agents: AgentsService,
    @Inject(ToolRegistry) private readonly registry: ToolRegistry,
    @Inject(InsightsService) private readonly insights: InsightsService,
    @Inject(InsightsQueryRunner) private readonly runner: InsightsQueryRunner,
  ) {}

  onModuleInit(): void {
    // The copilot and the Analyst may read a metric through the semantic layer, with the asker's rights.
    this.registry.register<{ plan: unknown }>({
      name: 'insights.figures',
      description: 'One marketing metric from the semantic layer (metric, period, groupBy, filters, compare, top), answered from the database with the asker\'s own rights. Counts and amounts only: no person.',
      agentScope: ['analyst', 'copilot', 'assistant'],
      permission: 'analytics:view',
      kind: 'read',
      inputSchema: { type: 'object', properties: { plan: { type: 'object' } }, required: ['plan'], additionalProperties: false },
      handler: async (context, input) => {
        const result = await this.insights.runPlan(context.company, checkedPlan(input.plan));
        const body = answerOf(result, context.language);
        return { text: body.text, figures: body.figures, table: body.table, range: result.range };
      },
    });
  }

  /** POST /v1/insights/ask { question, conversationId? } */
  async ask(company: CompanyContext, body: unknown): Promise<QuestionView> {
    if (!mayAsk(company)) throw ApiError.forbidden();
    const input = objectWithOnly(body ?? {}, ['question', 'conversationId']);
    const question = typeof input.question === 'string' ? input.question.trim().replace(/\s+/g, ' ') : '';
    if (!question || question.length > MAX_QUESTION) throw ApiError.invalidFields([{ field: 'question', code: question ? 'field_too_long' : 'field_required' }]);
    const conversationId = input.conversationId ?? null;
    if (conversationId !== null && !isUuid(conversationId)) throw ApiError.notFound();

    const previous = conversationId
      ? await this.database.inTenant(company.tenantId, async (client) => {
          await this.ownConversation(client, company, conversationId as string);
          const last = await client.query<{ plan: Plan }>(`SELECT plan FROM insights.questions WHERE conversation_id = $1 AND status = 'answered' AND plan IS NOT NULL ORDER BY created_at DESC LIMIT 1`, [conversationId]);
          return last.rows[0]?.plan ?? null;
        })
      : null;
    const { answer, language } = await this.read(company, question, previous);
    const outcome = await this.answer(company, answer, language);

    return this.database.inTenant(company.tenantId, async (client) => {
      let id = conversationId as string | null;
      if (id) {
        await this.ownConversation(client, company, id);
        await client.query('UPDATE insights.conversations SET updated_at = now() WHERE id = $1', [id]);
      } else {
        id = (await client.query<{ id: string }>('INSERT INTO insights.conversations (user_id, title) VALUES ($1, $2) RETURNING id', [company.userId, question.slice(0, 200)])).rows[0]!.id;
      }
      const { rows } = await client.query<QuestionRow>(
        `INSERT INTO insights.questions (conversation_id, user_id, question, language, status, kind, plan, answer, working, error_code)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING ${QUESTION_COLUMNS}`,
        [id, company.userId, question, language, outcome.status, outcome.kind, outcome.plan ? JSON.stringify(outcome.plan) : null, JSON.stringify(outcome.answer), outcome.working ? JSON.stringify(outcome.working) : null, outcome.errorCode],
      );
      return view(rows[0]!);
    });
  }

  /** The Analyst reads a question (with the plan before it, for a follow-up). One use of the person's AI limit. */
  async read(company: CompanyContext, question: string, previous: Plan | null): Promise<{ answer: InsightsAnswer; language: Lang }> {
    const context = await this.database.inTenant(company.tenantId, async (client) => {
      const scope = await this.insights.scope(client, company);
      const brands = (await client.query<{ id: string; name: string }>(`SELECT id, name FROM insights.brands WHERE status = 'active' ORDER BY name`)).rows.filter((row) => mayUseBrand(company, row.id));
      const campaigns = (await client.query<{ name: string; brand_id: string | null }>(`SELECT name, brand_id FROM insights.campaigns WHERE status <> 'archived' ORDER BY name LIMIT 300`)).rows.filter((row) => (row.brand_id ? mayUseBrand(company, row.brand_id) : company.brandIds === null));
      const words = (await this.insights.words(client)).map((word) => ({ word: word.word, metric: word.metric }));
      return { today: scope.today, brands: brands.map((row) => row.name), campaigns: campaigns.map((row) => row.name), words };
    });
    await this.agents.ensureFeature(company, 'analyst', 'insights.ask');
    const reply = await this.gateway.complete({
      tenantId: company.tenantId,
      agent: 'analyst',
      purpose: 'insights.ask',
      system: systemPrompt(context.today),
      messages: [{ role: 'user', content: 'Read this question into one JSON answer.' }],
      data: [
        { label: 'question', text: question },
        { label: 'previous_plan', text: JSON.stringify(previous) },
        { label: 'brand_and_campaign_names', text: JSON.stringify({ brands: context.brands, campaigns: context.campaigns }) },
        { label: 'company_words', text: JSON.stringify(context.words) },
      ],
      json: true,
      validate: validAnswer,
      maxTokens: 600,
      temperature: 0,
      meta: { question, previous, brands: context.brands, campaigns: context.campaigns, companyWords: context.words },
    });
    const answer = reply.json as InsightsAnswer;
    const language: Lang = (LANGUAGES as readonly string[]).includes(answer.language) ? answer.language : languageOfQuestion(question);
    return { answer, language };
  }

  /** M25-05: a question read into a checked plan (null when it is not about one metric). */
  async readPlan(company: CompanyContext, question: string): Promise<Plan | null> {
    const { answer } = await this.read(company, question, null);
    if (answer.kind !== 'plan') return null;
    try {
      return checkedPlan(answer.plan);
    } catch (error) {
      if (error instanceof ApiError) return null;
      throw error;
    }
  }

  /** The model's reading, answered from the database (or politely not). */
  private async answer(company: CompanyContext, answer: InsightsAnswer, language: Lang): Promise<{ status: QuestionStatus; kind: 'plan' | 'sql' | null; plan: Plan | null; answer: AnswerBody; working: Record<string, unknown> | null; errorCode: string | null }> {
    const empty = (text: string): AnswerBody => ({ text, figures: [], chart: null, table: null, truncated: false });
    const visibleNames = (METRICS as readonly MetricDef[]).filter((metric) => !metric.money || mayUseMoney(company)).map((metric) => metric.name[language]);
    const unknown = (errorCode: string | null = null) => ({ status: 'unknown' as const, kind: null, plan: null, answer: empty(unknownText(language, visibleNames)), working: null, errorCode });
    const refused = (code: ErrorCode, kind: 'plan' | 'sql', plan: Plan | null, working: Record<string, unknown> | null) => ({ status: 'refused' as const, kind, plan, answer: empty(messageIn(code, language)), working, errorCode: code });

    if (answer.kind === 'unknown') return unknown();

    if (answer.kind === 'plan') {
      let plan: Plan;
      try {
        plan = checkedPlan(answer.plan);
      } catch (error) {
        if (error instanceof ApiError) return unknown(error.code);
        throw error;
      }
      if (metricOf(plan.metric)!.money && !mayUseMoney(company)) return refused('insights_money_hidden', 'plan', plan, null);
      const result = await this.insights.runPlan(company, plan);
      return {
        status: 'answered',
        kind: 'plan',
        plan,
        answer: answerOf(result, language),
        working: { kind: 'plan', plan, reading: planReading(plan, result.range, language), range: result.range, previousRange: result.previousRange, confidence: answer.confidence, ...result.working },
        errorCode: null,
      };
    }

    // AI-written SQL: only for people who see every brand and money figures (WD-240).
    const base = { kind: 'sql', sql: answer.sql, explanation: String(answer.explanation ?? '').slice(0, 300), confidence: answer.confidence, role: INSIGHTS_ROLE, ...SHOWN_LIMITS() };
    if (company.brandIds !== null || !mayUseMoney(company)) return refused('insights_free_sql_not_allowed', 'sql', null, base);
    const started = performance.now();
    try {
      const result = await this.runner.runFree(company.tenantId, answer.sql);
      return {
        status: 'answered',
        kind: 'sql',
        plan: null,
        answer: { text: freeText(language, result.rows.length, result.truncated), figures: [], chart: null, table: freeTable(result.columns, result.rows), truncated: result.truncated },
        working: { ...base, views: result.views, ms: Math.round(performance.now() - started), rows: result.rows.length },
        errorCode: null,
      };
    } catch (error) {
      if (error instanceof ApiError && error.code.startsWith('insights_')) {
        return refused(error.code as ErrorCode, 'sql', null, { ...base, reason: (error.details as { reason?: string } | undefined)?.reason ?? null });
      }
      throw error;
    }
  }

  /** POST /v1/insights/answer { plan }: a saved plan's answer now, with the reader's rights and language (dashboard widgets). */
  async answerPlan(company: CompanyContext, body: unknown, language: Lang) {
    if (!mayAsk(company)) throw ApiError.forbidden();
    const input = objectWithOnly(body ?? {}, ['plan']);
    const result = await this.insights.runPlan(company, checkedPlan(input.plan));
    return { plan: result.plan, range: result.range, answer: answerOf(result, language), working: { kind: 'plan', plan: result.plan, range: result.range, previousRange: result.previousRange, ...result.working } };
  }

  /** POST /v1/insights/questions/:id/pin { dashboardId }: the question's plan as a widget on one of my dashboards (audited). */
  async pin(company: CompanyContext, questionId: string, body: unknown) {
    if (!mayAsk(company) || !mayEditDashboards(company)) throw ApiError.forbidden();
    const input = objectWithOnly(body ?? {}, ['dashboardId']);
    if (!isUuid(questionId)) throw ApiError.notFound();
    if (!isUuid(input.dashboardId)) throw ApiError.invalidFields([{ field: 'dashboardId', code: 'field_invalid' }]);
    return this.database.inTenant(company.tenantId, async (client) => {
      const question = (await client.query<{ question: string; plan: Plan | null; status: string }>('SELECT question, plan, status FROM insights.questions WHERE id = $1 AND user_id = $2', [questionId, company.userId])).rows[0];
      if (!question) throw ApiError.notFound();
      if (question.status !== 'answered' || !question.plan) throw new ApiError(409, 'insights_not_pinnable');
      const dashboard = (await client.query<{ id: string; name: string; widgets: { id: string; type: string; size: string }[] }>('SELECT id, name, widgets FROM analytics.dashboards WHERE id = $1 AND owner_id = $2 FOR UPDATE', [input.dashboardId, company.userId])).rows[0];
      if (!dashboard) throw ApiError.invalidFields([{ field: 'dashboardId', code: 'field_invalid' }]);
      if (dashboard.widgets.length >= MAX_WIDGETS) throw new ApiError(409, 'insights_dashboard_full');
      const used = new Set(dashboard.widgets.map((widget) => widget.id));
      let n = 1;
      while (used.has(`q${n}`)) n += 1;
      const widget = { id: `q${n}`, type: INSIGHT_WIDGET, size: 'wide', title: question.question.slice(0, 200), plan: question.plan };
      const widgets = [...dashboard.widgets, widget];
      await client.query('UPDATE analytics.dashboards SET widgets = $2::jsonb, updated_at = now(), updated_by_name = $3 WHERE id = $1', [dashboard.id, JSON.stringify(widgets), company.userName]);
      const summary = (list: { type: string; size: string }[]) => list.map((each) => `${each.type}:${each.size}`).join(', ');
      await this.audit.record(client, { action: 'update', record: { type: 'dashboard', id: dashboard.id, label: dashboard.name }, before: { widgets: summary(dashboard.widgets) }, after: { widgets: summary(widgets), pinned: widget.title } });
      return { dashboardId: dashboard.id, dashboardName: dashboard.name, widget };
    });
  }

  private async ownConversation(client: pg.PoolClient, company: CompanyContext, id: string): Promise<{ id: string; title: string }> {
    const { rows } = await client.query<{ id: string; title: string }>('SELECT id, title FROM insights.conversations WHERE id = $1 AND user_id = $2', [id, company.userId]);
    if (!rows[0]) throw ApiError.notFound();
    return rows[0];
  }

  /** GET /v1/insights/conversations: the person's own, newest first. */
  async conversations(company: CompanyContext) {
    if (!mayAsk(company)) throw ApiError.forbidden();
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<{ id: string; title: string; updated_at: Date; questions: number }>(
        `SELECT c.id, c.title, c.updated_at, (SELECT count(*)::int FROM insights.questions q WHERE q.conversation_id = c.id) AS questions
           FROM insights.conversations c WHERE c.user_id = $1 ORDER BY c.updated_at DESC LIMIT ${MAX_CONVERSATIONS}`,
        [company.userId],
      );
      return { items: rows.map((row) => ({ id: row.id, title: row.title, updatedAt: row.updated_at.toISOString(), questions: row.questions })) };
    });
  }

  /** GET /v1/insights/conversations/:id: one of the person's own, with every question. */
  async conversation(company: CompanyContext, id: string) {
    if (!mayAsk(company)) throw ApiError.forbidden();
    if (!isUuid(id)) throw ApiError.notFound();
    return this.database.inTenant(company.tenantId, async (client) => {
      const own = await this.ownConversation(client, company, id);
      const { rows } = await client.query<QuestionRow>(`SELECT ${QUESTION_COLUMNS} FROM insights.questions WHERE conversation_id = $1 ORDER BY created_at, id`, [id]);
      return { id: own.id, title: own.title, questions: rows.map(view) };
    });
  }

  /** DELETE /v1/insights/conversations/:id (audited). */
  async removeConversation(company: CompanyContext, id: string): Promise<void> {
    if (!mayAsk(company)) throw ApiError.forbidden();
    if (!isUuid(id)) throw ApiError.notFound();
    await this.database.inTenant(company.tenantId, async (client) => {
      const own = await this.ownConversation(client, company, id);
      await client.query('DELETE FROM insights.conversations WHERE id = $1', [id]);
      await this.audit.record(client, { action: 'delete', record: { type: 'insights_conversation', id, label: own.title }, before: { title: own.title }, after: null });
    });
  }
}
