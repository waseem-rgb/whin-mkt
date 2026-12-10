// M25-02: the semantic layer's service. It lists the trusted metric definitions (with their SQL),
// keeps a company's own words for a metric (synonyms, audited), and runs a plan: the SQL is
// composed by the semantic layer from fixed text and runs through the safe query runner.
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { AuditService } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { InsightsQueryRunner, type QueryRows } from './insights-query.js';
import { composeQuery, dimensionsOf, filtersOf, type Lang, MAX_GROUPS, METRICS, type MetricDef, metricOf, type Plan, PlanError, type QueryScope, readPlan, resolvePeriod } from './semantic-layer.js';

const PROBLEM_CODES = {
  metric_unknown: 'insights_metric_unknown',
  period_invalid: 'insights_period_invalid',
  group_not_allowed: 'insights_group_not_allowed',
  filter_not_allowed: 'insights_filter_not_allowed',
  plan_invalid: 'insights_plan_invalid',
} as const;

/** A plan from untrusted JSON, as an ApiError when it is not usable. */
export function checkedPlan(value: unknown): Plan {
  try {
    return readPlan(value);
  } catch (error) {
    if (error instanceof PlanError) throw new ApiError(400, PROBLEM_CODES[error.problem]);
    throw error;
  }
}

/** Ask your data needs analytics:view. */
export const mayAsk = (company: CompanyContext) => can(company, 'analytics:view');
/** Company words: Owners and Marketing managers (company:edit). */
export const mayEditWords = (company: CompanyContext) => mayAsk(company) && can(company, 'company:edit');
export const mayUseMoney = (company: CompanyContext) => can(company, 'budget:view');

export type Working = { sql: string; params: unknown[]; views: string[]; ms: number; rows: number; role: string; costLimit: number; timeoutMs: number; rowLimit: number };

export type PlanResult = {
  plan: Plan;
  metric: MetricDef;
  range: { from: string; to: string };
  previousRange: { from: string; to: string };
  rows: QueryRows['rows'];
  previous: QueryRows['rows'] | null;
  truncated: boolean;
  companyCurrency: string;
  working: Working;
};

const MAX_WORDS = 200;

@Injectable()
export class InsightsService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(InsightsQueryRunner) private readonly runner: InsightsQueryRunner,
  ) {}

  /** The company facts and the reader's brands: where every query runs. */
  async scope(client: pg.PoolClient, company: CompanyContext): Promise<QueryScope> {
    const facts = (await client.query<{ today: string; time_zone: string; currency: string }>(`SELECT (now() AT TIME ZONE time_zone)::date::text AS today, time_zone, currency FROM tenant.companies`)).rows[0]!;
    const brands = (await client.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE status = 'active'`)).rows.map((row) => row.id).filter((id) => mayUseBrand(company, id));
    return { today: facts.today, timeZone: facts.time_zone, companyCurrency: facts.currency.trim(), brandIds: brands, everyBrand: company.brandIds === null };
  }

  /** The company's own words, per metric. */
  async words(client: pg.PoolClient): Promise<{ id: string; metric: string; word: string; createdBy: string | null; createdAt: string }[]> {
    const { rows } = await client.query<{ id: string; metric: string; word: string; created_by_name: string; created_at: Date }>(`SELECT id, metric, word, created_by_name, created_at FROM insights.metric_words ORDER BY metric, lower(word)`);
    return rows.filter((row) => metricOf(row.metric)).map((row) => ({ id: row.id, metric: row.metric, word: row.word, createdBy: row.created_by_name || null, createdAt: row.created_at.toISOString() }));
  }

  /** GET /v1/insights/metrics: every definition in the reader's language, with its SQL for the last 30 days. */
  async catalogue(company: CompanyContext, language: Lang) {
    if (!mayAsk(company)) throw ApiError.forbidden();
    return this.database.inTenant(company.tenantId, async (client) => {
      const scope = await this.scope(client, company);
      const words = await this.words(client);
      const range = resolvePeriod({ code: 'last_30_days' }, scope.today);
      const metrics = (METRICS as readonly MetricDef[]).map((metric) => {
        const example = composeQuery({ metric: metric.key as Plan['metric'], period: { code: 'last_30_days' }, groupBy: null, compare: false, filters: {}, top: null }, scope, range);
        return {
          key: metric.key,
          name: metric.name[language],
          meaning: metric.meaning[language],
          formula: metric.formula[language],
          unit: metric.unit,
          money: metric.money,
          currency: metric.currency,
          visible: !metric.money || mayUseMoney(company),
          dimensions: dimensionsOf(metric),
          filters: filtersOf(metric),
          views: example.views,
          sql: example.sql,
          builtInWords: metric.words[language],
          companyWords: words.filter((word) => word.metric === metric.key),
        };
      });
      // M25-08: the latest benchmark run (the same questions for every company).
      const run = (await client.query<{ score: string; right_answers: number; total: number; unsafe_refused: number; unsafe_total: number; mode: string; passed: boolean; run_at: Date }>(`SELECT score::text, right_answers, total, unsafe_refused, unsafe_total, mode, passed, run_at FROM insights.benchmark_runs ORDER BY run_at DESC LIMIT 1`)).rows[0];
      const benchmark = run ? { score: run.score, right: run.right_answers, total: run.total, unsafeRefused: run.unsafe_refused, unsafeTotal: run.unsafe_total, mode: run.mode, passed: run.passed, runAt: run.run_at.toISOString() } : null;
      return { metrics, companyCurrency: scope.companyCurrency, canEditWords: mayEditWords(company), moneyVisible: mayUseMoney(company), benchmark };
    });
  }

  /** POST /v1/insights/metrics/words { metric, word } */
  async addWord(company: CompanyContext, body: unknown) {
    if (!mayEditWords(company)) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['metric', 'word']);
    const metric = typeof input.metric === 'string' ? metricOf(input.metric) : undefined;
    const word = typeof input.word === 'string' ? input.word.trim().replace(/\s+/g, ' ') : '';
    const problems = [];
    if (!metric) problems.push({ field: 'metric', code: 'invalid_choice' as const });
    if (word.length < 2 || word.length > 60 || /[\u0000-\u001f]/.test(word)) problems.push({ field: 'word', code: word ? ('field_invalid' as const) : ('field_required' as const) });
    if (problems.length) throw ApiError.invalidFields(problems);
    return this.database.inTenant(company.tenantId, async (client) => {
      const count = (await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM insights.metric_words`)).rows[0]!.n;
      if (count >= MAX_WORDS) throw ApiError.invalidFields([{ field: 'word', code: 'field_invalid' }]);
      const taken = (METRICS as readonly MetricDef[]).some((each) => Object.values(each.words).some((list) => list.some((builtIn) => builtIn.toLowerCase() === word.toLowerCase())));
      if (taken) throw new ApiError(409, 'insights_word_taken');
      const row = (
        await client.query<{ id: string }>(`INSERT INTO insights.metric_words (metric, word, created_by_name) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING id`, [metric!.key, word, company.userName])
      ).rows[0];
      if (!row) throw new ApiError(409, 'insights_word_taken');
      await this.audit.record(client, { action: 'create', record: { type: 'metric_word', id: row.id, label: word }, after: { metric: metric!.key, word } });
      return { id: row.id, metric: metric!.key, word };
    });
  }

  /** DELETE /v1/insights/metrics/words/:id */
  async removeWord(company: CompanyContext, id: string): Promise<void> {
    if (!mayEditWords(company)) throw ApiError.forbidden();
    if (!isUuid(id)) throw ApiError.notFound();
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = (await client.query<{ metric: string; word: string }>(`DELETE FROM insights.metric_words WHERE id = $1 RETURNING metric, word`, [id])).rows[0];
      if (!row) throw ApiError.notFound();
      await this.audit.record(client, { action: 'delete', record: { type: 'metric_word', id, label: row.word }, before: { metric: row.metric, word: row.word } });
    });
  }

  /**
   * Runs a checked plan with the reader's own rights: the period resolved on the company's today,
   * the reader's brands, money only with budget:view; with `compare`, the period before as well.
   */
  async runPlan(company: CompanyContext, plan: Plan): Promise<PlanResult> {
    if (!mayAsk(company)) throw ApiError.forbidden();
    const metric = metricOf(plan.metric)!;
    if (metric.money && !mayUseMoney(company)) throw new ApiError(403, 'insights_money_hidden');
    const scope = await this.database.inTenant(company.tenantId, (client) => this.scope(client, company));
    const range = resolvePeriod(plan.period, scope.today);
    const composed = composeQuery(plan, scope, range);
    const started = performance.now();
    const now = await this.runner.run(company.tenantId, composed.sql, composed.params);
    const earlier = plan.compare ? composeQuery(plan, scope, range.previous) : null;
    const before = earlier ? await this.runner.run(company.tenantId, earlier.sql, earlier.params) : null;
    const limit = plan.groupBy === null ? Number.POSITIVE_INFINITY : Math.min(plan.top ?? MAX_GROUPS, MAX_GROUPS);
    return {
      plan,
      metric,
      range: { from: range.from, to: range.to },
      previousRange: range.previous,
      rows: now.rows.slice(0, limit),
      previous: before ? before.rows : null,
      truncated: now.truncated || now.rows.length > limit,
      companyCurrency: scope.companyCurrency,
      working: { sql: composed.sql, params: composed.params, views: composed.views, ms: Math.round(performance.now() - started), rows: now.rows.length, ...this.runner.limits() },
    };
  }
}
