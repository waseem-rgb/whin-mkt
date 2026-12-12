// M29-08: the agent loop — planner → executor → reviewer, every step logged (WD-421).
//  - The code builds the candidate actions from the company's own data (each one: a registered
//    tool, its input and why). The planner (the agent, through the AI gateway) picks and orders
//    them and says why; it cannot invent a tool, an input or a number. With no model available the
//    plan falls back on the code's own order (said so on the plan).
//  - The executor runs each picked step through AgentsService.callTool: the person's permission and
//    the AI agent role, the schema, the per-call limits, the agent's caps, the policy engine
//    (M29-07: auto / ask / never, kill switch, approval limits) and the agent's autonomy.
//  - The reviewer checks every result and the run as a whole and writes a short verdict.
//  - Every step (plan, each tool call, review) is a row of ai.run_steps with its phase, reason,
//    inputs and outputs (personal data masked), outcome, approver and undo. A person can undo an
//    undoable step that ran.
//  - M29-09: a simulation runs the same loop with write tools only saying what they would do.
import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { registerLoop } from '../../background/loops.js';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import type { ErrorCode, Language } from '../../errors/messages.js';
import { AGENT_KEYS as AGENT_KEYS_ORDER, type AgentKey, AGENTS, isAgentKey } from '../ai/agents.js';
import { AgentsService, type ToolResult } from '../ai/agents.service.js';
import { AiGateway } from '../ai/ai-gateway.js';
import { purposeTag } from '../ai/ai-scope.js';
import { actionTypeOf } from '../ai/action-policy.js';
import { fakeAgentPlan, type PlanCandidate, type ReviewCounts, reviewText } from '../ai/fake-agent-loop.js';
import { PolicyService } from '../ai/policy.service.js';
import { maskPersonalData } from '../ai/redaction.js';
import { AgentMemoryService, type ContextUsed } from './memory.service.js';
import { ToolRegistry } from '../ai/tool-registry.js';
import { asAgent, AuditService } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { AGENT_ROLE, BRAND_SCOPED_ROLES, permissionsOf, roleHas } from '../identity/permissions.js';
import type { RoleKey } from '../identity/roles.js';
import { can, type CompanyContext } from '../identity/session-context.js';

/** One action the code found worth doing: a registered tool, its input, a title and why. */
export type Candidate = { key: string; tool: string; input: Record<string, unknown>; title: string; reason: string };

export type ContextBlock = { label: string; text: string };

/** One parameter a person fills in before a run (M29-09: the Run an agent form). */
export type ParamField = { key: string; kind: 'text' | 'number' | 'select' | 'date'; options?: string[]; default?: string; required?: boolean };

/** What an agent of the team brings to the loop. */
export type AgentSpec = {
  agent: AgentKey;
  /** The form a person fills in before a run (checked again by `params`). */
  fields?: ParamField[];
  /** M29-02: may run on a schedule (per company, switched on by agents:configure). */
  schedulable?: boolean;
  /** The most steps one run may take. */
  max: number;
  /** Reads and checks the run's parameters (ApiError 400 on bad input). */
  params: (body: unknown) => Record<string, unknown>;
  /** What the run is about, in a line (kept on the run; personal data is masked). */
  goal: (params: Record<string, unknown>) => string;
  /** The candidate actions, built in code from the company's own data. */
  candidates: (company: CompanyContext, params: Record<string, unknown>, language: Language) => Promise<Candidate[]>;
  /** M29-10: what the agent should know (brand, goals, learnings, best content), as data. */
  context?: (company: CompanyContext, params: Record<string, unknown>, goal: string) => Promise<ContextBlock[]>;
  /** The agent's own planning instructions (after the common ones). */
  instructions: string;
};

export type LoopStepView = {
  seq: number;
  phase: 'plan' | 'execute' | 'review' | null;
  kind: 'model' | 'tool';
  tool: string | null;
  toolKind: 'read' | 'write' | null;
  actionType: string | null;
  summary: string | null;
  reason: string | null;
  input: unknown;
  output: unknown;
  outcome: string;
  outcomeCode: string | null;
  policy: { decision: string; reasons: string[]; actionType: string } | null;
  inboxRequestId: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  undoable: boolean;
  undoneAt: string | null;
  undoneBy: string | null;
  cost: string;
};

export type LoopRunView = {
  id: string;
  agent: string;
  agentName: string;
  simulation: boolean;
  status: string;
  outcomeCode: string | null;
  goal: string;
  trigger: string;
  params: Record<string, unknown> | null;
  plan: { source: 'model' | 'rules'; summary: string; steps: { key: string; title: string; tool: string; why: string }[] } | null;
  review: { verdict: 'ok' | 'attention' | 'nothing'; summary: string; counts: ReviewCounts & { sends: number; spend: string } } | null;
  answer: unknown;
  onBehalfOf: string;
  startedAt: string;
  finishedAt: string | null;
  realRunId: string | null;
  fromSimulation: string | null;
  canRunForReal: boolean;
  /** M29-10: what the context builder gave the run. */
  context: ContextUsed | null;
  steps: LoopStepView[];
};

const LANGUAGE_NAMES: Record<Language, string> = { en: 'English', ar: 'Arabic', hi: 'Hindi' };
const PLAN_SCHEMA = { type: 'object', properties: { summary: { type: 'string' }, steps: { type: 'array', items: { type: 'object', properties: { key: { type: 'string' }, why: { type: 'string' } }, required: ['key'] } }, confidence: { type: 'number' } }, required: ['summary', 'steps'] };
const REVIEW_SCHEMA = { type: 'object', properties: { summary: { type: 'string' }, confidence: { type: 'number' } }, required: ['summary'] };

const isPlan = (value: unknown): boolean => {
  const record = value as { summary?: unknown; steps?: unknown } | null;
  return !!record && typeof record.summary === 'string' && Array.isArray(record.steps);
};

/** The planner's answer, read strictly: only known keys, once each, at most `max`. */
export function readPlan(value: unknown, candidates: Candidate[], max: number): { summary: string; steps: { key: string; why: string }[] } | null {
  if (!isPlan(value)) return null;
  const answer = value as { summary: string; steps: { key?: unknown; why?: unknown }[] };
  const known = new Set(candidates.map((candidate) => candidate.key));
  const seen = new Set<string>();
  const steps: { key: string; why: string }[] = [];
  for (const raw of answer.steps) {
    if (steps.length >= max) break;
    if (typeof raw?.key !== 'string' || !known.has(raw.key) || seen.has(raw.key)) continue;
    seen.add(raw.key);
    steps.push({ key: raw.key, why: typeof raw.why === 'string' && raw.why.trim() ? raw.why.trim().slice(0, 500) : candidates.find((one) => one.key === raw.key)!.reason });
  }
  return { summary: answer.summary.trim().slice(0, 1000), steps };
}

/** Puts earlier steps' outputs in place of { $ref: "key.field" } (pure); unknown ones are left out. */
export function resolveRefs(value: unknown, outputs: Record<string, unknown>): unknown {
  const MISSING = Symbol('missing');
  const walk = (item: unknown): unknown => {
    if (Array.isArray(item)) return item.map(walk).filter((one) => one !== MISSING);
    if (item && typeof item === 'object') {
      const ref = (item as { $ref?: unknown }).$ref;
      if (typeof ref === 'string' && Object.keys(item).length === 1) {
        const [key, ...path] = ref.split('.');
        let found: unknown = outputs[key!];
        for (const part of path) found = found && typeof found === 'object' ? (found as Record<string, unknown>)[part] : undefined;
        return found === undefined || found === null ? MISSING : found;
      }
      const out: Record<string, unknown> = {};
      for (const [key, inner] of Object.entries(item)) {
        const next = walk(inner);
        if (next !== MISSING) out[key] = next;
      }
      return out;
    }
    return item;
  };
  return walk(value);
}

/** What a run's tool steps came to (pure). */
export function countOutcomes(results: { outcome: string; output?: unknown }[]): ReviewCounts & { sends: number; spend: string } {
  const counts = { done: 0, waiting: 0, simulated: 0, suggested: 0, refused: 0, wouldRun: 0, wouldAsk: 0, sends: 0, spend: '0.00' };
  let spendCents = 0n;
  for (const result of results) {
    if (result.outcome === 'executed' || result.outcome === 'approved') counts.done += 1;
    else if (result.outcome === 'approval_requested') counts.waiting += 1;
    else if (result.outcome === 'suggested') counts.suggested += 1;
    else if (result.outcome === 'refused' || result.outcome === 'rejected') counts.refused += 1;
    else if (result.outcome === 'dry_run') {
      counts.simulated += 1;
      const output = (result.output ?? {}) as { decision?: string; sends?: number; spend?: string };
      if (output.decision === 'auto') counts.wouldRun += 1;
      else if (output.decision === 'ask') counts.wouldAsk += 1;
      counts.sends += typeof output.sends === 'number' ? output.sends : 0;
      if (typeof output.spend === 'string' && /^\d+(\.\d+)?$/.test(output.spend)) {
        const [whole, fraction = ''] = output.spend.split('.');
        spendCents += BigInt(whole!) * 100n + BigInt((fraction + '00').slice(0, 2));
      }
    }
  }
  counts.spend = `${spendCents / 100n}.${String(spendCents % 100n).padStart(2, '0')}`;
  return counts;
}

@Injectable()
export class AgentLoopService implements OnModuleInit {
  private readonly logger = new Logger('AgentLoop');
  private readonly specs = new Map<AgentKey, AgentSpec>();

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AiGateway) private readonly gateway: AiGateway,
    @Inject(AgentsService) private readonly agents: AgentsService,
    @Inject(ToolRegistry) private readonly registry: ToolRegistry,
    @Inject(PolicyService) private readonly policies: PolicyService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(AgentMemoryService) private readonly memory: AgentMemoryService,
  ) {}

  onModuleInit() {
    // M29-02: agents that run on a schedule (every quarter of an hour: whatever is due).
    registerLoop({ name: 'agents.schedules', everyMs: 15 * 60_000, firstAfterMs: 10 * 60_000, run: () => this.runDue() });
  }

  /** Each agent of the team registers its spec (onModuleInit). */
  register(spec: AgentSpec): void {
    if (this.specs.has(spec.agent)) throw new Error(`Agent "${spec.agent}" has a loop spec already`);
    this.specs.set(spec.agent, spec);
  }

  /** Tests only. */
  unregister(agent: AgentKey): void {
    this.specs.delete(agent);
  }

  spec(agent: string): AgentSpec {
    const spec = isAgentKey(agent) ? this.specs.get(agent) : undefined;
    if (!spec) throw ApiError.notFound();
    return spec;
  }

  agentsWithLoops(): AgentKey[] {
    return [...this.specs.keys()];
  }

  /** GET /v1/agents/loops: the agents of the team that can run, with their forms and settings. */
  async loops(company: CompanyContext) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const settings = (await client.query<{ agent: string; enabled: boolean; autonomy: string }>(`SELECT agent, enabled, autonomy FROM ai.agent_settings`)).rows;
      const schedules = (await client.query<{ agent: string; enabled: boolean; every_hours: number; run_as_name: string; last_run_at: Date | null; last_error: string | null }>(`SELECT * FROM agents.schedules`)).rows;
      const items = [...this.specs.values()]
        .sort((a, b) => AGENT_KEYS_ORDER.indexOf(a.agent) - AGENT_KEYS_ORDER.indexOf(b.agent))
        .map((spec) => {
          const row = settings.find((one) => one.agent === spec.agent);
          const schedule = schedules.find((one) => one.agent === spec.agent);
          return {
            agent: spec.agent,
            name: AGENTS[spec.agent].name,
            fields: spec.fields ?? [],
            max: spec.max,
            enabled: row?.enabled ?? null,
            autonomy: row?.autonomy ?? null,
            schedule: spec.schedulable
              ? { enabled: schedule?.enabled ?? false, everyHours: schedule?.every_hours ?? 24, runAs: schedule?.run_as_name || null, lastRunAt: schedule?.last_run_at?.toISOString() ?? null, lastError: schedule?.last_error ?? null }
              : null,
          };
        });
      return { items, stopped: await this.policies.stopped(client), canSchedule: can(company, 'agents:configure') && company.brandIds === null };
    });
  }

  /**
   * PUT /v1/agents/:agent/schedule { enabled, everyHours }: an agent's runs on a schedule
   * (agents:configure, company-wide). Runs are made for the person who switched it on. Audited.
   */
  async setSchedule(company: CompanyContext, agent: string, body: unknown) {
    const spec = this.spec(agent);
    if (!spec.schedulable) throw ApiError.notFound();
    if (!can(company, 'agents:configure') || company.brandIds !== null) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['enabled', 'everyHours']);
    const problems: { field: string; code: 'field_invalid' }[] = [];
    if (typeof input.enabled !== 'boolean') problems.push({ field: 'enabled', code: 'field_invalid' });
    if (input.everyHours !== undefined && !(typeof input.everyHours === 'number' && Number.isInteger(input.everyHours) && input.everyHours >= 6 && input.everyHours <= 168)) problems.push({ field: 'everyHours', code: 'field_invalid' });
    if (problems.length) throw ApiError.invalidFields(problems);
    await this.database.inTenant(company.tenantId, async (client) => {
      const before = (await client.query<{ enabled: boolean; every_hours: number }>(`SELECT enabled, every_hours FROM agents.schedules WHERE agent = $1 FOR UPDATE`, [spec.agent])).rows[0];
      const everyHours = (input.everyHours as number | undefined) ?? before?.every_hours ?? 24;
      await client.query(
        `INSERT INTO agents.schedules (tenant_id, agent, enabled, every_hours, run_as, run_as_name, last_error, updated_by_name, updated_at)
         VALUES (app.current_tenant_id(), $1, $2, $3, $4, $5, NULL, $5, now())
         ON CONFLICT (tenant_id, agent) DO UPDATE SET enabled = EXCLUDED.enabled, every_hours = EXCLUDED.every_hours,
           run_as = CASE WHEN EXCLUDED.enabled THEN EXCLUDED.run_as ELSE agents.schedules.run_as END,
           run_as_name = CASE WHEN EXCLUDED.enabled THEN EXCLUDED.run_as_name ELSE agents.schedules.run_as_name END,
           last_error = NULL, updated_by_name = EXCLUDED.updated_by_name, updated_at = now()`,
        [spec.agent, input.enabled, everyHours, company.userId, company.userName.slice(0, 200)],
      );
      await this.audit.record(client, {
        action: 'update',
        record: { type: 'agent_schedule', id: null, label: AGENTS[spec.agent].name },
        before: before ? { enabled: before.enabled, everyHours: before.every_hours } : { enabled: false },
        after: { enabled: input.enabled, everyHours },
      });
    });
    return this.loops(company);
  }

  /** The schedule loop: every due agent run of every company, one after the other. */
  async runDue(): Promise<number> {
    const { rows } = await this.database.pool.query<{ tenant_id: string; agent: string }>(`SELECT tenant_id, agent FROM agents.due_schedules()`);
    let ran = 0;
    for (const due of rows) {
      const spec = isAgentKey(due.agent) ? this.specs.get(due.agent) : undefined;
      if (!spec?.schedulable) continue;
      try {
        const found = await this.database.inTenant(due.tenant_id, async (client) => {
          // Taken first, so a slow run is never started twice.
          const row = (await client.query<{ run_as: string | null; run_as_name: string }>(`UPDATE agents.schedules SET last_run_at = now(), last_error = NULL WHERE agent = $1 RETURNING run_as, run_as_name`, [due.agent])).rows[0];
          if (!row?.run_as) return null;
          const member = (await client.query<{ role: RoleKey; language: Language | null }>(
            `SELECT m.role, u.preferred_language AS language FROM identity.memberships m JOIN identity.users u ON u.id = m.user_id WHERE m.user_id = $1`,
            [row.run_as],
          )).rows[0];
          if (!member || !permissionsOf(member.role).includes('agents:use')) {
            await client.query(`UPDATE agents.schedules SET enabled = false, last_error = 'agent_run_as_gone' WHERE agent = $1`, [due.agent]);
            return null;
          }
          const brandIds = BRAND_SCOPED_ROLES.includes(member.role) ? (await client.query<{ brand_id: string }>('SELECT brand_id FROM identity.membership_brands WHERE user_id = $1', [row.run_as])).rows.map((one) => one.brand_id) : null;
          const company: CompanyContext = { tenantId: due.tenant_id, role: member.role, userId: row.run_as, userName: row.run_as_name, permissions: permissionsOf(member.role), brandIds };
          return { company, language: member.language ?? 'en' };
        });
        if (!found) continue;
        const run = await this.run({ spec, company: found.company, language: found.language, params: spec.params({}), simulation: false, trigger: 'loop' });
        await this.database.inTenant(due.tenant_id, (client) => client.query(`UPDATE agents.schedules SET last_run_id = $2 WHERE agent = $1`, [due.agent, run.id]));
        ran += 1;
      } catch (error) {
        const code = error instanceof ApiError ? error.code : 'internal_error';
        await this.database.inTenant(due.tenant_id, (client) => client.query(`UPDATE agents.schedules SET last_error = $2 WHERE agent = $1`, [due.agent, code])).catch(() => undefined);
        if (!(error instanceof ApiError)) this.logger.warn(`Scheduled agent ${due.agent} failed: ${(error as Error).message.split('\n')[0]}`);
      }
    }
    return ran;
  }

  /**
   * POST /v1/agents/:agent/runs { params, simulation }: one run of the loop for the person. A
   * simulation only says what would happen (M29-09). The run's view comes back when it is done.
   */
  async start(company: CompanyContext, agent: string, body: unknown, language: Language, trigger: 'person' | 'loop' | 'simulation' = 'person', fromSimulation: string | null = null): Promise<LoopRunView> {
    const spec = this.spec(agent);
    const input = (body && typeof body === 'object' ? body : {}) as { params?: unknown; simulation?: unknown };
    if (input.simulation !== undefined && typeof input.simulation !== 'boolean') throw ApiError.invalidFields([{ field: 'simulation', code: 'field_invalid' }]);
    const params = spec.params(input.params ?? {});
    return this.run({ spec, company, language, params, simulation: input.simulation === true, trigger, fromSimulation });
  }

  async run(input: { spec: AgentSpec; company: CompanyContext; language: Language; params: Record<string, unknown>; simulation: boolean; trigger: 'person' | 'loop' | 'simulation'; fromSimulation?: string | null }): Promise<LoopRunView> {
    const { spec, company, language, params, simulation } = input;
    const agent = spec.agent;
    const goal = spec.goal(params).slice(0, 2000);
    const masked = (await this.agents.maskForStorage(company, { goal })).goal;
    const runId = await this.database.inTenant(company.tenantId, async (client) => {
      await this.agents.ensureUsable(client, agent);
      // The kill switch stops a real run before anything is planned (a simulation changes nothing).
      if (!simulation && (await this.policies.stopped(client))) throw new ApiError(409, 'agents_stopped');
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO ai.runs (agent, on_behalf_of, on_behalf_of_name, dry_run, input, purpose, mode, params, trigger, from_simulation)
         VALUES ($1, $2, $3, $4, $5, $6, 'loop', $7, $8, $9) RETURNING id`,
        [agent, company.userId, company.userName, simulation, masked, purposeTag(), JSON.stringify(maskPersonalData(params)), input.trigger, input.fromSimulation ?? null],
      );
      await this.audit.record(client, {
        action: 'create',
        record: { type: 'agent_run', id: rows[0]!.id, label: AGENTS[agent].name },
        after: { agent, simulation, trigger: input.trigger },
        actor: asAgent(AGENTS[agent].name, { id: company.userId, name: company.userName }),
      });
      return rows[0]!.id;
    });
    if (input.fromSimulation) await this.database.inTenant(company.tenantId, (client) => client.query(`UPDATE ai.runs SET real_run_id = $2 WHERE id = $1`, [input.fromSimulation, runId]));

    let seq = 0;
    try {
      const candidates = (await spec.candidates(company, params, language)).filter((candidate) => this.registry.get(candidate.tool));
      // M29-10: what the agent should know — memory, brand voice, goals, best content — as data;
      // what was used is kept on the run.
      const brandId = typeof params.brandId === 'string' && isUuid(params.brandId) ? params.brandId : null;
      const known = await this.memory.context(company, { query: [goal, ...candidates.map((candidate) => candidate.title)].join('\n'), brandId, language });
      const context = [...known.blocks, ...(spec.context ? await spec.context(company, params, goal) : [])];
      await this.database.inTenant(company.tenantId, (client) => client.query(`UPDATE ai.runs SET context = $2 WHERE id = $1`, [runId, JSON.stringify(known.used)]));

      // 1. The planner.
      const started = performance.now();
      const planned = await this.plan(company, spec, runId, candidates, context, goal, language);
      const steps = planned.steps.map((step) => ({ ...step, candidate: candidates.find((one) => one.key === step.key)! }));
      await this.agents.addStep(company.tenantId, runId, agent, ++seq, {
        kind: 'model',
        phase: 'plan',
        summary: planned.summary.slice(0, 500),
        output: { source: planned.source, steps: steps.map((step) => ({ key: step.key, tool: step.candidate.tool, why: step.why })) },
        outcome: planned.source === 'model' ? 'ok' : 'fallback',
        outcomeCode: planned.code ?? null,
        inputTokens: planned.usage?.inputTokens,
        outputTokens: planned.usage?.outputTokens,
        cost: planned.cost,
        durationMs: Math.round(performance.now() - started),
        flags: planned.flags,
      });
      const plan = { source: planned.source, summary: planned.summary, steps: steps.map((step) => ({ key: step.key, title: step.candidate.title, tool: step.candidate.tool, why: step.why })) };
      await this.database.inTenant(company.tenantId, (client) => client.query(`UPDATE ai.runs SET plan = $2 WHERE id = $1`, [runId, JSON.stringify(maskPersonalData(plan))]));

      // 2. The executor: each step through the checked tool call.
      // M29-01: a candidate's input may use an earlier step's output ({ $ref: "key.field" }); a
      // step that did not run (waiting, refused, simulated) gives nothing and the value is left out.
      const results: ToolResult[] = [];
      const outputs: Record<string, unknown> = {};
      for (const step of steps) {
        const result = await this.agents.callTool({ runId, seq: ++seq, agent, company, language, dryRun: simulation, name: step.candidate.tool, input: resolveRefs(step.candidate.input, outputs) as Record<string, unknown>, phase: 'execute', reason: step.why });
        if (result.outcome === 'executed') outputs[step.key] = result.output;
        results.push(result);
      }

      // 3. The reviewer.
      const reviewStarted = performance.now();
      const counts = countOutcomes(results);
      const verdict: 'ok' | 'attention' | 'nothing' = !results.length ? 'nothing' : counts.refused > 0 ? 'attention' : 'ok';
      const reviewed = await this.review(company, agent, runId, counts, simulation, language);
      const review = { verdict, summary: reviewed.summary, counts };
      await this.agents.addStep(company.tenantId, runId, agent, ++seq, {
        kind: 'model',
        phase: 'review',
        summary: reviewed.summary.slice(0, 500),
        output: review,
        outcome: reviewed.source === 'model' ? 'ok' : 'fallback',
        inputTokens: reviewed.usage?.inputTokens,
        outputTokens: reviewed.usage?.outputTokens,
        cost: reviewed.cost,
        durationMs: Math.round(performance.now() - reviewStarted),
      });
      await this.database.inTenant(company.tenantId, (client) =>
        client.query(`UPDATE ai.runs SET status = 'done', review = $2, answer = $3, finished_at = now() WHERE id = $1`, [runId, JSON.stringify(review), JSON.stringify({ summary: reviewed.summary, planSummary: planned.summary })]),
      );
    } catch (error) {
      const code = error instanceof ApiError ? error.code : 'internal_error';
      await this.database.inTenant(company.tenantId, (client) => client.query(`UPDATE ai.runs SET status = 'failed', outcome_code = $2, finished_at = now() WHERE id = $1`, [runId, code]));
      if (!(error instanceof ApiError)) this.logger.warn(`Agent loop ${agent} failed: ${(error as Error).message.split('\n')[0]}`);
      throw error;
    }
    return this.get(company, runId);
  }

  private async plan(company: CompanyContext, spec: AgentSpec, runId: string, candidates: Candidate[], context: ContextBlock[], goal: string, language: Language) {
    const shown: PlanCandidate[] = candidates.map((candidate) => ({ key: candidate.key, title: candidate.title, tool: candidate.tool, reason: candidate.reason }));
    const fallback = (code: ErrorCode | null) => {
      const answer = fakeAgentPlan({ candidates: shown, max: spec.max, language }) as { summary: string; steps: { key: string; why: string }[] };
      return { source: 'rules' as const, summary: answer.summary, steps: answer.steps, code, usage: undefined, cost: undefined, flags: undefined };
    };
    if (!candidates.length) return fallback(null);
    try {
      const answer = await this.gateway.complete({
        tenantId: company.tenantId,
        agent: spec.agent,
        purpose: 'agents.plan',
        system:
          `You are the ${AGENTS[spec.agent].name} of WHIN-MKT planning one run for a marketing team in India or the UAE. You are given candidate actions the system found in the company's own data, and what you should know about the company, as data. ` +
          `Pick at most ${spec.max} candidates by their "key" (never invent one), most useful first, and give one plain sentence why for each, using only the facts given. ${spec.instructions} ` +
          `Write for people in ${LANGUAGE_NAMES[language]}. Answer with one JSON object: {"summary":"...","steps":[{"key":"...","why":"..."}],"confidence":0.7}.`,
        messages: [{ role: 'user', content: `Plan this run: ${goal}` }],
        data: [{ label: 'candidates', text: JSON.stringify(shown) }, ...context],
        knownNames: [company.userName],
        json: true,
        schema: PLAN_SCHEMA,
        validate: isPlan,
        maxTokens: 2000,
        runId,
        meta: { candidates: shown, max: spec.max, language, agent: spec.agent },
      });
      const read = readPlan(answer.json, candidates, spec.max);
      if (!read) return fallback('ai_invalid_output');
      return { source: 'model' as const, summary: read.summary, steps: read.steps, code: null, usage: answer.usage, cost: answer.cost, flags: answer.flags };
    } catch (error) {
      // No model (budget, region, provider down): the code's own order, said so on the plan.
      if (error instanceof ApiError) return fallback(error.code);
      throw error;
    }
  }

  private async review(company: CompanyContext, agent: AgentKey, runId: string, counts: ReviewCounts, simulation: boolean, language: Language) {
    try {
      const answer = await this.gateway.complete({
        tenantId: company.tenantId,
        agent,
        purpose: 'agents.review',
        system: `You are the reviewer of an agent run in WHIN-MKT. In 1–2 plain sentences in ${LANGUAGE_NAMES[language]}, say what the run did, using only the counts given. ${simulation ? 'It was a simulation: say that nothing was sent, spent or changed.' : ''} Answer with one JSON object: {"summary":"..."}.`,
        messages: [{ role: 'user', content: 'Review the run.' }],
        data: [{ label: 'counts', text: JSON.stringify(counts) }],
        json: true,
        schema: REVIEW_SCHEMA,
        validate: (value) => typeof (value as { summary?: unknown } | null)?.summary === 'string',
        maxTokens: 600,
        runId,
        meta: { counts, simulation, language, agent },
      });
      return { source: 'model' as const, summary: String((answer.json as { summary: string }).summary).slice(0, 1000), usage: answer.usage, cost: answer.cost };
    } catch (error) {
      if (error instanceof ApiError) return { source: 'rules' as const, summary: reviewText(counts, simulation, language), usage: undefined, cost: undefined };
      throw error;
    }
  }

  // ------------------------------------------------------------------ reading runs

  /** Loop runs a person may see: their own; everyone's for agents:configure (company-wide). */
  private visible(company: CompanyContext, first: number) {
    const seesOthers = can(company, 'agents:configure') && company.brandIds === null;
    return { sql: `mode = 'loop' AND (on_behalf_of = $${first} OR $${first + 1}::boolean)`, params: [company.userId, seesOthers] };
  }

  /** GET /v1/agents/runs?agent=: the latest 30 loop runs (without their steps). */
  async list(company: CompanyContext, query: Record<string, unknown>) {
    const agent = typeof query.agent === 'string' && isAgentKey(query.agent) ? query.agent : null;
    const filter = this.visible(company, 1);
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query(`SELECT * FROM ai.runs WHERE ${filter.sql} AND ($3::text IS NULL OR agent = $3) ORDER BY started_at DESC LIMIT 30`, [...filter.params, agent]);
      return { items: rows.map((row) => ({ ...runOf(row, [], company), steps: undefined })), agents: this.agentsWithLoops() };
    });
  }

  async get(company: CompanyContext, runId: string): Promise<LoopRunView> {
    if (!isUuid(runId)) throw ApiError.notFound();
    const filter = this.visible(company, 2);
    return this.database.inTenant(company.tenantId, async (client) => {
      const run = (await client.query(`SELECT * FROM ai.runs WHERE id = $1 AND ${filter.sql}`, [runId, ...filter.params])).rows[0];
      if (!run) throw ApiError.notFound();
      const steps = (await client.query(`SELECT * FROM ai.run_steps WHERE run_id = $1 ORDER BY seq`, [runId])).rows;
      return runOf(run, steps, company, (name) => Boolean(this.registry.get(name)?.undo), (name) => {
        const tool = this.registry.get(name);
        return tool ? actionTypeOf(tool) : null;
      });
    });
  }

  /** POST /v1/agents/runs/:id/run-for-real: a simulation made again for real, from fresh data (M29-09). */
  async runForReal(company: CompanyContext, runId: string, language: Language): Promise<LoopRunView> {
    const run = await this.get(company, runId);
    if (!run.simulation) throw new ApiError(409, 'agent_run_not_simulation');
    if (run.realRunId) throw new ApiError(409, 'agent_run_not_simulation');
    const spec = this.spec(run.agent);
    // The parameters as they were checked; read again so nothing unchecked slips in.
    const params = spec.params(run.params ?? {});
    return this.run({ spec, company, language, params, simulation: false, trigger: 'simulation', fromSimulation: run.id });
  }

  // ------------------------------------------------------------------ undo

  /**
   * POST /v1/agents/runs/:id/steps/:seq/undo: undoes a step that ran (executed or approved) when
   * its tool can be undone. The person who ran it (agents:use) or agents:configure, holding the
   * tool's permission; once. Audited as the person.
   */
  async undo(company: CompanyContext, runId: string, seqText: string): Promise<LoopRunView> {
    const seq = Number(seqText);
    if (!isUuid(runId) || !Number.isInteger(seq) || seq < 1) throw ApiError.notFound();
    const run = await this.get(company, runId);
    const step = run.steps.find((one) => one.seq === seq);
    if (!step || step.kind !== 'tool' || !step.tool) throw ApiError.notFound();
    const tool = this.registry.get(step.tool);
    if (!tool?.undo || !step.undoable) throw new ApiError(409, 'agent_step_not_undoable');
    if (!company.permissions.includes(tool.permission)) throw ApiError.forbidden();
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = (
        await client.query<{ id: string; undo_data: unknown; undone_at: Date | null; outcome: string }>(`SELECT id, undo_data, undone_at, outcome FROM ai.run_steps WHERE run_id = $1 AND seq = $2 FOR UPDATE`, [runId, seq])
      ).rows[0];
      if (!row || row.undone_at || !['executed', 'approved'].includes(row.outcome) || row.undo_data === null) throw new ApiError(409, 'agent_step_not_undoable');
      // The undo runs with the person's own permissions (minus what the agent role may never use).
      const acting: CompanyContext = { ...company, permissions: company.permissions.filter((permission) => permission !== 'scores:view' || roleHas(AGENT_ROLE, permission)) };
      const result = await tool.undo!({ company: acting, agent: run.agent as AgentKey, language: 'en', runId, client }, row.undo_data);
      await client.query(`UPDATE ai.run_steps SET undone_at = now(), undone_by = $2, undone_by_name = $3 WHERE id = $1`, [row.id, company.userId, company.userName.slice(0, 200)]);
      await this.audit.record(client, { action: 'undo', record: { type: 'agent_step', id: row.id, label: `${AGENTS[run.agent as AgentKey]?.name ?? run.agent}: ${tool.name}` }, after: { tool: tool.name, run: runId, seq, result: JSON.stringify(maskPersonalData(result ?? null)).slice(0, 500) } });
    });
    return this.get(company, runId);
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function runOf(run: any, steps: any[], company: CompanyContext, undoable: (tool: string) => boolean = () => false, actionType: (tool: string) => string | null = () => null): LoopRunView {
  const mine = run.on_behalf_of === company.userId;
  return {
    id: run.id,
    agent: run.agent,
    agentName: AGENTS[run.agent as AgentKey]?.name ?? run.agent,
    simulation: run.dry_run,
    status: run.status,
    outcomeCode: run.outcome_code,
    goal: run.input,
    trigger: run.trigger ?? 'person',
    params: run.params,
    plan: run.plan,
    review: run.review,
    answer: run.answer,
    onBehalfOf: run.on_behalf_of_name,
    startedAt: run.started_at.toISOString(),
    finishedAt: run.finished_at?.toISOString() ?? null,
    realRunId: run.real_run_id ?? null,
    fromSimulation: run.from_simulation ?? null,
    canRunForReal: run.dry_run && run.status === 'done' && !run.real_run_id && mine && can(company, 'agents:use'),
    context: run.context ?? null,
    steps: steps.map((step) => ({
      seq: step.seq,
      phase: step.phase,
      kind: step.kind,
      tool: step.tool,
      toolKind: step.tool_kind,
      actionType: step.policy?.actionType ?? (step.tool ? actionType(step.tool) : null),
      summary: step.summary,
      reason: step.reason,
      input: step.input,
      output: step.output,
      outcome: step.outcome,
      outcomeCode: step.outcome_code,
      policy: step.policy,
      inboxRequestId: step.inbox_request_id,
      approvedBy: step.approved_by_name ?? null,
      approvedAt: step.approved_at?.toISOString() ?? null,
      undoable: Boolean(step.tool && undoable(step.tool) && ['executed', 'approved'].includes(step.outcome) && step.undo_data !== null && !step.undone_at && (mine || (can(company, 'agents:configure') && company.brandIds === null))),
      undoneAt: step.undone_at?.toISOString() ?? null,
      undoneBy: step.undone_by_name ?? null,
      cost: step.cost,
    })),
  };
}
