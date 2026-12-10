// M02-05 (and M02-01's company switches): the company's AI settings and each agent's autonomy, on/off
// and daily caps. Owners change them (agents:configure); every change is audited with before and
// after. The Compliance guard is always on and cannot be changed (the API refuses).
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { AuditService } from '../audit/audit.service.js';
import { objectWithOnly } from '../contacts/contact-input.js';
import type { CompanyContext } from '../identity/session-context.js';
import { AI_CONFIG, type AiConfig } from './ai-config.js';
import { AiProviderHolder } from './ai-provider-holder.js';
import { AGENT_KEYS, defaultsOf, AGENTS, type AgentKey, AUTONOMY, type Autonomy, COMPLIANCE_GUARD, isAgentKey } from './agents.js';
import type { DataRegion } from '../tenant/data-region.js';

export type AiProcessing = 'in-region-only' | 'allow-outside-region';

export type CompanyAiSettings = {
  piiRedaction: boolean;
  aiProcessing: AiProcessing;
  /** USD a month. */
  monthlyBudget: string;
  budgetIsDefault: boolean;
};

export type AgentSettings = {
  agent: AgentKey;
  name: string;
  enabled: boolean;
  autonomy: Autonomy;
  dailyActions: number;
  dailySends: number;
  /** In the company's currency. */
  dailySpend: string;
  /** The Compliance guard: always on, cannot be changed. */
  locked: boolean;
  isDefault: boolean;
};

/** M19-07: dataRegion is where the company's data is kept (india default). */
export type CompanyFacts = { country: string; timeZone: string; currency: string; dataRegion: DataRegion };

export type UsageRow = { agent: string; calls: number; inputTokens: number; outputTokens: number; cost: string };
export type Usage = { month: string; total: UsageRow; byAgent: UsageRow[] };

const BUDGET = /^\d{1,10}(\.\d{1,2})?$/;
const SPEND = /^\d{1,12}(\.\d{1,2})?$/;

/** Two decimals as stored ("25" → "25.00"). */
export const twoDecimals = (value: string) => {
  const [whole, fraction = ''] = value.split('.');
  return `${BigInt(whole!)}.${(fraction + '00').slice(0, 2)}`;
};

@Injectable()
export class AiSettingsService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(AI_CONFIG) private readonly config: AiConfig,
    @Inject(AiProviderHolder) private readonly holder: AiProviderHolder,
  ) {}

  async companyFacts(client: pg.PoolClient, tenantId: string): Promise<CompanyFacts> {
    const { rows } = await client.query<{ country: string; time_zone: string; currency: string; data_region: DataRegion }>(
      'SELECT country, time_zone, currency, data_region FROM tenant.companies WHERE id = $1',
      [tenantId],
    );
    if (!rows[0]) throw ApiError.notFound();
    return { country: rows[0].country, timeZone: rows[0].time_zone, currency: rows[0].currency, dataRegion: rows[0].data_region };
  }

  async company(client: pg.PoolClient): Promise<CompanyAiSettings> {
    const { rows } = await client.query<{ pii_redaction: boolean; ai_processing: AiProcessing; monthly_budget: string | null }>(
      'SELECT pii_redaction, ai_processing, monthly_budget FROM ai.company_settings',
    );
    const row = rows[0];
    return {
      piiRedaction: row?.pii_redaction ?? true,
      // WD-228: AI is on for every company by default (no region choice for clients).
      aiProcessing: row?.ai_processing ?? 'allow-outside-region',
      monthlyBudget: twoDecimals(row?.monthly_budget ?? this.config.defaultMonthlyBudget),
      budgetIsDefault: row?.monthly_budget == null,
    };
  }

  async agents(client: pg.PoolClient): Promise<AgentSettings[]> {
    const { rows } = await client.query<{ agent: string; enabled: boolean; autonomy: Autonomy; daily_actions: number; daily_sends: number; daily_spend: string }>(
      'SELECT agent, enabled, autonomy, daily_actions, daily_sends, daily_spend FROM ai.agent_settings',
    );
    const saved = new Map(rows.map((row) => [row.agent, row]));
    return AGENT_KEYS.map((agent) => {
      const row = saved.get(agent);
      const locked = agent === COMPLIANCE_GUARD;
      const defaults = defaultsOf(agent);
      return {
        agent,
        name: AGENTS[agent].name,
        enabled: locked ? true : (row?.enabled ?? defaults.enabled),
        autonomy: row?.autonomy ?? defaults.autonomy,
        dailyActions: row?.daily_actions ?? defaults.dailyActions,
        dailySends: row?.daily_sends ?? defaults.dailySends,
        dailySpend: twoDecimals(row?.daily_spend ?? defaults.dailySpend),
        locked,
        isDefault: !row,
      };
    });
  }

  async agent(client: pg.PoolClient, agent: AgentKey): Promise<AgentSettings> {
    return (await this.agents(client)).find((item) => item.agent === agent)!;
  }

  /**
   * This month's calls, tokens and cost (USD), per agent, in the company's time zone. CW-8: the
   * evaluation's calls (eval:live) are left out here, though they count against the budget.
   */
  async usage(client: pg.PoolClient, timeZone: string): Promise<Usage> {
    const { rows } = await client.query<{ agent: string; calls: number; input_tokens: string; output_tokens: string; cost: string; month: string }>(
      `SELECT agent, count(*)::int AS calls, sum(input_tokens)::text AS input_tokens, sum(output_tokens)::text AS output_tokens, sum(cost)::text AS cost,
              to_char(now() AT TIME ZONE $1, 'YYYY-MM') AS month
         FROM ai.calls WHERE purpose_tag = 'app' AND created_at >= (date_trunc('month', now() AT TIME ZONE $1) AT TIME ZONE $1)
        GROUP BY agent ORDER BY agent`,
      [timeZone],
    );
    const { rows: monthRows } = await client.query<{ month: string }>(`SELECT to_char(now() AT TIME ZONE $1, 'YYYY-MM') AS month`, [timeZone]);
    const byAgent = rows.map((row) => ({ agent: row.agent, calls: row.calls, inputTokens: Number(row.input_tokens), outputTokens: Number(row.output_tokens), cost: row.cost }));
    const total = await client.query<{ cost: string; calls: number; input_tokens: string; output_tokens: string }>(
      `SELECT coalesce(sum(cost), 0)::text AS cost, count(*)::int AS calls, coalesce(sum(input_tokens), 0)::text AS input_tokens, coalesce(sum(output_tokens), 0)::text AS output_tokens
         FROM ai.calls WHERE purpose_tag = 'app' AND created_at >= (date_trunc('month', now() AT TIME ZONE $1) AT TIME ZONE $1)`,
      [timeZone],
    );
    const sum = total.rows[0]!;
    return {
      month: monthRows[0]!.month,
      total: { agent: 'all', calls: sum.calls, inputTokens: Number(sum.input_tokens), outputTokens: Number(sum.output_tokens), cost: sum.cost },
      byAgent,
    };
  }

  /** Everything the AI & agents page shows. */
  async view(company: CompanyContext) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const facts = await this.companyFacts(client, company.tenantId);
      const providers = this.holder.chain();
      // WD-228: clients see whether AI is available, never the provider, model, region, tokens or cost.
      const settings = await this.company(client);
      return {
        aiAvailable: providers.length > 0 && this.holder.primary().id !== 'off',
        companyCountry: facts.country,
        currency: facts.currency,
        timeZone: facts.timeZone,
        settings: { piiRedaction: settings.piiRedaction },
        agents: await this.agents(client),
      };
    });
  }

  /**
   * { piiRedaction? } — WD-228: the processing region and the monthly AI budget are the platform's
   * (server settings), not the client's: a client cannot change them here.
   */
  async updateCompany(company: CompanyContext, body: unknown) {
    const input = objectWithOnly(body, ['piiRedaction']);
    const problems: { field: string; code: 'field_invalid' | 'invalid_choice' }[] = [];
    if (input.piiRedaction !== undefined && typeof input.piiRedaction !== 'boolean') problems.push({ field: 'piiRedaction', code: 'field_invalid' });
    if (input.aiProcessing !== undefined && input.aiProcessing !== 'in-region-only' && input.aiProcessing !== 'allow-outside-region') problems.push({ field: 'aiProcessing', code: 'invalid_choice' });
    if (input.monthlyBudget !== undefined && input.monthlyBudget !== null && !(typeof input.monthlyBudget === 'string' && BUDGET.test(input.monthlyBudget))) {
      problems.push({ field: 'monthlyBudget', code: 'field_invalid' });
    }
    if (problems.length) throw ApiError.invalidFields(problems);
    await this.database.inTenant(company.tenantId, async (client) => {
      const before = await this.company(client);
      const { rows } = await client.query<{ monthly_budget: string | null }>('SELECT monthly_budget FROM ai.company_settings FOR UPDATE');
      const storedBudget = rows[0]?.monthly_budget ?? null;
      const after = {
        piiRedaction: (input.piiRedaction as boolean | undefined) ?? before.piiRedaction,
        aiProcessing: (input.aiProcessing as AiProcessing | undefined) ?? before.aiProcessing,
        monthlyBudget: input.monthlyBudget === undefined ? storedBudget : input.monthlyBudget === null ? null : twoDecimals(input.monthlyBudget as string),
      };
      await client.query(
        `INSERT INTO ai.company_settings (tenant_id, pii_redaction, ai_processing, monthly_budget, updated_by, updated_at)
         VALUES ($1, $2, $3, $4, $5, now())
         ON CONFLICT (tenant_id) DO UPDATE SET pii_redaction = $2, ai_processing = $3, monthly_budget = $4, updated_by = $5, updated_at = now()`,
        [company.tenantId, after.piiRedaction, after.aiProcessing, after.monthlyBudget, company.userId],
      );
      const now = await this.company(client);
      await this.audit.record(client, {
        action: 'update',
        record: { type: 'ai_settings', id: company.tenantId, label: 'AI settings' },
        before: { piiRedaction: before.piiRedaction, aiProcessing: before.aiProcessing, monthlyBudget: before.monthlyBudget },
        after: { piiRedaction: now.piiRedaction, aiProcessing: now.aiProcessing, monthlyBudget: now.monthlyBudget },
      });
    });
    return this.view(company);
  }

  /** { enabled?, autonomy?, dailyActions?, dailySends?, dailySpend? } for one agent. */
  async updateAgent(company: CompanyContext, agentKey: string, body: unknown) {
    if (!isAgentKey(agentKey)) throw ApiError.notFound();
    if (agentKey === COMPLIANCE_GUARD) throw new ApiError(409, 'compliance_guard_locked');
    const input = objectWithOnly(body, ['enabled', 'autonomy', 'dailyActions', 'dailySends', 'dailySpend']);
    const problems: { field: string; code: 'field_invalid' | 'invalid_choice' }[] = [];
    if (input.enabled !== undefined && typeof input.enabled !== 'boolean') problems.push({ field: 'enabled', code: 'field_invalid' });
    if (input.autonomy !== undefined && !(AUTONOMY as readonly unknown[]).includes(input.autonomy)) problems.push({ field: 'autonomy', code: 'invalid_choice' });
    const whole = (field: 'dailyActions' | 'dailySends', max: number) => {
      const value = input[field];
      if (value !== undefined && !(Number.isInteger(value) && (value as number) >= 0 && (value as number) <= max)) problems.push({ field, code: 'field_invalid' });
    };
    whole('dailyActions', 10_000);
    whole('dailySends', 10_000_000);
    if (input.dailySpend !== undefined && !(typeof input.dailySpend === 'string' && SPEND.test(input.dailySpend))) problems.push({ field: 'dailySpend', code: 'field_invalid' });
    if (problems.length) throw ApiError.invalidFields(problems);
    await this.database.inTenant(company.tenantId, async (client) => {
      await client.query('SELECT 1 FROM ai.agent_settings WHERE agent = $1 FOR UPDATE', [agentKey]);
      const before = await this.agent(client, agentKey);
      const after = {
        enabled: (input.enabled as boolean | undefined) ?? before.enabled,
        autonomy: (input.autonomy as Autonomy | undefined) ?? before.autonomy,
        dailyActions: (input.dailyActions as number | undefined) ?? before.dailyActions,
        dailySends: (input.dailySends as number | undefined) ?? before.dailySends,
        dailySpend: input.dailySpend === undefined ? before.dailySpend : twoDecimals(input.dailySpend as string),
      };
      await client.query(
        `INSERT INTO ai.agent_settings (tenant_id, agent, enabled, autonomy, daily_actions, daily_sends, daily_spend, updated_by, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())
         ON CONFLICT (tenant_id, agent) DO UPDATE SET enabled = $3, autonomy = $4, daily_actions = $5, daily_sends = $6, daily_spend = $7, updated_by = $8, updated_at = now()`,
        [company.tenantId, agentKey, after.enabled, after.autonomy, after.dailyActions, after.dailySends, after.dailySpend, company.userId],
      );
      const pick = (value: AgentSettings | typeof after) => ({
        enabled: value.enabled,
        autonomy: value.autonomy,
        dailyActions: value.dailyActions,
        dailySends: value.dailySends,
        dailySpend: value.dailySpend,
      });
      await this.audit.record(client, { action: 'update', record: { type: 'agent_settings', id: agentKey, label: AGENTS[agentKey].name }, before: pick(before), after: pick(after) });
    });
    return this.view(company);
  }
}
