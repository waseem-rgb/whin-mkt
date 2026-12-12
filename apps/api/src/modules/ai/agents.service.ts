// M02-04: the agent runtime. A run is a loop of model ↔ tools (at most MAX_STEPS model turns and
// MAX_RUN_TOKENS tokens) where the model may only call registered tools. Every tool call is checked
// in code (tool-registry.ts), logged as a step (inputs and outputs with personal data masked) and,
// when it runs, written to the audit log as the agent acting for the person. Write tools obey the
// agent's autonomy: "Suggest only" proposes, "Act with approval" raises an Inbox request whose
// approval runs the tool, "Act within limits" runs it within the daily caps. A dry run never
// changes anything: write tools only say what they would do.
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import type { ErrorCode, Language } from '../../errors/messages.js';
import { asAgent, AuditService } from '../audit/audit.service.js';
import { compareAmounts, isAmount } from '../identity/decimal-amount.js';
import { AGENT_ROLE, BRAND_SCOPED_ROLES, type Permission, permissionsOf, roleHas } from '../identity/permissions.js';
import type { RoleKey } from '../identity/roles.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import type { Decider, RequestForType, RequestTypeDefinition } from '../inbox/inbox-types.js';
import { InboxService } from '../inbox/inbox.service.js';
import { hasScoreRule } from '../segments/segment-rules.js';
import { AiGateway } from './ai-gateway.js';
import { type AgentSettings, AiSettingsService } from './ai-settings.service.js';
import { type AgentKey, AGENTS, ASSISTANT, isAgentKey } from './agents.js';
import { frame } from './injection.js';
import type { AiMessage } from './providers.js';
import { type AiFeature, countUse, purposeTag } from './ai-scope.js';
import { hasName, maskNames, maskPersonalData, namesIn } from './redaction.js';
import { type AgentTool, schemaIssues, ToolRegistry, type ToolUsage } from './tool-registry.js';
import type { PolicyAnswer } from './action-policy.js';
import { PolicyService } from './policy.service.js';

export const MAX_STEPS = 6;
export const MAX_RUN_TOKENS = 30_000;
export const AGENT_ACTION_TYPE = 'agent.action';

/** Permissions a tool never gets from the person unless the AI agent role holds them too (WD-222). */
const AGENT_WITHHELD: readonly Permission[] = ['scores:view'];

const LANGUAGE_NAMES: Record<Language, string> = { en: 'English', ar: 'Arabic', hi: 'Hindi' };

/** What the model answers on each turn. */
const STEP_SCHEMA = {
  type: 'object',
  properties: {
    action: { enum: ['tool', 'final'] },
    tool: { type: 'string', description: 'The tool name, when action is "tool".' },
    input: { type: 'object', description: 'The tool input, when action is "tool".' },
    answer: { type: 'object', description: 'The final answer, when action is "final": { "summary": "..." } and anything else useful.' },
  },
  required: ['action'],
};

type StepAnswer = { action: 'tool'; tool: string; input?: Record<string, unknown> } | { action: 'final'; answer?: Record<string, unknown> };

const isStepAnswer = (value: unknown): value is StepAnswer => {
  const record = value as Record<string, unknown> | null;
  if (!record || typeof record !== 'object') return false;
  if (record.action === 'final') return record.answer === undefined || (typeof record.answer === 'object' && record.answer !== null);
  return record.action === 'tool' && typeof record.tool === 'string' && (record.input === undefined || (typeof record.input === 'object' && record.input !== null && !Array.isArray(record.input)));
};

export type ToolOutcome = 'executed' | 'dry_run' | 'suggested' | 'approval_requested' | 'approved' | 'rejected' | 'refused';
export type ToolResult = { outcome: ToolOutcome; code?: ErrorCode; output?: unknown; inboxRequestId?: string; policy?: PolicyAnswer };

export type RunInput = {
  agent: string;
  /** The person the agent works for: their company and permissions. */
  company: CompanyContext;
  input: string;
  dryRun: boolean;
  language?: Language;
  /** M01-07: only these of the agent's tools (e.g. the Audience agent's draft: segments.draft). */
  tools?: string[];
  /** M01-07: instructions for this kind of run, after the agent's own (e.g. the final answer's shape). */
  instructions?: string;
  /**
   * M02 system test (CW-5): reference text for this run (brand voice, product list). Framed as data
   * in the first message (never in the instructions) and redacted like any message.
   */
  context?: { label: string; text: string }[];
  /** CW-9: each tool call's exact (unmasked) input and result, in memory only, for the caller. */
  onToolResult?: (name: string, input: Record<string, unknown>, result: ToolResult) => void;
};

export type RunStepView = {
  seq: number;
  kind: 'model' | 'tool';
  tool: string | null;
  toolKind: 'read' | 'write' | null;
  summary: string | null;
  /** CW-1: "instruction_like" when the data the model saw looked like it talks to the model. */
  flags: string[];
  input: unknown;
  output: unknown;
  outcome: string;
  outcomeCode: string | null;
  inputTokens: number;
  outputTokens: number;
  cost: string;
  durationMs: number;
  inboxRequestId: string | null;
};

export type RunView = {
  id: string;
  agent: string;
  dryRun: boolean;
  status: 'running' | 'done' | 'failed' | 'stopped';
  outcomeCode: string | null;
  answer: unknown;
  input: string;
  onBehalfOf: string;
  inputTokens: number;
  outputTokens: number;
  cost: string;
  startedAt: string;
  finishedAt: string | null;
  steps: RunStepView[];
};

@Injectable()
export class AgentsService implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AiGateway) private readonly gateway: AiGateway,
    @Inject(AiSettingsService) private readonly settings: AiSettingsService,
    @Inject(ToolRegistry) private readonly registry: ToolRegistry,
    @Inject(InboxService) private readonly inbox: InboxService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(PolicyService) private readonly policies: PolicyService,
  ) {}

  onModuleInit(): void {
    this.inbox.registerType(AGENT_ACTION_TYPE, this.actionType());
  }

  /**
   * M05 system test (WD-36): text a person typed for an agent, masked exactly as the run log keeps
   * it (emails, phone numbers, contact names and the person's own name), for storing next to what
   * the agent made (e.g. an AI draft's brief).
   */
  async maskForStorage<T extends Record<string, string>>(company: CompanyContext, fields: T): Promise<T> {
    const names = [company.userName, ...(await this.database.inTenant(company.tenantId, (client) => contactNamesIn(client, Object.values(fields).join('\n'))))];
    return Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, value ? maskNames(maskPersonalData(value) as string, names) : value])) as T;
  }

  // ------------------------------------------------------------ the run loop

  async run(input: RunInput): Promise<RunView> {
    if (!isAgentKey(input.agent)) throw ApiError.notFound();
    const agent = input.agent;
    const profile = AGENTS[agent];
    if (!profile.runnable) throw new ApiError(409, 'agent_not_runnable');
    const text = input.input.trim();
    if (!text || text.length > 2000) throw ApiError.invalidFields([{ field: 'input', code: 'field_invalid' }]);
    const language = input.language ?? 'en';
    const { company } = input;

    // CW-4: the staff member's own name and the contact names typed in the request are redacted
    // from the first step on (later steps add the names tools return).
    const knownNames: string[] = [company.userName];
    const runId = await this.database.inTenant(company.tenantId, async (client) => {
      await this.ensureUsable(client, agent);
      knownNames.push(...(await contactNamesIn(client, [text, ...(input.context ?? []).map((block) => block.text)].join('\n'))));
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO ai.runs (agent, on_behalf_of, on_behalf_of_name, dry_run, input, purpose) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [agent, company.userId, company.userName, input.dryRun, maskNames(maskPersonalData(text) as string, knownNames), purposeTag()],
      );
      return rows[0]!.id;
    });

    const tools = this.registry.forAgent(agent).filter((tool) => !input.tools || input.tools.includes(tool.name));
    const toolContext = { company, agent, language, runId };
    const details = await Promise.all(tools.map((tool) => (tool.describe ? tool.describe(toolContext) : Promise.resolve(''))));
    const system = [
      profile.system.replace('{language}', LANGUAGE_NAMES[language]),
      input.instructions ?? '',
      'You work in steps. On each turn answer with one JSON object: either {"action":"tool","tool":"<name>","input":{...}} to call one tool, or {"action":"final","answer":{"summary":"..."}} when you are done.',
      'Tools you may call (nothing else can change anything):',
      ...tools.map((tool, index) => `- ${tool.name} (${tool.kind}): ${tool.description} Input JSON Schema: ${JSON.stringify(tool.inputSchema)}${details[index] ? `\n${details[index]}` : ''}`),
      input.dryRun ? 'This is a dry run: tools that change things only report what they would do.' : '',
    ]
      .filter(Boolean)
      .join('\n');
    const context = (input.context ?? []).map((block) => `\n\n${frame(block.label, block.text)}`).join('');
    const messages: AiMessage[] = [{ role: 'user', content: `The request of ${company.userName}:\n${frame('request', text)}${context}` }];
    let seq = 0;
    let tokens = 0;

    try {
      for (let step = 1; step <= MAX_STEPS; step += 1) {
        if (tokens >= MAX_RUN_TOKENS) return await this.finish(company.tenantId, runId, 'stopped', 'agent_token_limit', null);
        const started = performance.now();
        // M02 live eval: on the last turn the model is told to answer (no more tool calls).
        const last = messages.at(-1)!;
        if (step === MAX_STEPS && step > 1 && last.role === 'user') last.content += '\n\nThis is your last turn: no more tool calls. Answer now with {"action":"final","answer":{...}} from what you found.';
        const answer = await this.gateway.complete({
          tenantId: company.tenantId,
          agent,
          purpose: 'agent.step',
          system,
          messages,
          knownNames,
          json: true,
          schema: STEP_SCHEMA,
          validate: isStepAnswer,
          maxTokens: AGENTS[agent].maxStepTokens ?? 1500,
          runId,
          meta: { tools: tools.map((tool) => tool.name), step, agent },
        });
        tokens += answer.usage.inputTokens + answer.usage.outputTokens;
        const decided = answer.json as StepAnswer;
        await this.addStep(company.tenantId, runId, agent, ++seq, {
          kind: 'model',
          summary: decided.action === 'tool' ? `Asked for ${decided.tool.slice(0, 80)}` : 'Final answer',
          outcome: 'ok',
          inputTokens: answer.usage.inputTokens,
          outputTokens: answer.usage.outputTokens,
          cost: answer.cost,
          durationMs: Math.round(performance.now() - started),
          flags: answer.flags,
        });
        if (decided.action === 'final') return await this.finish(company.tenantId, runId, 'done', null, decided.answer ?? {});
        if (step === MAX_STEPS) break;
        messages.push({ role: 'assistant', content: JSON.stringify(decided) });
        const result = await this.callTool({ runId, seq: ++seq, agent, company, language, dryRun: input.dryRun, name: decided.tool, input: decided.input ?? {}, only: input.tools });
        input.onToolResult?.(decided.tool, decided.input ?? {}, result);
        namesIn(result.output, knownNames);
        messages.push({
          role: 'user',
          content: `Result of ${decided.tool.slice(0, 80)}: ${result.outcome}${result.code ? ` (${result.code})` : ''}\n${frame('tool_result', JSON.stringify(result.output ?? null))}`,
        });
      }
      return await this.finish(company.tenantId, runId, 'stopped', 'agent_step_limit', null);
    } catch (error) {
      const code = error instanceof ApiError ? error.code : 'internal_error';
      await this.finish(company.tenantId, runId, 'failed', code, null);
      throw error;
    }
  }

  // ------------------------------------------------------------ one tool call, checked in code

  async callTool(call: { runId: string; seq: number; agent: AgentKey; company: CompanyContext; language: Language; dryRun: boolean; name: string; input: Record<string, unknown>; only?: string[]; phase?: 'execute'; reason?: string }): Promise<ToolResult> {
    const started = performance.now();
    const tool = this.registry.get(call.name);
    const log = (result: ToolResult, usage: ToolUsage = {}, client?: pg.PoolClient) =>
      this.addStep(
        call.company.tenantId,
        call.runId,
        call.agent,
        call.seq,
        {
          kind: 'tool',
          tool: call.name.slice(0, 80),
          toolKind: tool?.kind ?? null,
          input: maskPersonalData(call.input),
          output: maskPersonalData(result.output ?? null),
          outcome: result.outcome,
          outcomeCode: result.code ?? null,
          sends: result.outcome === 'executed' ? (usage.sends ?? 0) : 0,
          spend: result.outcome === 'executed' ? (usage.spend ?? '0') : '0',
          durationMs: Math.round(performance.now() - started),
          inboxRequestId: result.inboxRequestId ?? null,
          policy: result.policy ?? null,
          phase: call.phase ?? null,
          reason: call.reason ?? null,
        },
        client,
      ).then(() => result);
    const refuse = (code: ErrorCode, output?: unknown) => log({ outcome: 'refused', code, output });

    if (!tool) return refuse('tool_not_registered');
    if (!tool.agentScope.includes(call.agent) || (call.only && !call.only.includes(tool.name))) return refuse('tool_not_allowed');
    // The person's own permission AND the AI agent role (R-ROLE-1, AI-1).
    if (!call.company.permissions.includes(tool.permission) || !roleHas(AGENT_ROLE, tool.permission)) return refuse('tool_forbidden');
    // M01-07: the model gets each problem's path, what was expected and what it sent, to correct itself.
    const problems = schemaIssues(tool.inputSchema, call.input);
    if (problems.length) return refuse('tool_input_invalid', { fields: problems.slice(0, 10).map((problem) => problem.path), problems: problems.slice(0, 10) });
    // WD-222: a segment `score` rule needs scores:view, which the AI agent role never has; refused
    // before anything runs or waits in the Inbox (a segment built on scores is refused when it runs).
    if (!roleHas(AGENT_ROLE, 'scores:view') && (hasScoreRule(call.input) || hasScoreRule(call.input.rules))) return refuse('tool_forbidden', { code: 'segment_score_forbidden' });
    const usage = (await tool.usage?.(call.input, { company: call.company, agent: call.agent, language: call.language, runId: call.runId })) ?? {};
    if (!usageWithin(usage, tool.limits)) return refuse('tool_limit_exceeded', { asked: usage, limit: tool.limits });

    if (tool.kind === 'read') {
      const output = await this.executeOrRefuse(tool, call, call.company);
      if (output.refused) return refuse(output.refused.code, output.refused.output);
      return log({ outcome: 'executed', output: output.value });
    }

    // Write tools: daily caps, then the policy engine (M29-07: the company's policy per action type
    // and spend, the kill switch, the approval limits and the agent's autonomy; the strictest wins).
    // CW-2: the agent's settings row is locked for the check, and a step that runs now is reserved
    // (counted) in the same transaction, so parallel runs cannot both fit under a cap.
    return this.database.inTenant(call.company.tenantId, async (client) => {
      const settings = await this.lockAgent(client, call.agent);
      if (!settings.enabled) return log({ outcome: 'refused', code: 'agent_off' }, usage, client);
      const facts = await this.settings.companyFacts(client, call.company.tenantId);
      const today = await todayUsage(client, call.agent, facts.timeZone);
      const capped =
        today.actions + 1 > settings.dailyActions ||
        today.sends + (usage.sends ?? 0) > settings.dailySends ||
        compareAmounts(addAmounts(today.spend, usage.spend ?? '0'), settings.dailySpend) > 0;
      if (capped) return log({ outcome: 'refused', code: 'agent_daily_cap', output: { today, caps: { actions: settings.dailyActions, sends: settings.dailySends, spend: settings.dailySpend } } }, usage, client);
      // M17-04 (WD-224): an outside assistant never sends or spends on its own: such a tool always
      // waits for approval, whatever the autonomy says.
      const mustAsk = call.agent === ASSISTANT && (Boolean(usage.sends) || compareAmounts(usage.spend ?? '0', '0') > 0 || tool.limits?.sends !== undefined || tool.limits?.spend !== undefined);
      const policy = await this.policies.evaluate(client, { tool, usage, autonomy: settings.autonomy, role: call.company.role, assistantMustAsk: mustAsk });
      if (policy.decision === 'never') return log({ outcome: 'refused', code: policy.reasons.includes('agents_stopped') ? 'agents_stopped' : 'agent_policy_never', policy }, usage, client);
      const proposal = { tool: tool.name, input: maskPersonalData(call.input), wouldDo: tool.preview?.(call.input) ?? null };
      if (policy.decision === 'suggest') return log({ outcome: 'suggested', output: proposal, policy }, usage, client);
      // M29-09: a dry run says what it would do and what the policy would answer; nothing else.
      if (call.dryRun) return log({ outcome: 'dry_run', output: { ...proposal, autonomy: settings.autonomy, decision: policy.decision, reasons: policy.reasons, sends: usage.sends ?? 0, spend: usage.spend ?? '0' }, policy }, usage, client);
      if (policy.decision === 'ask') {
        const stepId = await this.insertPendingStep(client, call, tool, policy);
        const requestId = await this.inbox.raise(client, {
          type: AGENT_ACTION_TYPE,
          title: `${AGENTS[call.agent].name}: ${tool.name}`.slice(0, 200),
          record: { type: 'agent_action', id: stepId, label: tool.name },
          requestedBy: { type: 'agent', agentName: AGENTS[call.agent].name, onBehalfOf: { id: call.company.userId, name: call.company.userName } },
          after: { tool: tool.name, input: JSON.stringify(maskPersonalData(call.input)).slice(0, 2000) },
          reasons: [{ code: 'agent_action_needs_approval' }, ...policy.reasons.filter((reason) => reason !== 'autonomy_approve').map((code) => ({ code: `agent_${code}` }))],
          audienceSize: usage.sends ?? null,
          spend: usage.spend ?? null,
        });
        await client.query(`UPDATE ai.run_steps SET inbox_request_id = $2, output = $3, duration_ms = $4 WHERE id = $1`, [
          stepId,
          requestId,
          JSON.stringify(proposal),
          Math.round(performance.now() - started),
        ]);
        await this.audit.record(client, {
          action: 'create',
          record: { type: 'agent_action', id: stepId, label: tool.name },
          after: { tool: tool.name, outcome: 'approval_requested', policy: policy.reasons.join(', ') },
          actor: asAgent(AGENTS[call.agent].name, { id: call.company.userId, name: call.company.userName }),
        });
        return { outcome: 'approval_requested' as const, inboxRequestId: requestId, output: proposal, policy };
      }
      // "Act within limits": reserve the step (it counts against today's caps from now on).
      await this.addStep(call.company.tenantId, call.runId, call.agent, call.seq, { kind: 'tool', tool: tool.name, toolKind: tool.kind, input: maskPersonalData(call.input), outcome: 'running', sends: usage.sends ?? 0, spend: usage.spend ?? '0', durationMs: 0, policy, phase: call.phase ?? null, reason: call.reason ?? null }, client);
      return null;
    }).then(async (result) => {
      if (result) return result;
      // "Act within limits": run it now, then settle the reserved step.
      const output = await this.executeOrRefuse(tool, call, call.company).catch(async (error: unknown) => {
        await this.settleStep(call.company.tenantId, call.runId, call.seq, { outcome: 'refused', code: 'internal_error', output: null, usage: {}, started });
        throw error;
      });
      const settled: ToolResult = output.refused ? { outcome: 'refused', code: output.refused.code, output: output.refused.output } : { outcome: 'executed', output: output.value };
      const undoData = settled.outcome === 'executed' && tool.undo ? (tool.undoData?.(call.input, output.value) ?? output.value ?? null) : null;
      await this.settleStep(call.company.tenantId, call.runId, call.seq, { outcome: settled.outcome, code: settled.code ?? null, output: settled.output ?? null, usage: settled.outcome === 'executed' ? usage : {}, started, undoData });
      return settled;
    });
  }

  /**
   * M17-04: one tool call from an outside assistant (the MCP server) for the person: a run of its
   * own (visible in the run log) with one tool step, checked exactly as an agent's call
   * (callTool: the person's permission and the agent role, schema, limits, caps, autonomy, audit).
   * `only` limits it to the tools the person's token may use.
   */
  async assistantCall(company: CompanyContext, language: Language, name: string, input: Record<string, unknown>, only: string[]): Promise<ToolResult & { runId: string }> {
    const runId = await this.database.inTenant(company.tenantId, async (client) => {
      await this.ensureUsable(client, ASSISTANT);
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO ai.runs (agent, on_behalf_of, on_behalf_of_name, dry_run, input, purpose) VALUES ($1, $2, $3, false, $4, $5) RETURNING id`,
        [ASSISTANT, company.userId, company.userName, `Tool call: ${name.slice(0, 80)}`, purposeTag()],
      );
      return rows[0]!.id;
    });
    try {
      const result = await this.callTool({ runId, seq: 1, agent: ASSISTANT, company, language, dryRun: false, name, input, only });
      await this.database.inTenant(company.tenantId, (client) =>
        client.query(`UPDATE ai.runs SET status = 'done', outcome_code = $2, answer = $3, finished_at = now() WHERE id = $1`, [runId, result.code ?? null, JSON.stringify({ outcome: result.outcome })]),
      );
      return { ...result, runId };
    } catch (error) {
      const code = error instanceof ApiError ? error.code : 'internal_error';
      await this.database.inTenant(company.tenantId, (client) => client.query(`UPDATE ai.runs SET status = 'failed', outcome_code = $2, finished_at = now() WHERE id = $1`, [runId, code]));
      throw error;
    }
  }

  private async settleStep(tenantId: string, runId: string, seq: number, step: { outcome: ToolOutcome; code?: string | null; output: unknown; usage: ToolUsage; started: number; undoData?: unknown }): Promise<void> {
    await this.database.inTenant(tenantId, (client) =>
      client.query(`UPDATE ai.run_steps SET outcome = $3, outcome_code = $4, output = $5, sends = $6, spend = $7, duration_ms = $8, undo_data = $9 WHERE run_id = $1 AND seq = $2`, [
        runId,
        seq,
        step.outcome,
        step.code ?? null,
        JSON.stringify(maskPersonalData(step.output ?? null)),
        step.usage.sends ?? 0,
        step.usage.spend ?? '0',
        Math.round(performance.now() - step.started),
        step.undoData === undefined || step.undoData === null ? null : JSON.stringify(step.undoData),
      ]),
    );
  }

  /** The agent's settings, with its row (and, when it has none yet, the agent itself) locked until commit. */
  private async lockAgent(client: pg.PoolClient, agent: AgentKey): Promise<AgentSettings> {
    await client.query(`SELECT pg_advisory_xact_lock(hashtext(app.current_tenant_id()::text || ':agent:' || $1))`, [agent]);
    await client.query('SELECT 1 FROM ai.agent_settings WHERE agent = $1 FOR UPDATE', [agent]);
    return this.settings.agent(client, agent);
  }

  /** The agent must be switched on (409 agent_off). Every AI feature checks this before any model call. */
  async ensureUsable(client: pg.PoolClient, agent: AgentKey): Promise<AgentSettings> {
    const settings = await this.settings.agent(client, agent);
    if (!settings.enabled) throw new ApiError(409, 'agent_off');
    return settings;
  }

  /**
   * MF-2: the one gate for every AI feature that calls the gateway for an agent (tag chip, segment
   * draft, brand voice preview, copilot): the agent is switched on, and the person is within the
   * feature's per-person limit. Autonomy and the daily caps govern write tools only; these features
   * only read and suggest, which every autonomy allows. The monthly budget is checked (and
   * reserved) by the gateway on each call.
   */
  async ensureFeature(company: CompanyContext, agent: AgentKey, feature: AiFeature, uses = 1): Promise<void> {
    await this.database.inTenant(company.tenantId, (client) => this.ensureUsable(client, agent));
    await countUse(this.database.pool, company, feature, feature === 'copilot' ? 'copilot_rate_limited' : 'ai_rate_limited', uses);
  }

  /**
   * M05-05: a feature whose result the service saves itself after the run (the Content agent's
   * draft, saved as a Draft for review) counts as one write action of the agent. Before any model
   * call: is there room for `count` more actions today (409 agent_daily_cap)?
   */
  async ensureDailyRoom(company: CompanyContext, agent: AgentKey, count = 1): Promise<void> {
    await this.database.inTenant(company.tenantId, async (client) => {
      const settings = await this.ensureUsable(client, agent);
      const facts = await this.settings.companyFacts(client, company.tenantId);
      const today = await todayUsage(client, agent, facts.timeZone);
      if (today.actions + count > settings.dailyActions) throw new ApiError(409, 'agent_daily_cap');
    });
  }

  /**
   * M05-05: reserves one write action on the run (a "running" step named `tool`, checked against
   * the agent's on/off and daily action cap under the agent's lock, like "Act within limits"). The
   * caller then settles it with settleAction (executed or refused).
   */
  async reserveAction(company: CompanyContext, agent: AgentKey, runId: string, tool: string, input: Record<string, unknown>): Promise<number> {
    return this.database.inTenant(company.tenantId, async (client) => {
      const settings = await this.lockAgent(client, agent);
      if (!settings.enabled) throw new ApiError(409, 'agent_off');
      // M29-07: a draft saved by the feature itself is a "draft" action: the kill switch and a
      // "never" policy stop it (the draft itself is what a person then reviews).
      if (await this.policies.stopped(client)) throw new ApiError(409, 'agents_stopped');
      if ((await this.policies.policy(client, 'draft')).decision === 'never') throw new ApiError(409, 'agent_policy_never');
      const facts = await this.settings.companyFacts(client, company.tenantId);
      const today = await todayUsage(client, agent, facts.timeZone);
      if (today.actions + 1 > settings.dailyActions) throw new ApiError(409, 'agent_daily_cap');
      const { rows } = await client.query<{ seq: number }>('SELECT coalesce(max(seq), 0)::int + 1 AS seq FROM ai.run_steps WHERE run_id = $1', [runId]);
      const seq = rows[0]!.seq;
      await this.addStep(company.tenantId, runId, agent, seq, { kind: 'tool', tool, toolKind: 'write', input: maskPersonalData(input), outcome: 'running', durationMs: 0 }, client);
      return seq;
    });
  }

  async settleAction(company: CompanyContext, runId: string, seq: number, result: { executed: boolean; code?: string | null; output?: unknown; started: number }): Promise<void> {
    await this.settleStep(company.tenantId, runId, seq, { outcome: result.executed ? 'executed' : 'refused', code: result.code ?? null, output: result.output ?? null, usage: {}, started: result.started });
    if (result.executed) {
      await this.database.inTenant(company.tenantId, (client) => client.query(`UPDATE ai.runs SET answer = coalesce(answer, '{}'::jsonb) || $2::jsonb WHERE id = $1`, [runId, JSON.stringify({ saved: maskPersonalData(result.output ?? null) })]));
    }
  }

  /**
   * Live Cerebras check (M02 wave A): a tool's own validation (e.g. segment rules) can refuse input
   * that passed the registry's broad schema. That is the model's mistake, not a failed run: hand
   * the reason back as a refused step so the model can correct itself within the step limit.
   * Server errors (5xx, anything that is not an ApiError) still fail the run.
   */
  private async executeOrRefuse(
    tool: AgentTool,
    call: { runId: string | null; agent: AgentKey; language: Language; dryRun: boolean; input: Record<string, unknown> },
    company: CompanyContext,
  ): Promise<{ value?: unknown; refused?: { code: ErrorCode; output?: unknown } }> {
    try {
      return { value: await this.execute(tool, call, company) };
    } catch (error) {
      // A score rule is refused to agents: the model is told so (tool_forbidden) and can try without it.
      if (error instanceof ApiError && error.code === 'segment_score_forbidden') return { refused: { code: 'tool_forbidden', output: { code: error.code } } };
      if (error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 401 && error.status !== 403) {
        const fields = error.fields.slice(0, 10).map((field) => ({ field: field.field, code: field.code }));
        // M01-07: a tool may explain its refusal in detail (path, expected, received, hint).
        const problems = Array.isArray(error.details?.problems) ? (error.details.problems as unknown[]).slice(0, 10) : null;
        return { refused: { code: 'tool_input_invalid', output: { code: error.code, ...(fields.length > 0 && { fields }), ...(problems && { problems }) } } };
      }
      throw error;
    }
  }

  /** Runs the tool (never in a dry run for write tools) and writes the audit entry as the agent. */
  private async execute(tool: AgentTool, call: { runId: string | null; agent: AgentKey; language: Language; dryRun: boolean; input: Record<string, unknown> }, company: CompanyContext, tx?: pg.PoolClient): Promise<unknown> {
    if (tool.kind === 'write' && call.dryRun) return tool.preview?.(call.input) ?? null;
    // M17 fix round (WD-222): the tool runs with the person's permissions, minus what the AI agent
    // role must never see through a tool's input (a segment `score` rule needs scores:view).
    const acting: CompanyContext = { ...company, permissions: company.permissions.filter((permission) => !AGENT_WITHHELD.includes(permission) || roleHas(AGENT_ROLE, permission)) };
    const output = await tool.handler({ company: acting, agent: call.agent, language: call.language, runId: call.runId }, call.input);
    if (!call.dryRun) {
      const write = (client: pg.PoolClient) =>
        this.audit.record(client, {
          action: 'run_tool',
          record: { type: 'agent_run', id: call.runId, label: tool.name },
          after: { tool: tool.name, kind: tool.kind, input: JSON.stringify(maskPersonalData(call.input)).slice(0, 2000) },
          actor: asAgent(AGENTS[call.agent].name, { id: company.userId, name: company.userName }),
        });
      if (tx) await write(tx);
      else await this.database.inTenant(company.tenantId, write);
    }
    return output;
  }

  // ------------------------------------------------------------ the Inbox type: approving runs the tool

  private actionType(): RequestTypeDefinition {
    const words = (en: string, ar: string, hi: string) => ({ en, ar, hi });
    return {
      permission: 'approvals:decide',
      describe: {
        name: words('Agent action', 'إجراء من وكيل', 'एजेंट की कार्रवाई'),
        fields: { tool: words('Tool', 'الأداة', 'टूल'), input: words('Details', 'التفاصيل', 'विवरण') },
        reasons: {
          agent_action_needs_approval: words(
            'This agent is set to “Act with approval”: nothing happens until someone approves.',
            'هذا الوكيل مضبوط على «التنفيذ بعد الموافقة»: لن يحدث شيء حتى يوافق أحد.',
            'यह एजेंट “मंज़ूरी के बाद काम करें” पर सेट है: मंज़ूरी मिलने तक कुछ नहीं होगा।',
          ),
          // M29-07: why the policy engine asked.
          agent_policy_ask: words(
            'The company’s agent policy says this kind of action needs a person’s approval.',
            'تنص سياسة الوكلاء في الشركة على أن هذا النوع من الإجراءات يحتاج إلى موافقة شخص.',
            'कंपनी की एजेंट नीति के अनुसार इस तरह की कार्रवाई के लिए किसी व्यक्ति की मंज़ूरी चाहिए।',
          ),
          agent_policy_spend_over: words(
            'The spend is above the amount the policy lets agents commit on their own.',
            'الإنفاق أعلى من المبلغ الذي تسمح السياسة للوكلاء بالالتزام به بأنفسهم.',
            'ख़र्च उस राशि से ज़्यादा है जितनी नीति एजेंटों को ख़ुद ख़र्च करने देती है।',
          ),
          agent_approval_limit_spend: words(
            'The spend is above an approval limit (of the person or of the AI agent role).',
            'الإنفاق أعلى من حد الموافقة (للشخص أو لدور وكيل الذكاء الاصطناعي).',
            'ख़र्च मंज़ूरी की सीमा (व्यक्ति या AI एजेंट भूमिका की) से ज़्यादा है।',
          ),
          agent_approval_limit_audience: words(
            'The number of people is above an approval limit (of the person or of the AI agent role).',
            'عدد الأشخاص أعلى من حد الموافقة (للشخص أو لدور وكيل الذكاء الاصطناعي).',
            'लोगों की संख्या मंज़ूरी की सीमा (व्यक्ति या AI एजेंट भूमिका की) से ज़्यादा है।',
          ),
          agent_assistant_sends_or_spends: words(
            'An outside assistant never sends or spends on its own.',
            'المساعد الخارجي لا يرسل ولا ينفق من تلقاء نفسه أبدًا.',
            'बाहरी असिस्टेंट कभी अपने आप न भेजता है न ख़र्च करता है।',
          ),
        },
      },
      onApproved: (client, request, decider) => this.approved(client, request, decider),
      onRejected: (client, request) => this.closed(client, request, 'rejected'),
      onWithdrawn: (client, request) => this.closed(client, request, 'rejected'),
    };
  }

  private async pendingStep(client: pg.PoolClient, request: RequestForType) {
    const { rows } = await client.query<{ id: string; run_id: string; agent: string; tool: string; raw_input: Record<string, unknown>; on_behalf_of: string; on_behalf_of_name: string; language: Language }>(
      `SELECT s.id, s.run_id, s.agent, s.tool, s.raw_input, r.on_behalf_of, r.on_behalf_of_name, s.language
         FROM ai.run_steps s JOIN ai.runs r ON r.id = s.run_id
        WHERE s.id = $1 AND s.outcome = 'approval_requested' FOR UPDATE OF s`,
      [request.record.id],
    );
    return rows[0];
  }

  private async approved(client: pg.PoolClient, request: RequestForType, decider: Decider): Promise<void> {
    const step = await this.pendingStep(client, request);
    if (!step || !isAgentKey(step.agent)) throw new ApiError(409, 'agent_action_gone');
    const tool = this.registry.get(step.tool);
    if (!tool) throw new ApiError(409, 'agent_action_gone');
    // The approver must hold the tool's permission themselves.
    if (!decider.permissions.includes(tool.permission)) throw ApiError.forbidden();
    // The person the agent worked for must still be a member with the permission.
    const { rows } = await client.query<{ role: RoleKey }>('SELECT role FROM identity.memberships WHERE user_id = $1', [step.on_behalf_of]);
    const role = rows[0]?.role;
    if (!role || !permissionsOf(role).includes(tool.permission) || !roleHas(AGENT_ROLE, tool.permission)) throw new ApiError(409, 'agent_action_gone');
    // CW-6: the agent must still be on, and today's sends and spend must still fit the caps (the
    // action itself was counted when it was requested). The settings row stays locked until the
    // decision commits.
    const settings = await this.lockAgent(client, step.agent);
    if (!settings.enabled) throw new ApiError(409, 'agent_off');
    // M29-07: the kill switch and a "never" policy set since the request also stop the approval.
    if (await this.policies.stopped(client)) throw new ApiError(409, 'agents_stopped');
    if ((await this.policies.evaluate(client, { tool, usage: {}, autonomy: 'limits', role: 'owner' })).decision === 'never') throw new ApiError(409, 'agent_policy_never');
    const company: CompanyContext = {
      tenantId: decider.tenantId,
      role,
      userId: step.on_behalf_of,
      userName: step.on_behalf_of_name,
      permissions: permissionsOf(role),
      brandIds: BRAND_SCOPED_ROLES.includes(role)
        ? (await client.query<{ brand_id: string }>('SELECT brand_id FROM identity.membership_brands WHERE user_id = $1', [step.on_behalf_of])).rows.map((row) => row.brand_id)
        : null,
    };
    const usage = (await tool.usage?.(step.raw_input, { company, agent: step.agent, language: step.language, runId: step.run_id, client })) ?? {};
    const facts = await this.settings.companyFacts(client, decider.tenantId);
    const today = await todayUsage(client, step.agent, facts.timeZone);
    if (today.sends + (usage.sends ?? 0) > settings.dailySends || compareAmounts(addAmounts(today.spend, usage.spend ?? '0'), settings.dailySpend) > 0) throw new ApiError(409, 'agent_daily_cap');
    // The tool's own service writes in its own transaction (tools take the person's context, not a
    // client); the audit entry, the step and the Inbox decision commit together (KNOWN_GAPS).
    const output = await this.execute(tool, { runId: step.run_id, agent: step.agent, language: step.language, dryRun: false, input: step.raw_input }, company, client);
    // M29-08: who approved it, and what undoing it needs.
    const undoData = tool.undo ? (tool.undoData?.(step.raw_input, output) ?? output ?? null) : null;
    await client.query(
      `UPDATE ai.run_steps SET outcome = 'approved', output = $2, raw_input = NULL, sends = $3, spend = $4, approved_by = $5, approved_by_name = $6, approved_at = now(), undo_data = $7 WHERE id = $1`,
      [step.id, JSON.stringify(maskPersonalData(output ?? null)), usage.sends ?? 0, usage.spend ?? '0', decider.userId, decider.name.slice(0, 200), undoData === null ? null : JSON.stringify(undoData)],
    );
    await client.query('UPDATE inbox.requests SET applied_at = now() WHERE id = $1', [request.id]);
  }

  private async closed(client: pg.PoolClient, request: RequestForType, outcome: 'rejected'): Promise<void> {
    const step = await this.pendingStep(client, request);
    if (step) await client.query(`UPDATE ai.run_steps SET outcome = $2, raw_input = NULL WHERE id = $1`, [step.id, outcome]);
  }

  // ------------------------------------------------------------ the run log

  private async insertPendingStep(client: pg.PoolClient, call: { runId: string; seq: number; agent: AgentKey; language: Language; input: Record<string, unknown>; phase?: 'execute'; reason?: string }, tool: AgentTool, policy: PolicyAnswer): Promise<string> {
    // The exact input is kept only until the request is decided (the approval runs it), then cleared.
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO ai.run_steps (run_id, agent, seq, kind, tool, tool_kind, input, raw_input, language, outcome, policy, phase, reason)
       VALUES ($1, $2, $3, 'tool', $4, $5, $6, $7, $8, 'approval_requested', $9, $10, $11) RETURNING id`,
      [call.runId, call.agent, call.seq, tool.name, tool.kind, JSON.stringify(maskPersonalData(call.input)), JSON.stringify(call.input), call.language, JSON.stringify(policy), call.phase ?? null, call.reason?.slice(0, 1000) ?? null],
    );
    return rows[0]!.id;
  }

  /** M29-08: also the loop's plan and review steps. */
  async addStep(
    tenantId: string,
    runId: string,
    agent: AgentKey,
    seq: number,
    step: {
      kind: 'model' | 'tool';
      tool?: string;
      toolKind?: 'read' | 'write' | null;
      summary?: string;
      input?: unknown;
      output?: unknown;
      outcome: string;
      outcomeCode?: string | null;
      sends?: number;
      spend?: string;
      inputTokens?: number;
      outputTokens?: number;
      cost?: string;
      durationMs: number;
      inboxRequestId?: string | null;
      flags?: string[];
      policy?: PolicyAnswer | null;
      phase?: 'plan' | 'execute' | 'review' | null;
      reason?: string | null;
    },
    client?: pg.PoolClient,
  ): Promise<void> {
    const write = async (tx: pg.PoolClient) => {
      await tx.query(
        `INSERT INTO ai.run_steps (run_id, agent, seq, kind, tool, tool_kind, summary, input, output, outcome, outcome_code, sends, spend, input_tokens, output_tokens, cost, duration_ms, inbox_request_id, flags, policy, phase, reason)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22)`,
        [
          runId,
          agent,
          seq,
          step.kind,
          step.tool ?? null,
          step.toolKind ?? null,
          step.summary ?? null,
          step.input === undefined ? null : JSON.stringify(step.input),
          step.output === undefined ? null : JSON.stringify(step.output),
          step.outcome,
          step.outcomeCode ?? null,
          step.sends ?? 0,
          step.spend ?? '0',
          step.inputTokens ?? 0,
          step.outputTokens ?? 0,
          step.cost ?? '0',
          step.durationMs,
          step.inboxRequestId ?? null,
          step.flags ?? [],
          step.policy ? JSON.stringify(step.policy) : null,
          step.phase ?? null,
          step.reason?.slice(0, 1000) ?? null,
        ],
      );
      if (step.kind === 'model') {
        await tx.query(`UPDATE ai.runs SET input_tokens = input_tokens + $2, output_tokens = output_tokens + $3, cost = cost + $4 WHERE id = $1`, [
          runId,
          step.inputTokens ?? 0,
          step.outputTokens ?? 0,
          step.cost ?? '0',
        ]);
      }
    };
    if (client) await write(client);
    else await this.database.inTenant(tenantId, write);
  }

  /** MF-1: the answer is stored with personal data masked; the caller gets it as the model gave it. */
  private async finish(tenantId: string, runId: string, status: RunView['status'], code: string | null, answer: unknown): Promise<RunView> {
    await this.database.inTenant(tenantId, (client) =>
      client.query(`UPDATE ai.runs SET status = $2, outcome_code = $3, answer = $4, finished_at = now() WHERE id = $1`, [runId, status, code, answer === null ? null : JSON.stringify(maskPersonalData(answer))]),
    );
    return { ...(await this.load(tenantId, runId, null)), answer };
  }

  /**
   * MF-1: which runs a person may see. Copilot runs are private to their person; other runs to
   * their person and to those who configure agents (agents:configure), except brand-scoped roles
   * (Agency), who only ever see their own runs.
   */
  private visible(company: CompanyContext | null, first: number): { sql: string; params: unknown[] } {
    if (!company) return { sql: 'true', params: [] };
    const seesOthers = can(company, 'agents:configure') && company.brandIds === null;
    return { sql: `(on_behalf_of = $${first} OR ($${first + 1}::boolean AND agent <> 'copilot'))`, params: [company.userId, seesOthers] };
  }

  private async load(tenantId: string, runId: string, company: CompanyContext | null): Promise<RunView> {
    if (!/^[0-9a-f-]{36}$/i.test(runId)) throw ApiError.notFound();
    const filter = this.visible(company, 2);
    return this.database.inTenant(tenantId, async (client) => {
      const { rows } = await client.query(`SELECT * FROM ai.runs WHERE id = $1 AND ${filter.sql}`, [runId, ...filter.params]);
      const run = rows[0];
      if (!run) throw ApiError.notFound();
      const steps = await client.query(`SELECT * FROM ai.run_steps WHERE run_id = $1 ORDER BY seq`, [runId]);
      return runView(run, steps.rows);
    });
  }

  async get(company: CompanyContext, runId: string): Promise<RunView> {
    return this.load(company.tenantId, runId, company);
  }

  async recent(company: CompanyContext): Promise<{ items: Omit<RunView, 'steps'>[] }> {
    const filter = this.visible(company, 1);
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query(`SELECT * FROM ai.runs WHERE ${filter.sql} ORDER BY started_at DESC LIMIT 20`, filter.params);
      return { items: rows.map((row) => { const { steps: _steps, ...rest } = runView(row, []); return rest; }) };
    });
  }
}

// ------------------------------------------------------------ helpers

function usageWithin(usage: ToolUsage, limits: AgentTool['limits']): boolean {
  if (usage.sends !== undefined && (!Number.isInteger(usage.sends) || usage.sends < 0)) return false;
  if (usage.spend !== undefined && !isAmount(usage.spend)) return false;
  if (limits?.sends !== undefined && (usage.sends ?? 0) > limits.sends) return false;
  if (limits?.spend !== undefined && compareAmounts(usage.spend ?? '0', limits.spend) > 0) return false;
  return true;
}

function addAmounts(a: string, b: string): string {
  const scale = (value: string) => {
    const [whole, fraction = ''] = value.split('.');
    return BigInt(whole!) * 10_000n + BigInt((fraction + '0000').slice(0, 4));
  };
  const total = scale(a) + scale(b);
  return `${total / 10_000n}.${String(total % 10_000n).padStart(4, '0')}`;
}

/**
 * CW-4: the contact names (display, first or last name, 3+ letters) that appear as whole words in a text the
 * person typed, so they are redacted before the first call. Company data only (RLS).
 */
async function contactNamesIn(client: pg.PoolClient, text: string): Promise<string[]> {
  if (text.trim().length < 3) return [];
  const { rows } = await client.query<{ name: string }>(
    `SELECT DISTINCT name FROM (SELECT unnest(ARRAY[display_name, first_name, last_name]) AS name FROM contacts.contacts) names
      WHERE name IS NOT NULL AND length(btrim(name)) >= 3 AND strpos(lower($1), lower(btrim(name))) > 0
      LIMIT 500`,
    [text],
  );
  // M29 fix: whole words only (a contact "Ann" is not in "Annual"), the rule maskNames masks by.
  return rows.map((row) => row.name).filter((name) => hasName(text, name)).slice(0, 50);
}

/** Today's write actions, sends and spend of one agent, from midnight in the company's time zone. */
async function todayUsage(client: pg.PoolClient, agent: string, timeZone: string): Promise<{ actions: number; sends: number; spend: string }> {
  const { rows } = await client.query<{ actions: number; sends: number; spend: string }>(
    `SELECT count(*) FILTER (WHERE outcome IN ('running', 'executed', 'approval_requested', 'approved'))::int AS actions,
            coalesce(sum(sends) FILTER (WHERE outcome IN ('running', 'executed', 'approved')), 0)::int AS sends,
            coalesce(sum(spend) FILTER (WHERE outcome IN ('running', 'executed', 'approved')), 0)::numeric(14, 2)::text AS spend
       FROM ai.run_steps
      WHERE kind = 'tool' AND tool_kind = 'write' AND agent = $1
        AND created_at >= (date_trunc('day', now() AT TIME ZONE $2) AT TIME ZONE $2)`,
    [agent, timeZone],
  );
  return rows[0]!;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function runView(run: any, steps: any[]): RunView {
  return {
    id: run.id,
    agent: run.agent,
    dryRun: run.dry_run,
    status: run.status,
    outcomeCode: run.outcome_code,
    answer: run.answer,
    input: run.input,
    onBehalfOf: run.on_behalf_of_name,
    inputTokens: run.input_tokens,
    outputTokens: run.output_tokens,
    cost: run.cost,
    startedAt: run.started_at.toISOString(),
    finishedAt: run.finished_at?.toISOString() ?? null,
    steps: steps.map((step) => ({
      seq: step.seq,
      kind: step.kind,
      tool: step.tool,
      toolKind: step.tool_kind,
      summary: step.summary,
      flags: step.flags ?? [],
      input: step.input,
      output: step.output,
      outcome: step.outcome,
      outcomeCode: step.outcome_code,
      inputTokens: step.input_tokens,
      outputTokens: step.output_tokens,
      cost: step.cost,
      durationMs: step.duration_ms,
      inboxRequestId: step.inbox_request_id,
    })),
  };
}
