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
import { AGENT_ROLE, BRAND_SCOPED_ROLES, permissionsOf, roleHas } from '../identity/permissions.js';
import type { RoleKey } from '../identity/roles.js';
import type { CompanyContext } from '../identity/session-context.js';
import type { Decider, RequestForType, RequestTypeDefinition } from '../inbox/inbox-types.js';
import { InboxService } from '../inbox/inbox.service.js';
import { AiGateway } from './ai-gateway.js';
import { AiSettingsService } from './ai-settings.service.js';
import { type AgentKey, AGENTS, isAgentKey } from './agents.js';
import { frame } from './injection.js';
import type { AiMessage } from './providers.js';
import { maskPersonalData, namesIn } from './redaction.js';
import { type AgentTool, schemaIssues, ToolRegistry, type ToolUsage } from './tool-registry.js';

export const MAX_STEPS = 6;
export const MAX_RUN_TOKENS = 30_000;
export const AGENT_ACTION_TYPE = 'agent.action';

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
export type ToolResult = { outcome: ToolOutcome; code?: ErrorCode; output?: unknown; inboxRequestId?: string };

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
};

export type RunStepView = {
  seq: number;
  kind: 'model' | 'tool';
  tool: string | null;
  toolKind: 'read' | 'write' | null;
  summary: string | null;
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
  ) {}

  onModuleInit(): void {
    this.inbox.registerType(AGENT_ACTION_TYPE, this.actionType());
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

    const runId = await this.database.inTenant(company.tenantId, async (client) => {
      const settings = await this.settings.agent(client, agent);
      if (!settings.enabled) throw new ApiError(409, 'agent_off');
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO ai.runs (agent, on_behalf_of, on_behalf_of_name, dry_run, input) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [agent, company.userId, company.userName, input.dryRun, maskPersonalData(text) as string],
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
    const messages: AiMessage[] = [{ role: 'user', content: `The request of ${company.userName}:\n${frame('request', text)}` }];
    const knownNames: string[] = [];
    let seq = 0;
    let tokens = 0;

    try {
      for (let step = 1; step <= MAX_STEPS; step += 1) {
        if (tokens >= MAX_RUN_TOKENS) return await this.finish(company.tenantId, runId, 'stopped', 'agent_token_limit', null);
        const started = performance.now();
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
          maxTokens: 1500,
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
        messages.push({ role: 'assistant', content: JSON.stringify(decided) });
        const result = await this.callTool({ runId, seq: ++seq, agent, company, language, dryRun: input.dryRun, name: decided.tool, input: decided.input ?? {}, only: input.tools });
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

  async callTool(call: { runId: string; seq: number; agent: AgentKey; company: CompanyContext; language: Language; dryRun: boolean; name: string; input: Record<string, unknown>; only?: string[] }): Promise<ToolResult> {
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
    const usage = tool.usage?.(call.input) ?? {};
    if (!usageWithin(usage, tool.limits)) return refuse('tool_limit_exceeded', { asked: usage, limit: tool.limits });

    if (tool.kind === 'read') {
      const output = await this.executeOrRefuse(tool, call, call.company);
      if (output.refused) return refuse(output.refused.code, output.refused.output);
      return log({ outcome: 'executed', output: output.value });
    }

    // Write tools: daily caps, then autonomy.
    return this.database.inTenant(call.company.tenantId, async (client) => {
      const settings = await this.settings.agent(client, call.agent);
      const facts = await this.settings.companyFacts(client, call.company.tenantId);
      const today = await todayUsage(client, call.agent, facts.timeZone);
      const capped =
        today.actions + 1 > settings.dailyActions ||
        today.sends + (usage.sends ?? 0) > settings.dailySends ||
        compareAmounts(addAmounts(today.spend, usage.spend ?? '0'), settings.dailySpend) > 0;
      if (capped) return log({ outcome: 'refused', code: 'agent_daily_cap', output: { today, caps: { actions: settings.dailyActions, sends: settings.dailySends, spend: settings.dailySpend } } }, usage, client);
      const proposal = { tool: tool.name, input: maskPersonalData(call.input), wouldDo: tool.preview?.(call.input) ?? null };
      if (settings.autonomy === 'suggest') return log({ outcome: 'suggested', output: proposal }, usage, client);
      if (call.dryRun) return log({ outcome: 'dry_run', output: { ...proposal, autonomy: settings.autonomy } }, usage, client);
      if (settings.autonomy === 'approve') {
        const stepId = await this.insertPendingStep(client, call, tool);
        const requestId = await this.inbox.raise(client, {
          type: AGENT_ACTION_TYPE,
          title: `${AGENTS[call.agent].name}: ${tool.name}`.slice(0, 200),
          record: { type: 'agent_action', id: stepId, label: tool.name },
          requestedBy: { type: 'agent', agentName: AGENTS[call.agent].name, onBehalfOf: { id: call.company.userId, name: call.company.userName } },
          after: { tool: tool.name, input: JSON.stringify(maskPersonalData(call.input)).slice(0, 2000) },
          reasons: [{ code: 'agent_action_needs_approval' }],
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
          after: { tool: tool.name, outcome: 'approval_requested' },
          actor: asAgent(AGENTS[call.agent].name, { id: call.company.userId, name: call.company.userName }),
        });
        return { outcome: 'approval_requested' as const, inboxRequestId: requestId, output: proposal };
      }
      return null;
    }).then(async (result) => {
      if (result) return result;
      // "Act within limits": run it now.
      const output = await this.executeOrRefuse(tool, call, call.company);
      if (output.refused) return refuse(output.refused.code, output.refused.output);
      return log({ outcome: 'executed', output: output.value }, usage);
    });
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
  private async execute(tool: AgentTool, call: { runId: string | null; agent: AgentKey; language: Language; dryRun: boolean; input: Record<string, unknown> }, company: CompanyContext): Promise<unknown> {
    if (tool.kind === 'write' && call.dryRun) return tool.preview?.(call.input) ?? null;
    const output = await tool.handler({ company, agent: call.agent, language: call.language, runId: call.runId }, call.input);
    if (!call.dryRun) {
      await this.database.inTenant(company.tenantId, (client) =>
        this.audit.record(client, {
          action: 'run_tool',
          record: { type: 'agent_run', id: call.runId, label: tool.name },
          after: { tool: tool.name, kind: tool.kind, input: JSON.stringify(maskPersonalData(call.input)).slice(0, 2000) },
          actor: asAgent(AGENTS[call.agent].name, { id: company.userId, name: company.userName }),
        }),
      );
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
    const output = await this.execute(tool, { runId: step.run_id, agent: step.agent, language: step.language, dryRun: false, input: step.raw_input }, company);
    await client.query(`UPDATE ai.run_steps SET outcome = 'approved', output = $2, raw_input = NULL WHERE id = $1`, [step.id, JSON.stringify(maskPersonalData(output ?? null))]);
    await client.query('UPDATE inbox.requests SET applied_at = now() WHERE id = $1', [request.id]);
  }

  private async closed(client: pg.PoolClient, request: RequestForType, outcome: 'rejected'): Promise<void> {
    const step = await this.pendingStep(client, request);
    if (step) await client.query(`UPDATE ai.run_steps SET outcome = $2, raw_input = NULL WHERE id = $1`, [step.id, outcome]);
  }

  // ------------------------------------------------------------ the run log

  private async insertPendingStep(client: pg.PoolClient, call: { runId: string; seq: number; agent: AgentKey; language: Language; input: Record<string, unknown> }, tool: AgentTool): Promise<string> {
    // The exact input is kept only until the request is decided (the approval runs it), then cleared.
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO ai.run_steps (run_id, agent, seq, kind, tool, tool_kind, input, raw_input, language, outcome)
       VALUES ($1, $2, $3, 'tool', $4, $5, $6, $7, $8, 'approval_requested') RETURNING id`,
      [call.runId, call.agent, call.seq, tool.name, tool.kind, JSON.stringify(maskPersonalData(call.input)), JSON.stringify(call.input), call.language],
    );
    return rows[0]!.id;
  }

  private async addStep(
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
    },
    client?: pg.PoolClient,
  ): Promise<void> {
    const write = async (tx: pg.PoolClient) => {
      await tx.query(
        `INSERT INTO ai.run_steps (run_id, agent, seq, kind, tool, tool_kind, summary, input, output, outcome, outcome_code, sends, spend, input_tokens, output_tokens, cost, duration_ms, inbox_request_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)`,
        [
          runId,
          agent,
          seq,
          step.kind,
          step.tool ?? null,
          step.toolKind ?? null,
          step.summary ?? (step.flags?.length ? `flags: ${step.flags.join(', ')}` : null),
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

  private async finish(tenantId: string, runId: string, status: RunView['status'], code: string | null, answer: unknown): Promise<RunView> {
    await this.database.inTenant(tenantId, (client) =>
      client.query(`UPDATE ai.runs SET status = $2, outcome_code = $3, answer = $4, finished_at = now() WHERE id = $1`, [runId, status, code, answer === null ? null : JSON.stringify(answer)]),
    );
    return this.get(tenantId, runId);
  }

  async get(tenantId: string, runId: string): Promise<RunView> {
    if (!/^[0-9a-f-]{36}$/i.test(runId)) throw ApiError.notFound();
    return this.database.inTenant(tenantId, async (client) => {
      const { rows } = await client.query(`SELECT * FROM ai.runs WHERE id = $1`, [runId]);
      const run = rows[0];
      if (!run) throw ApiError.notFound();
      const steps = await client.query(`SELECT * FROM ai.run_steps WHERE run_id = $1 ORDER BY seq`, [runId]);
      return runView(run, steps.rows);
    });
  }

  async recent(tenantId: string): Promise<{ items: Omit<RunView, 'steps'>[] }> {
    return this.database.inTenant(tenantId, async (client) => {
      const { rows } = await client.query(`SELECT * FROM ai.runs ORDER BY started_at DESC LIMIT 20`);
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

/** Today's write actions, sends and spend of one agent, from midnight in the company's time zone. */
async function todayUsage(client: pg.PoolClient, agent: string, timeZone: string): Promise<{ actions: number; sends: number; spend: string }> {
  const { rows } = await client.query<{ actions: number; sends: number; spend: string }>(
    `SELECT count(*) FILTER (WHERE outcome IN ('executed', 'approval_requested', 'approved'))::int AS actions,
            coalesce(sum(sends) FILTER (WHERE outcome IN ('executed', 'approved')), 0)::int AS sends,
            coalesce(sum(spend) FILTER (WHERE outcome IN ('executed', 'approved')), 0)::numeric(14, 2)::text AS spend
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
