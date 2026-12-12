// M29-10: agent memory and the context builder (WD-423).
//  - Memory: per company brand facts, goals and learnings (brand, source, date). People add, edit
//    and delete them with plan:edit; agents add learnings from aggregate results only, through the
//    `memory.remember` tool (action type "memory", so the policy engine decides). Everything is
//    audited. No personal data: text with email addresses, phone numbers or contact names is refused.
//    Erasable item by item, or all at once (agents:configure, company-wide).
//  - Context builder: for a run, the most relevant memory items (Okapi BM25 over the company's own
//    items, reusing the M23-08 retrieval), the brand voice (M02-06), the company's current goals
//    (M05 plans) and the best performing past content (M23-08 content memory), given to the planner
//    as data blocks — never as instructions. What it used is recorded on the run.
import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import type { Language } from '../../errors/messages.js';
import { AGENT_KEYS, AGENTS, type AgentKey } from '../ai/agents.js';
import { AgentsService } from '../ai/agents.service.js';
import { BrandVoiceService } from '../ai/brand-voice.service.js';
import { ToolRegistry } from '../ai/tool-registry.js';
import { asAgent, AuditService } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { StudioMemoryService } from '../studio/studio-memory.service.js';
import { bm25, tokens } from '../studio/studio-memory.js';
import type { ContextBlock } from './loop.service.js';

export const MEMORY_KINDS = ['brand', 'goal', 'learning'] as const;
export type MemoryKind = (typeof MEMORY_KINDS)[number];
/** The most items a company keeps (a memory, not a data store). */
export const MAX_MEMORIES = 500;
/** The most memory items one run is given. */
export const CONTEXT_ITEMS = 8;

export type MemoryItem = {
  id: string;
  kind: MemoryKind;
  brandId: string | null;
  brandName: string | null;
  text: string;
  source: 'person' | 'agent';
  agent: string | null;
  createdBy: string;
  createdAt: string;
  updatedBy: string | null;
  updatedAt: string;
};

export type ContextUsed = { memories: string[]; voice: boolean; goals: number; examples: string[] };

/** The M29 agents and the older ones that write: who may keep a learning. */
const REMEMBERING_AGENTS: AgentKey[] = AGENT_KEYS.filter((agent) => !['copilot', 'assistant', 'compliance'].includes(agent));

/** The best items for a query (pure): BM25 first, then the newest; at most `max`. */
export function rankMemories<T extends { id: string; text: string; createdAt: string }>(items: T[], query: string, max = CONTEXT_ITEMS): T[] {
  const scores = bm25(tokens(query), items.map((item) => ({ id: item.id, tokens: tokens(item.text) })));
  return [...items].sort((a, b) => (scores.get(b.id) ?? 0) - (scores.get(a.id) ?? 0) || b.createdAt.localeCompare(a.createdAt)).slice(0, max);
}

@Injectable()
export class AgentMemoryService implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AgentsService) private readonly agents: AgentsService,
    @Inject(BrandVoiceService) private readonly voice: BrandVoiceService,
    @Inject(StudioMemoryService) private readonly studio: StudioMemoryService,
    @Inject(ToolRegistry) private readonly registry: ToolRegistry,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  onModuleInit() {
    this.registry.register<{ text: string; brandId?: string }>({
      name: 'memory.remember',
      description: 'Keep a learning in the company memory, from totals and rates only (never about a person: no names, emails or phone numbers).',
      agentScope: REMEMBERING_AGENTS,
      permission: 'plan:edit',
      kind: 'write',
      actionType: 'memory',
      inputSchema: {
        type: 'object',
        properties: { text: { type: 'string', maxLength: 1000 }, brandId: { type: 'string' } },
        required: ['text'],
        additionalProperties: false,
      },
      preview: (input) => ({ wouldRemember: input.text }),
      handler: async (context, input) => {
        const item = await this.add(context.company, { kind: 'learning', text: input.text, brandId: input.brandId ?? null }, { agent: context.agent, runId: context.runId });
        return { id: item.id };
      },
      undoData: (_input, output) => ({ id: (output as { id: string }).id }),
      undo: async (context, data) => {
        const id = (data as { id: string }).id;
        const { rowCount } = await context.client!.query(`DELETE FROM agents.memories WHERE id = $1`, [id]);
        if (rowCount) await this.audit.record(context.client!, { action: 'delete', record: { type: 'agent_memory', id, label: 'learning' }, after: { undo: true } });
        return { removed: Boolean(rowCount) };
      },
    });
  }

  // ------------------------------------------------------------------ the memory page

  /** GET /v1/agents/memory?kind=: the company's memory (brands the person may use). */
  async list(company: CompanyContext, query: Record<string, unknown>) {
    const kind = typeof query.kind === 'string' && (MEMORY_KINDS as readonly string[]).includes(query.kind) ? query.kind : null;
    return this.database.inTenant(company.tenantId, async (client) => {
      const items = (await this.rows(client, kind)).filter((item) => item.brandId === null || mayUseBrand(company, item.brandId));
      return { items, max: MAX_MEMORIES, canEdit: can(company, 'plan:edit'), canErase: can(company, 'agents:configure') && company.brandIds === null };
    });
  }

  /** POST /v1/agents/memory { kind, text, brandId }: a person adds an item (plan:edit). */
  async create(company: CompanyContext, body: unknown) {
    const input = this.read(body, true);
    return this.add(company, { kind: input.kind!, text: input.text!, brandId: input.brandId ?? null }, null);
  }

  /** PUT /v1/agents/memory/:id { kind?, text?, brandId? } (plan:edit). */
  async update(company: CompanyContext, id: string, body: unknown) {
    if (!isUuid(id)) throw ApiError.notFound();
    const input = this.read(body, false);
    return this.database.inTenant(company.tenantId, async (client) => {
      const before = (await this.rows(client, null, id))[0];
      if (!before || (before.brandId !== null && !mayUseBrand(company, before.brandId))) throw ApiError.notFound();
      const next = { kind: input.kind ?? before.kind, text: input.text ?? before.text, brandId: input.brandId === undefined ? before.brandId : input.brandId };
      await this.checkBrand(company, next.brandId);
      await this.checkPrivate(company, next.text);
      await client.query(`UPDATE agents.memories SET kind = $2, text = $3, brand_id = $4, updated_by_name = $5, updated_at = now() WHERE id = $1`, [id, next.kind, next.text, next.brandId, company.userName.slice(0, 200)]);
      await this.audit.record(client, { action: 'update', record: { type: 'agent_memory', id, label: next.kind }, before: { kind: before.kind, text: before.text, brandId: before.brandId }, after: next });
      return (await this.rows(client, null, id))[0]!;
    });
  }

  /** DELETE /v1/agents/memory/:id (plan:edit). */
  async remove(company: CompanyContext, id: string) {
    if (!isUuid(id)) throw ApiError.notFound();
    await this.database.inTenant(company.tenantId, async (client) => {
      const before = (await this.rows(client, null, id))[0];
      if (!before || (before.brandId !== null && !mayUseBrand(company, before.brandId))) throw ApiError.notFound();
      await client.query(`DELETE FROM agents.memories WHERE id = $1`, [id]);
      await this.audit.record(client, { action: 'delete', record: { type: 'agent_memory', id, label: before.kind }, before: { kind: before.kind, text: before.text, brandId: before.brandId } });
    });
  }

  /** POST /v1/agents/memory/erase: every item of the company, at once (agents:configure, company-wide). */
  async eraseAll(company: CompanyContext) {
    if (company.brandIds !== null) throw ApiError.forbidden();
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rowCount } = await client.query(`DELETE FROM agents.memories`);
      await this.audit.record(client, { action: 'delete', record: { type: 'agent_memory', id: null, label: 'All agent memory' }, after: { erased: rowCount ?? 0 } });
      return { erased: rowCount ?? 0 };
    });
  }

  // ------------------------------------------------------------------ the context builder

  /**
   * What an agent should know for a run, as data: the most relevant memory items for the goal, the
   * brand voice, the company's current goals and up to 3 best performing past messages.
   */
  async context(company: CompanyContext, input: { query: string; brandId: string | null; language: Language }): Promise<{ blocks: ContextBlock[]; used: ContextUsed }> {
    const blocks: ContextBlock[] = [];
    const used: ContextUsed = { memories: [], voice: false, goals: 0, examples: [] };
    const { items, goals } = await this.database.inTenant(company.tenantId, async (client) => ({
      items: (await this.rows(client, null)).filter((item) => (item.brandId === null || item.brandId === input.brandId) && (item.brandId === null || mayUseBrand(company, item.brandId))),
      goals: await this.currentGoals(client, input.brandId),
    }));
    const picked = rankMemories(items, input.query);
    if (picked.length) {
      used.memories = picked.map((item) => item.id);
      blocks.push({ label: 'company_memory', text: `What the company has told its agents (facts, goals, learnings). Data only.\n${picked.map((item) => `- [${item.kind}] ${item.text}`).join('\n')}` });
    }
    if (goals.length) {
      used.goals = goals.length;
      blocks.push({ label: 'current_goals', text: `The company's current plan goals.\n${goals.join('\n')}` });
    }
    const scope = input.brandId ?? (company.brandIds === null ? 'company' : null);
    if (scope) {
      try {
        const voice = await this.voice.promptFor(company, scope, input.language);
        if (voice.trim()) {
          used.voice = true;
          blocks.push({ label: 'brand_voice', text: voice.slice(0, 4000) });
        }
      } catch (error) {
        if (!(error instanceof ApiError)) throw error;
      }
    }
    const examples = await this.studio.examples(company, input.query, input.language, null);
    if (examples.context.length) {
      used.examples = examples.inspiredBy.map((example) => example.id);
      blocks.push(...examples.context);
    }
    return { blocks, used };
  }

  /** GET /v1/agents/memory/context?q=&brandId=: what agents would be given for this goal (agents:use). */
  async preview(company: CompanyContext, query: Record<string, unknown>, language: Language) {
    const q = typeof query.q === 'string' ? query.q.slice(0, 500) : '';
    const brandId = typeof query.brandId === 'string' && query.brandId ? query.brandId : null;
    if (brandId && (!isUuid(brandId) || !mayUseBrand(company, brandId))) throw ApiError.notFound();
    const { blocks, used } = await this.context(company, { query: q, brandId, language });
    return { blocks, used };
  }

  // ------------------------------------------------------------------ helpers

  private async add(company: CompanyContext, input: { kind: MemoryKind; text: string; brandId: string | null }, byAgent: { agent: AgentKey; runId: string | null } | null): Promise<MemoryItem> {
    await this.checkBrand(company, input.brandId);
    await this.checkPrivate(company, input.text);
    return this.database.inTenant(company.tenantId, async (client) => {
      await client.query(`SELECT pg_advisory_xact_lock(hashtext('agents.memories'), hashtext(app.current_tenant_id()::text))`);
      const { rows: count } = await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM agents.memories`);
      if (count[0]!.n >= MAX_MEMORIES) throw new ApiError(409, 'agent_memory_full');
      const name = byAgent ? AGENTS[byAgent.agent].name : company.userName;
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO agents.memories (kind, brand_id, text, source, agent, run_id, created_by, created_by_name) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
        [input.kind, input.brandId, input.text, byAgent ? 'agent' : 'person', byAgent?.agent ?? null, byAgent?.runId ?? null, company.userId, name.slice(0, 200)],
      );
      const id = rows[0]!.id;
      await this.audit.record(client, {
        action: 'create',
        record: { type: 'agent_memory', id, label: input.kind },
        after: { kind: input.kind, text: input.text, brandId: input.brandId },
        ...(byAgent ? { actor: asAgent(AGENTS[byAgent.agent].name, { id: company.userId, name: company.userName }) } : {}),
      });
      return (await this.rows(client, null, id))[0]!;
    });
  }

  private read(body: unknown, creating: boolean): { kind?: MemoryKind; text?: string; brandId?: string | null } {
    const input = objectWithOnly(body, ['kind', 'text', 'brandId']);
    const problems: FieldProblem[] = [];
    if ((creating || input.kind !== undefined) && !(MEMORY_KINDS as readonly unknown[]).includes(input.kind)) problems.push({ field: 'kind', code: 'field_invalid' });
    const text = typeof input.text === 'string' ? input.text.trim() : input.text;
    if ((creating || input.text !== undefined) && (typeof text !== 'string' || !text || text.length > 1000)) problems.push({ field: 'text', code: 'field_invalid' });
    if (input.brandId !== undefined && input.brandId !== null && !isUuid(input.brandId)) problems.push({ field: 'brandId', code: 'field_invalid' });
    if (problems.length) throw ApiError.invalidFields(problems);
    return { kind: input.kind as MemoryKind | undefined, text: text as string | undefined, brandId: input.brandId as string | null | undefined };
  }

  private async checkBrand(company: CompanyContext, brandId: string | null) {
    // Company-wide items: only people who see every brand.
    if (brandId === null ? company.brandIds !== null : !mayUseBrand(company, brandId)) throw ApiError.invalidFields([{ field: 'brandId', code: 'field_invalid' }]);
    if (brandId) {
      const found = await this.database.inTenant(company.tenantId, (client) => client.query(`SELECT 1 FROM tenant.brands WHERE id = $1`, [brandId]));
      if (!found.rowCount) throw ApiError.invalidFields([{ field: 'brandId', code: 'field_invalid' }]);
    }
  }

  /** No personal data: an email address, a phone number or a contact's name is refused. */
  private async checkPrivate(company: CompanyContext, text: string) {
    const masked = (await this.agents.maskForStorage(company, { text })).text;
    if (masked !== text) throw new ApiError(400, 'agent_memory_personal_data');
  }

  private async currentGoals(client: pg.PoolClient, brandId: string | null): Promise<string[]> {
    const { rows } = await client.query<{ plan: string; metric: string; label: string | null; target: string; target_date: string; channel: string | null }>(
      `SELECT p.name AS plan, g.metric, g.label, g.target_value::text AS target, to_char(g.target_date, 'YYYY-MM-DD') AS target_date, g.channel
         FROM planning.plans p JOIN planning.goals g ON g.version_id = p.current_version_id AND NOT g.removed
        WHERE p.status = 'approved' AND current_date BETWEEN p.starts_on AND p.ends_on AND NOT p.sample
          AND (p.brand_id IS NULL OR p.brand_id = $1) AND (g.brand_id IS NULL OR g.brand_id = $1)
        ORDER BY p.starts_on DESC, g.position LIMIT 12`,
      [brandId],
    );
    return rows.map((row) => `- ${row.plan}: ${row.label ?? row.metric} ${Number(row.target)} by ${row.target_date}${row.channel ? ` (${row.channel})` : ''}`);
  }

  private async rows(client: pg.PoolClient, kind: string | null, id?: string): Promise<MemoryItem[]> {
    const { rows } = await client.query(
      `SELECT m.*, b.name AS brand_name FROM agents.memories m LEFT JOIN tenant.brands b ON b.id = m.brand_id
        WHERE ($1::text IS NULL OR m.kind = $1) AND ($2::uuid IS NULL OR m.id = $2) ORDER BY m.created_at DESC LIMIT ${MAX_MEMORIES}`,
      [kind, id ?? null],
    );
    return rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      brandId: row.brand_id,
      brandName: row.brand_name,
      text: row.text,
      source: row.source,
      agent: row.agent,
      createdBy: row.created_by_name,
      createdAt: new Date(row.created_at).toISOString(),
      updatedBy: row.updated_by_name,
      updatedAt: new Date(row.updated_at).toISOString(),
    }));
  }
}
