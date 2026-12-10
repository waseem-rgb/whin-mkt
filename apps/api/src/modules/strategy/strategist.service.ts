// M03-05: "Draft a plan with AI". The Strategist agent runs through the M02 runtime (agent on/off,
// per-person limit, monthly budget, residency, redaction, run log) with three READ-ONLY tools:
// planning.history (past plans, goals vs actual results, spend by channel — numbers only),
// countryPacks.seasons (the country pack's seasons in the period, approximate dates flagged) and
// planning.draft (checks a draft plan document and hands back every problem with path, expected,
// received and a hint). Its final answer is checked again in code (never trusted); a wrong final
// answer falls back to the last draft planning.draft accepted. Nothing is created until the person
// reviews the draft and clicks "Use this draft" (a Draft plan, then "Send for approval" as usual).
import { AsyncLocalStorage } from 'node:async_hooks';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { type Language, LANGUAGES } from '../../errors/messages.js';
import { AgentsService } from '../ai/agents.service.js';
import { inLanguage } from '../ai/content-checks.js';
import { ToolRegistry } from '../ai/tool-registry.js';
import { AuditService } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { CountryPacksService } from '../country-packs/country-packs.service.js';
import { toUnits } from '../identity/decimal-amount.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { COUNT_METRICS, defaultPeriod, draftPeriod, type GoalMetric, isDate, isMoney, METRICS, PERIOD_TYPES, type PeriodType, periodFits, quarterOf, quartersOf, targetOk } from '../planning/plan-rules.js';
import { PlansService } from '../planning/plans.service.js';
import { SpendService } from '../spend/spend.service.js';
import { cleanDraft, type DraftContext, type DraftIssue, type DraftRequest, explainPlanDraft, PLAN_DRAFT_EXAMPLE, EXAMPLE_REQUEST, EXAMPLE_SEASONS, type PlanDraftDoc, type Season, seasonsIn } from './plan-draft-rules.js';

export const STRATEGIST_TOOLS = ['planning.history', 'countryPacks.seasons', 'planning.draft'] as const;
export const MAX_NOTES = 500;

/** The final answer's shape, added to the Strategist agent's instructions for a draft run. */
export const STRATEGIST_INSTRUCTIONS =
  'The person gives a goal, a budget, a period and a country. Draft a marketing plan for it. ' +
  'First call planning.history (past plans: goals against actual results, spend by channel) and countryPacks.seasons for the period. ' +
  'Then call planning.draft with your plan draft; it checks it. If it answers with problems, fix exactly what each problem says (path, expected, received, hint) and call it again. ' +
  'Use past results to set the channel mix and the expected results (say so in the reasons); plan campaigns around the seasons in the period (Diwali, Ramadan, Eid, DSF, White Friday…) and list the ones you used in seasonsUsed. ' +
  'Money is always a decimal string ("15000", never 15000.0); the lines must add up to EXACTLY the budget. Never ask the person anything back. ' +
  'When planning.draft accepts the draft, finish with {"action":"final","answer":{"draft":<the draft you checked>,' +
  '"explanation":"<two or three plain sentences in the person\'s language: the idea of the plan>","confidence":<0 to 1: how likely the plan reaches the goal>,' +
  '"reasons":["<up to 4 short reasons in the person\'s language, e.g. what past results or seasons you used>"]}}. ' +
  'Campaign names, the plan name and every reason are in the person\'s language (named in your instructions): for an Arabic request write "حملة رمضان", never "Ramadan Campaign"; for Hindi "दिवाली ऑफ़र", never "Diwali Offers". ' +
  'Every campaign runs at least 3 days: a one-day sale or holiday is the peak of a longer campaign around it.';

export type DraftWarning = { code: 'used_checked_draft' | 'seasons_unused' | 'no_history' | 'goal_missing'; params: Record<string, string | number> };
export const CONFIDENCE_CAPS = { used_checked_draft: 0.7, seasons_unused: 0.7, no_history: 0.75, goal_missing: 0.5 } as const;

export type PlanDraftView = {
  id: string;
  runId: string | null;
  status: 'proposed' | 'used' | 'dismissed';
  planId: string | null;
  request: DraftRequest;
  draft: PlanDraftDoc;
  explanation: string;
  confidence: string;
  reasons: string[];
  /** Every season of the period (from the country pack), and whether the draft used it. */
  seasons: (Season & { used: boolean })[];
  warnings: DraftWarning[];
  createdAt: string;
};

type Scope = DraftContext & { language: Language };
const scope = new AsyncLocalStorage<Scope>();

const record = (value: unknown): Record<string, unknown> | null => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null);
const texts = (value: unknown, max: number, count: number) =>
  (Array.isArray(value) ? value : [])
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim().slice(0, max))
    .slice(0, count);
const iso = (date: Date) => date.toISOString().slice(0, 10);

/** The plan format, worked example included (checked by the rules in a test, so it never drifts). */
export function draftGuide(): string {
  return [
    'A plan draft is one JSON object:',
    '{"name":"<plan name>","budget":"<exactly the requested budget>","startsOn":"<period start>","endsOn":"<period end>",',
    ' "channelMix":[{"channel":"ads","percent":"50"},…] (one entry per channel in the lines; percents add up to exactly 100 and match the lines within 1 point),',
    ' "lines":[{"period":"Q1","campaignName":"<one of your campaigns>","channel":"ads","amount":"12000"},…] (periods: the plan\'s quarters; amounts add up to EXACTLY the budget),',
    ' "campaigns":[{"name":"…","startsOn":"YYYY-MM-DD","endsOn":"YYYY-MM-DD","channels":["ads"],"season":"<season id or null>"},…] (dates inside the period),',
    ' "calendar":[{"weekOf":"YYYY-MM-DD","campaigns":["<campaigns running that week>"]},…] (the campaign weeks),',
    ' "expectedResults":[{"metric":"leads","low":"260","high":"330","reason":"…"}] (at least the goal\'s metric; counts are whole numbers as strings),',
    ' "seasonsUsed":["<season ids from countryPacks.seasons>"]}',
    'Channels: email, whatsapp, sms, push, social, ads, events, content, other.',
    `Example for ${JSON.stringify({ goal: EXAMPLE_REQUEST.goal, budget: EXAMPLE_REQUEST.budget, currency: EXAMPLE_REQUEST.currency, period: `${EXAMPLE_REQUEST.startsOn} to ${EXAMPLE_REQUEST.endsOn}`, quarters: ['Q1'], seasons: EXAMPLE_SEASONS.map((season) => season.id) })}:`,
    JSON.stringify(PLAN_DRAFT_EXAMPLE),
  ].join('\n');
}

@Injectable()
export class StrategistService implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AgentsService) private readonly agents: AgentsService,
    @Inject(ToolRegistry) private readonly registry: ToolRegistry,
    @Inject(PlansService) private readonly plans: PlansService,
    @Inject(SpendService) private readonly spend: SpendService,
    @Inject(CountryPacksService) private readonly packs: CountryPacksService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  onModuleInit(): void {
    this.registry.register<Record<string, never>>({
      name: 'planning.history',
      description: 'Past marketing plans of this company: period, budget, goals against actual results, and budget and actual spend per channel. Numbers only.',
      agentScope: ['strategist'],
      permission: 'plan:view',
      kind: 'read',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      handler: async ({ company }) => this.history(company),
    });

    this.registry.register<{ startsOn: string; endsOn: string }>({
      name: 'countryPacks.seasons',
      description: 'The holidays, festivals and shopping seasons of the company\'s country between two dates (from the country pack). "approximate": true means the date is an estimate (moon sighting or not yet announced).',
      agentScope: ['strategist'],
      permission: 'country-packs:view',
      kind: 'read',
      inputSchema: { type: 'object', properties: { startsOn: { type: 'string', maxLength: 10 }, endsOn: { type: 'string', maxLength: 10 } }, required: ['startsOn', 'endsOn'], additionalProperties: false },
      handler: async ({ company, language }, input) => {
        if (!isDate(input.startsOn) || !isDate(input.endsOn) || input.endsOn < input.startsOn) {
          throw new ApiError(400, 'validation_failed', [{ field: 'startsOn', code: 'field_invalid' }], {}, { problems: [{ path: 'input', expected: 'startsOn and endsOn as "YYYY-MM-DD", endsOn on or after startsOn', received: JSON.stringify(input) }] });
        }
        const country = await this.countryOf(company);
        return { country, seasons: this.seasonsFor(country, { startsOn: input.startsOn, endsOn: input.endsOn }, language) };
      },
    });

    this.registry.register<Record<string, unknown>>({
      name: 'planning.draft',
      description: 'Check a draft marketing plan (format below). Answers {"valid":true} or the problems to fix. Changes nothing.',
      describe: async () => draftGuide(),
      agentScope: ['strategist'],
      permission: 'plan:view',
      kind: 'read',
      // Deliberately loose here: explainPlanDraft checks everything and says exactly what is wrong.
      inputSchema: { type: 'object', description: 'A plan draft as described below' },
      handler: async (_context, input) => {
        const current = scope.getStore();
        if (!current) throw new ApiError(400, 'validation_failed', [{ field: 'draft', code: 'field_invalid' }], {}, { problems: [{ path: 'draft', expected: 'a draft run started from "Draft a plan with AI"', received: 'a run without a request' }] });
        const problems = explainPlanDraft(input, current);
        if (problems.length) throw new ApiError(400, 'validation_failed', [{ field: 'draft', code: 'field_invalid' }], {}, { problems });
        return { valid: true, lines: (input.lines as unknown[]).length, total: current.request.budget, note: 'The draft checks out. Finish with your final answer now.' };
      },
    });
  }

  // ------------------------------------------------------------ the tools' data

  private async countryOf(company: CompanyContext): Promise<string> {
    return this.database.inTenant(company.tenantId, async (client) => (await client.query<{ country: string }>('SELECT country FROM tenant.companies')).rows[0]!.country);
  }

  seasonsFor(country: string, period: { startsOn: string; endsOn: string }, language: Language): Season[] {
    try {
      return seasonsIn(this.packs.get(country).holidays, period, language);
    } catch {
      return [];
    }
  }

  /** planning.history: up to 6 recent plans (not archived), numbers only. */
  async history(company: CompanyContext) {
    const list = (await this.plans.list(company)).items.filter((plan) => plan.status !== 'archived').slice(0, 6);
    const plans = [];
    for (const item of list) {
      const detail = await this.plans.get(company, item.id);
      const spend = can(company, 'budget:view') ? await this.spend.totalsByLine(item.id, company.tenantId) : null;
      plans.push({
        name: item.name,
        status: item.status,
        startsOn: item.startsOn,
        endsOn: item.endsOn,
        budget: item.total,
        currency: item.currency,
        goals: detail.version.goals.map((goal) => ({ metric: goal.metric, target: goal.target, actual: detail.progress.find((progress) => progress.goalId === goal.id)?.value ?? null })),
        byChannel: spend ? spend.byChannel.map((channel) => ({ channel: channel.key, budget: channel.budget, actual: channel.actual, committed: channel.committed })) : [],
      });
    }
    return { plans, note: plans.length ? 'actual: measured so far (null = not measured yet).' : 'No past plans: base the plan on the goal, the budget and the seasons, and say so.' };
  }

  // ------------------------------------------------------------ the draft

  /** POST /v1/plans/draft { goal:{metric,target}, budget, periodType?, startsOn?, endsOn?, brandId?, notes?, language? } */
  async draft(company: CompanyContext, language: Language, body: unknown): Promise<PlanDraftView> {
    if (!can(company, 'plan:edit') || !can(company, 'agents:use')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['goal', 'budget', 'periodType', 'startsOn', 'endsOn', 'brandId', 'notes', 'language']);
    if ((LANGUAGES as readonly unknown[]).includes(input.language)) language = input.language as Language;
    const request = await this.readRequest(company, input);

    // The Strategist agent must be on, and the person within the draft's limit.
    await this.agents.ensureFeature(company, 'strategist', 'plans.draft');
    const seasons = this.seasonsFor(request.country, request, language);
    const checked: Record<string, unknown>[] = [];
    let pastPlans = -1;
    const run = await scope.run({ request, seasons, language }, () =>
      this.agents.run({
        agent: 'strategist',
        company,
        input: describeRequest(request),
        dryRun: false,
        language,
        tools: [...STRATEGIST_TOOLS],
        instructions: STRATEGIST_INSTRUCTIONS,
        onToolResult: (name, toolInput, result) => {
          if (name === 'planning.draft' && result.outcome === 'executed') checked.push(toolInput);
          if (name === 'planning.history' && result.outcome === 'executed') pastPlans = (record(result.output)?.plans as unknown[] | undefined)?.length ?? 0;
        },
      }),
    );
    if (run.status !== 'done') throw new ApiError(422, 'plan_draft_failed', [], {}, { runId: run.id, reason: run.outcomeCode });

    const context = { request, seasons, language };
    const answer = record(run.answer) ?? {};
    const warnings: DraftWarning[] = [];
    let chosen: Record<string, unknown> | null = record(answer.draft) ?? (answer.lines ? answer : null);
    if (!chosen || explainPlanDraft(chosen, context).length) {
      chosen = [...checked].reverse().find((item) => !explainPlanDraft(item, context).length) ?? null;
      if (!chosen) throw new ApiError(422, 'plan_draft_failed', [], {}, { runId: run.id, reason: 'no_valid_draft' });
      warnings.push({ code: 'used_checked_draft', params: {} });
    }
    const draft = cleanDraft(chosen);
    // Checks in code: seasons of the period left out, no past results to go on.
    if (seasons.length && !draft.seasonsUsed.length) warnings.push({ code: 'seasons_unused', params: { count: new Set(seasons.map((season) => season.id)).size } });
    if (pastPlans === 0 || pastPlans === -1) warnings.push({ code: 'no_history', params: {} });
    let confidence = typeof answer.confidence === 'number' && Number.isFinite(answer.confidence) ? Math.min(1, Math.max(0, answer.confidence)) : 0.5;
    for (const warning of warnings) confidence = Math.min(confidence, CONFIDENCE_CAPS[warning.code]);
    const given = typeof answer.explanation === 'string' ? answer.explanation.trim().slice(0, 800) : '';
    const view = {
      explanation: given && inLanguage(given, language) ? given : '',
      confidence: (Math.round(confidence * 100) / 100).toFixed(2),
      reasons: texts(answer.reasons, 300, 5).filter((reason) => inLanguage(reason, language)),
      warnings,
    };
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<{ id: string; created_at: Date }>(
        `INSERT INTO planning.plan_drafts (user_id, run_id, request, draft) VALUES ($1, $2, $3, $4) RETURNING id, created_at`,
        [company.userId, run.id, JSON.stringify(request), JSON.stringify({ ...view, draft, seasons })],
      );
      return this.viewOf({ id: rows[0]!.id, run_id: run.id, status: 'proposed', plan_id: null, request, draft: { ...view, draft, seasons }, created_at: rows[0]!.created_at });
    });
  }

  private async readRequest(company: CompanyContext, input: Record<string, unknown>): Promise<DraftRequest> {
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query(`SELECT currency, country, fiscal_year_start_month, (now() AT TIME ZONE time_zone)::date::text AS today FROM tenant.companies`);
      const info = rows[0]!;
      const problems: FieldProblem[] = [];
      const goal = record(input.goal) ?? {};
      const metric = (METRICS as readonly string[]).includes(goal.metric as string) && goal.metric !== 'custom' ? (goal.metric as GoalMetric) : null;
      if (!metric) problems.push({ field: 'goal.metric', code: 'invalid_choice' });
      const target = typeof goal.target === 'number' && Number.isSafeInteger(goal.target) && goal.target > 0 ? String(goal.target) : goal.target;
      if (metric && (!targetOk(metric, target) || toUnits(target as string) === 0n)) problems.push({ field: 'goal.target', code: target === undefined ? 'field_required' : 'field_invalid' });
      if (!isMoney(input.budget) || toUnits(input.budget) === 0n) problems.push({ field: 'budget', code: input.budget === undefined ? 'field_required' : 'field_invalid' });
      const fiscal = info.fiscal_year_start_month as number;
      const periodType = input.periodType === undefined ? 'quarter' : (PERIOD_TYPES as readonly string[]).includes(input.periodType as string) ? (input.periodType as PeriodType) : null;
      if (!periodType) problems.push({ field: 'periodType', code: 'invalid_choice' });
      // Default: the next quarter of the company's fiscal year (or the fiscal year it starts in).
      const suggested = draftPeriod(periodType === 'year' ? 'year' : 'quarter', info.today, fiscal);
      const startsOn = (input.startsOn ?? suggested.startsOn) as string;
      const endsOn = (input.endsOn ?? suggested.endsOn) as string;
      if (!isDate(startsOn)) problems.push({ field: 'startsOn', code: 'field_invalid' });
      if (!isDate(endsOn)) problems.push({ field: 'endsOn', code: 'field_invalid' });
      else if (periodType && isDate(startsOn) && !periodFits(periodType, { startsOn, endsOn }, fiscal)) problems.push({ field: 'endsOn', code: 'plan_period_invalid' });
      let brandId: string | null = null;
      let brandName: string | null = null;
      if (input.brandId !== undefined && input.brandId !== null && input.brandId !== '') {
        if (!isUuid(input.brandId) || !mayUseBrand(company, input.brandId)) problems.push({ field: 'brandId', code: 'invalid_choice' });
        else {
          const brand = await client.query<{ name: string }>('SELECT name FROM tenant.brands WHERE id = $1', [input.brandId]);
          if (!brand.rows[0]) problems.push({ field: 'brandId', code: 'invalid_choice' });
          else [brandId, brandName] = [input.brandId, brand.rows[0].name];
        }
      } else if (company.brandIds !== null) problems.push({ field: 'brandId', code: 'field_required' });
      const notes = typeof input.notes === 'string' ? input.notes.trim() : '';
      if (input.notes !== undefined && input.notes !== null && typeof input.notes !== 'string') problems.push({ field: 'notes', code: 'field_invalid' });
      if (notes.length > MAX_NOTES) problems.push({ field: 'notes', code: 'field_too_long' });
      if (problems.length) throw ApiError.invalidFields(problems);
      const period = { startsOn, endsOn };
      return {
        goal: { metric: metric!, target: target as string },
        budget: input.budget as string,
        currency: info.currency.trim(),
        periodType: periodType!,
        startsOn,
        endsOn,
        quarters: quartersOf(period, fiscal).map((quarter) => {
          // A quarter inside the plan: its dates clipped to the period.
          return { label: quarter.label, startsOn: quarter.startsOn < startsOn ? startsOn : quarter.startsOn, endsOn: quarter.endsOn > endsOn ? endsOn : quarter.endsOn };
        }),
        country: info.country,
        brandId,
        brandName,
        notes,
      };
    });
  }

  /** GET /v1/plans/drafts/:id — only the person who asked for it. */
  get(company: CompanyContext, id: string): Promise<PlanDraftView> {
    return this.database.inTenant(company.tenantId, async (client) => this.viewOf(await this.row(client, company, id)));
  }

  /**
   * "Use this draft": creates a Draft plan from the reviewed draft (plan:edit + budget:edit).
   * { replacePlanId? } — "Replan with AI" from a plan sent back: that plan (still a Draft) is archived
   * once the new one exists (WD-229: archived, not deleted, so its history and audit stay).
   */
  async use(company: CompanyContext, id: string, body: unknown = {}): Promise<{ planId: string; replaced: string | null }> {
    if (!can(company, 'plan:edit') || !can(company, 'budget:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body ?? {}, ['replacePlanId']);
    const replacePlanId = input.replacePlanId === undefined || input.replacePlanId === null ? null : input.replacePlanId;
    if (replacePlanId !== null && (typeof replacePlanId !== 'string' || !isUuid(replacePlanId))) throw ApiError.invalidFields([{ field: 'replacePlanId', code: 'field_invalid' }]);
    if (replacePlanId) {
      const old = await this.plans.get(company, replacePlanId);
      if (old.status !== 'draft') throw new ApiError(409, 'plan_not_editable');
    }
    // Claimed first (a second click finds it used), released again if the plan cannot be created.
    const row = await this.database.inTenant(company.tenantId, async (client) => {
      const found = await this.row(client, company, id, true);
      if (found.status !== 'proposed') throw new ApiError(409, 'plan_draft_decided');
      await client.query(`UPDATE planning.plan_drafts SET status = 'used', decided_at = now() WHERE id = $1`, [id]);
      return found;
    });
    const { request, draft } = row;
    try {
      const plan = await this.plans.create(company, {
        name: draft.draft.name,
        brandId: request.brandId,
        periodType: request.periodType,
        startsOn: request.startsOn,
        endsOn: request.endsOn,
        total: request.budget,
        taxNote: '',
        goals: [{ metric: request.goal.metric, target: request.goal.target, targetDate: request.endsOn }],
        lines: draft.draft.lines.map((line) => ({ period: line.period, campaignName: line.campaignName, channel: line.channel, amount: line.amount })),
      });
      await this.database.inTenant(company.tenantId, async (client) => {
        await client.query('UPDATE planning.plan_drafts SET plan_id = $2 WHERE id = $1', [id, plan.id]);
        await this.audit.record(client, { action: 'update', record: { type: 'plan', id: plan.id, label: plan.name }, after: { fromAiDraft: id, agent: 'Strategist agent', confidence: draft.confidence } });
      });
      if (replacePlanId) {
        await this.plans.setStatus(company, replacePlanId, { status: 'archived' });
        await this.database.inTenant(company.tenantId, (client) =>
          this.audit.record(client, { action: 'update', record: { type: 'plan', id: replacePlanId, label: null }, after: { replacedBy: plan.id, replacedByName: plan.name, fromAiDraft: id } }),
        );
      }
      return { planId: plan.id, replaced: replacePlanId };
    } catch (error) {
      await this.database.inTenant(company.tenantId, (client) => client.query(`UPDATE planning.plan_drafts SET status = 'proposed', decided_at = NULL WHERE id = $1`, [id]));
      throw error;
    }
  }

  /** Dismiss: nothing is created. */
  dismiss(company: CompanyContext, id: string): Promise<PlanDraftView> {
    return this.database.inTenant(company.tenantId, async (client) => {
      const found = await this.row(client, company, id, true);
      if (found.status !== 'proposed') throw new ApiError(409, 'plan_draft_decided');
      await client.query(`UPDATE planning.plan_drafts SET status = 'dismissed', decided_at = now() WHERE id = $1`, [id]);
      await this.audit.record(client, { action: 'dismiss', record: { type: 'ai_suggestion', id, label: found.draft.draft.name }, after: { status: 'dismissed', suggestedBy: 'Strategist agent' } });
      return this.viewOf({ ...found, status: 'dismissed' });
    });
  }

  private async row(client: import('pg').PoolClient, company: CompanyContext, id: string, lock = false) {
    if (!isUuid(id)) throw ApiError.notFound();
    const { rows } = await client.query(`SELECT id, run_id, status, plan_id, request, draft, created_at FROM planning.plan_drafts WHERE id = $1 AND user_id = $2${lock ? ' FOR UPDATE' : ''}`, [id, company.userId]);
    if (!rows[0]) throw ApiError.notFound();
    return rows[0] as StoredRow;
  }

  private viewOf(row: StoredRow): PlanDraftView {
    const used = new Set(row.draft.draft.seasonsUsed);
    return {
      id: row.id,
      runId: row.run_id,
      status: row.status,
      planId: row.plan_id,
      request: row.request,
      draft: row.draft.draft,
      explanation: row.draft.explanation,
      confidence: row.draft.confidence,
      reasons: row.draft.reasons,
      seasons: row.draft.seasons.map((season) => ({ ...season, used: used.has(season.id) })),
      warnings: row.draft.warnings,
      createdAt: new Date(row.created_at).toISOString(),
    };
  }
}

type StoredRow = {
  id: string;
  run_id: string | null;
  status: PlanDraftView['status'];
  plan_id: string | null;
  request: DraftRequest;
  draft: { draft: PlanDraftDoc; explanation: string; confidence: string; reasons: string[]; warnings: DraftWarning[]; seasons: Season[] };
  created_at: Date | string;
};

/** The person's request as the model reads it (numbers and dates; their notes are framed as data by the runtime). */
export function describeRequest(request: DraftRequest): string {
  const goal = `${COUNT_METRICS.includes(request.goal.metric) ? request.goal.target : request.goal.metric === 'revenue' ? `${request.currency} ${request.goal.target}` : `${request.goal.target} %`} ${request.goal.metric}`;
  return [
    `Goal: ${goal}`,
    `Budget: ${request.currency} ${request.budget} (budget "${request.budget}")`,
    `Period: ${request.startsOn} to ${request.endsOn} (${request.periodType})`,
    `Quarters: ${request.quarters.map((quarter) => `${quarter.label} (${quarter.startsOn} to ${quarter.endsOn})`).join(', ')}`,
    `Country: ${request.country}`,
    request.brandName ? `Brand: ${request.brandName}` : 'Brand: the whole company',
    request.notes ? `Notes: ${request.notes}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export type { DraftIssue };
