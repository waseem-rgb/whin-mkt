// M29-07: the policy engine, the database part (WD-420). Reads the company's policies (defaults
// where none was set), the kill switch and the approval limits (the person's role and the AI agent
// role), and answers for one tool call with decide(). Owners (agents:configure) change policies and
// the kill switch; everyone with agents:use reads them. Every change is audited.
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { AuditService } from '../audit/audit.service.js';
import { objectWithOnly } from '../contacts/contact-input.js';
import { type ApprovalLimit, defaultLimit } from '../identity/approval-limits.service.js';
import { isAmount } from '../identity/decimal-amount.js';
import { AGENT_ROLE, type AnyRoleKey } from '../identity/permissions.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import { ACTION_TYPES, type ActionType, actionTypeOf, allowedDecisions, decide, defaultPolicy, isActionType, type Policy, type PolicyAnswer, type PolicyFacts, POLICY_DECISIONS, type PolicyDecision, SPEND_TYPES } from './action-policy.js';
import type { Autonomy } from './agents.js';
import { ToolRegistry } from './tool-registry.js';

type PolicyRow = { action_type: ActionType; decision: PolicyDecision; auto_spend_max: string | null; updated_by_name: string | null; updated_at: Date };
type StopRow = { stopped: boolean; stopped_by_name: string | null; stopped_at: Date | null };

const twoDecimals = (value: string) => {
  const [whole, fraction = ''] = value.split('.');
  return `${BigInt(whole!)}.${(fraction + '00').slice(0, 2)}`;
};

@Injectable()
export class PolicyService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ToolRegistry) private readonly registry: ToolRegistry,
  ) {}

  async policies(client: pg.PoolClient): Promise<(Policy & { isDefault: boolean; updatedBy: string | null; updatedAt: string | null })[]> {
    const { rows } = await client.query<PolicyRow>('SELECT action_type, decision, auto_spend_max::text, updated_by_name, updated_at FROM agents.policies');
    const saved = new Map(rows.map((row) => [row.action_type, row]));
    return ACTION_TYPES.map((type) => {
      const row = saved.get(type);
      return row
        ? { actionType: type, decision: row.decision, autoSpendMax: row.auto_spend_max, isDefault: false, updatedBy: row.updated_by_name, updatedAt: row.updated_at.toISOString() }
        : { ...defaultPolicy(type), isDefault: true, updatedBy: null, updatedAt: null };
    });
  }

  async policy(client: pg.PoolClient, type: ActionType): Promise<Policy> {
    const row = (await client.query<PolicyRow>('SELECT action_type, decision, auto_spend_max::text FROM agents.policies WHERE action_type = $1', [type])).rows[0];
    return row ? { actionType: type, decision: row.decision, autoSpendMax: row.auto_spend_max } : defaultPolicy(type);
  }

  async stopState(client: pg.PoolClient): Promise<{ stopped: boolean; stoppedBy: string | null; stoppedAt: string | null }> {
    const row = (await client.query<StopRow>('SELECT stopped, stopped_by_name, stopped_at FROM agents.settings')).rows[0];
    return { stopped: row?.stopped ?? false, stoppedBy: row?.stopped ? row.stopped_by_name : null, stoppedAt: row?.stopped ? (row.stopped_at?.toISOString() ?? null) : null };
  }

  async stopped(client: pg.PoolClient): Promise<boolean> {
    return (await this.stopState(client)).stopped;
  }

  /** The approval limits that apply to an agent acting for a person: the person's role and the AI agent role. */
  async limits(client: pg.PoolClient, role: AnyRoleKey): Promise<ApprovalLimit[]> {
    const currency = (await client.query<{ currency: string }>('SELECT currency FROM tenant.companies WHERE id = app.current_tenant_id()')).rows[0]?.currency.trim() ?? 'INR';
    const { rows } = await client.query<{ role: AnyRoleKey; max_audience: number | null; max_spend: string | null }>(
      'SELECT role, max_audience, max_spend::text FROM identity.approval_limits WHERE role = ANY($1::text[])',
      [[role, AGENT_ROLE]],
    );
    return [...new Set([role, AGENT_ROLE])].map((one) => {
      const row = rows.find((item) => item.role === one);
      return row ? { maxAudience: row.max_audience, maxSpend: row.max_spend, currency } : defaultLimit(one, currency);
    });
  }

  /** The engine's answer for one tool call (in the caller's transaction, tenant set). */
  async evaluate(
    client: pg.PoolClient,
    call: { tool: { kind: 'read' | 'write'; actionType?: ActionType; limits?: { sends?: number; spend?: string } }; usage: { sends?: number; spend?: string }; autonomy: Autonomy; role: AnyRoleKey; assistantMustAsk?: boolean },
  ): Promise<PolicyAnswer> {
    const actionType = actionTypeOf(call.tool);
    const facts: PolicyFacts = {
      actionType,
      policy: await this.policy(client, actionType),
      stopped: actionType === 'read' ? false : await this.stopped(client),
      autonomy: call.autonomy,
      usage: call.usage,
      limits: await this.limits(client, call.role),
      assistantMustAsk: call.assistantMustAsk,
    };
    return decide(facts);
  }

  // ------------------------------------------------------------ the API

  /** GET /v1/agents/policies: every action type with its policy and the tools of that type; the kill switch. */
  async view(company: CompanyContext) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const tools = this.registry.all();
      const currency = (await client.query<{ currency: string }>('SELECT currency FROM tenant.companies WHERE id = app.current_tenant_id()')).rows[0]?.currency.trim() ?? 'INR';
      return {
        canEdit: can(company, 'agents:configure') && company.brandIds === null,
        currency,
        ...(await this.stopState(client)),
        policies: (await this.policies(client)).map((policy) => ({
          ...policy,
          allowed: allowedDecisions(policy.actionType),
          spendLine: SPEND_TYPES.includes(policy.actionType),
          tools: tools.filter((tool) => actionTypeOf(tool) === policy.actionType).map((tool) => tool.name),
        })),
      };
    });
  }

  private ensureConfigurer(company: CompanyContext) {
    if (!can(company, 'agents:configure') || company.brandIds !== null) throw ApiError.forbidden();
  }

  /** PUT /v1/agents/policies/:type { decision, autoSpendMax? } (agents:configure). */
  async update(company: CompanyContext, type: string, body: unknown) {
    this.ensureConfigurer(company);
    if (!isActionType(type)) throw ApiError.notFound();
    const input = objectWithOnly(body, ['decision', 'autoSpendMax']);
    const problems: FieldProblem[] = [];
    if (!(POLICY_DECISIONS as readonly unknown[]).includes(input.decision)) problems.push({ field: 'decision', code: 'invalid_choice' });
    else if (!allowedDecisions(type).includes(input.decision as PolicyDecision)) problems.push({ field: 'decision', code: 'agent_policy_invalid' });
    const spend = input.autoSpendMax;
    if (spend !== undefined && spend !== null && !(typeof spend === 'string' && isAmount(spend) && /^\d{1,12}(\.\d{1,2})?$/.test(spend))) problems.push({ field: 'autoSpendMax', code: 'field_invalid' });
    if (spend !== undefined && spend !== null && !SPEND_TYPES.includes(type)) problems.push({ field: 'autoSpendMax', code: 'agent_policy_invalid' });
    if (problems.length) throw ApiError.invalidFields(problems);
    await this.database.inTenant(company.tenantId, async (client) => {
      const before = await this.policy(client, type);
      const after = { decision: input.decision as PolicyDecision, autoSpendMax: spend === undefined ? before.autoSpendMax : spend === null ? null : twoDecimals(spend as string) };
      await client.query(
        `INSERT INTO agents.policies (action_type, decision, auto_spend_max, updated_by, updated_by_name, updated_at) VALUES ($1, $2, $3, $4, $5, now())
         ON CONFLICT (tenant_id, action_type) DO UPDATE SET decision = EXCLUDED.decision, auto_spend_max = EXCLUDED.auto_spend_max, updated_by = EXCLUDED.updated_by, updated_by_name = EXCLUDED.updated_by_name, updated_at = now()`,
        [type, after.decision, after.autoSpendMax, company.userId, company.userName.slice(0, 200)],
      );
      await this.audit.record(client, { action: 'update', record: { type: 'agent_policy', id: type, label: type }, before: { decision: before.decision, autoSpendMax: before.autoSpendMax }, after });
    });
    return this.view(company);
  }

  /** DELETE /v1/agents/policies/:type: back to the default (agents:configure). */
  async reset(company: CompanyContext, type: string) {
    this.ensureConfigurer(company);
    if (!isActionType(type)) throw ApiError.notFound();
    await this.database.inTenant(company.tenantId, async (client) => {
      const before = await this.policy(client, type);
      const { rowCount } = await client.query('DELETE FROM agents.policies WHERE action_type = $1', [type]);
      if (rowCount) {
        const after = defaultPolicy(type);
        await this.audit.record(client, { action: 'update', record: { type: 'agent_policy', id: type, label: type }, before: { decision: before.decision, autoSpendMax: before.autoSpendMax }, after: { decision: after.decision, autoSpendMax: null, default: true } });
      }
    });
    return this.view(company);
  }

  /** POST /v1/agents/stop { stopped }: the company's kill switch for every agent action (agents:configure). */
  async setStopped(company: CompanyContext, body: unknown) {
    this.ensureConfigurer(company);
    const input = objectWithOnly(body, ['stopped']);
    if (typeof input.stopped !== 'boolean') throw ApiError.invalidFields([{ field: 'stopped', code: 'field_invalid' }]);
    await this.database.inTenant(company.tenantId, async (client) => {
      const before = await this.stopped(client);
      await client.query(
        `INSERT INTO agents.settings (tenant_id, stopped, stopped_by, stopped_by_name, stopped_at, updated_at) VALUES (app.current_tenant_id(), $1, $2, $3, CASE WHEN $1 THEN now() END, now())
         ON CONFLICT (tenant_id) DO UPDATE SET stopped = EXCLUDED.stopped, stopped_by = EXCLUDED.stopped_by, stopped_by_name = EXCLUDED.stopped_by_name, stopped_at = EXCLUDED.stopped_at, updated_at = now()`,
        [input.stopped, company.userId, company.userName.slice(0, 200)],
      );
      if (before !== input.stopped) await this.audit.record(client, { action: input.stopped ? 'stop' : 'resume', record: { type: 'agent_kill_switch', id: null, label: 'Agent actions' }, before: { stopped: before }, after: { stopped: input.stopped } });
    });
    return this.view(company);
  }
}
