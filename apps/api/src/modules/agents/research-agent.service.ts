// M29-03 the Research agent (WD-426): a topic and a country (India or the UAE) → a research brief of
// competitors with their positioning, rising trends and keywords with relative interest, from
// PRACTICE sources only (deterministic sample data, no paid search API), every figure labelled
// "Practice data". The brief is saved per company (through a tool and the policy) with up to two
// suggested learnings the agent may keep in memory (memory.remember: the policy applies).
import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { ToolRegistry } from '../ai/tool-registry.js';
import { AuditService } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import { AgentLoopService } from './loop.service.js';
import { normaliseTopic, practiceResearch, RESEARCH_COUNTRIES, type ResearchCountry, suggestedLearnings } from './research-practice.js';

export type ResearchBriefView = {
  id: string;
  topic: string;
  country: string;
  practice: true;
  competitors: unknown[];
  trends: unknown[];
  keywords: unknown[];
  learnings: string[];
  runId: string | null;
  createdBy: string;
  createdAt: string;
};

/** Reads the run's form (pure; ApiError 400). */
export function readResearch(body: unknown): { topic: string; country: ResearchCountry } {
  const input = objectWithOnly(body ?? {}, ['topic', 'country']);
  const problems: { field: string; code: 'field_invalid' }[] = [];
  const topic = typeof input.topic === 'string' ? normaliseTopic(input.topic) : '';
  if (topic.length < 2) problems.push({ field: 'topic', code: 'field_invalid' });
  const country = (input.country ?? 'IN') as ResearchCountry;
  if (!(RESEARCH_COUNTRIES as readonly unknown[]).includes(country)) problems.push({ field: 'country', code: 'field_invalid' });
  if (problems.length) throw ApiError.invalidFields(problems);
  return { topic, country };
}

@Injectable()
export class ResearchAgentService implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(ToolRegistry) private readonly registry: ToolRegistry,
    @Inject(AgentLoopService) private readonly loop: AgentLoopService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  onModuleInit() {
    this.registry.register<{ topic: string; country: string }>({
      name: 'research.practiceSources',
      description: 'Practice market research for a topic and country (India or the UAE): competitors, trends and keywords. Made-up sample data, always labelled "Practice data"; no paid search service.',
      agentScope: ['research'],
      permission: 'analytics:view',
      kind: 'read',
      inputSchema: { type: 'object', properties: { topic: { type: 'string', maxLength: 80 }, country: { enum: [...RESEARCH_COUNTRIES] } }, required: ['topic', 'country'], additionalProperties: false },
      handler: async (_context, input) => practiceResearch(input.topic, input.country as ResearchCountry),
    });

    this.registry.register<{ topic: string; country: string; learnings?: string[] }>({
      name: 'research.saveBrief',
      description: 'Save the research brief (practice data) for the company, with suggested learnings.',
      agentScope: ['research'],
      permission: 'campaigns:edit',
      kind: 'write',
      actionType: 'draft',
      inputSchema: {
        type: 'object',
        properties: { topic: { type: 'string', maxLength: 80 }, country: { enum: [...RESEARCH_COUNTRIES] }, learnings: { type: 'array', maxItems: 2, items: { type: 'string', maxLength: 300 } } },
        required: ['topic', 'country'],
        additionalProperties: false,
      },
      preview: (input) => ({ wouldSaveBrief: input.topic, country: input.country, practice: true }),
      handler: async ({ company, runId }, input) => {
        const research = practiceResearch(input.topic, input.country as ResearchCountry);
        return this.database.inTenant(company.tenantId, async (client) => {
          const { rows } = await client.query<{ id: string }>(
            `INSERT INTO agents.research_briefs (topic, country, brief, learnings, run_id, created_by, created_by_name) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
            [research.topic, research.country, JSON.stringify(research), JSON.stringify(input.learnings ?? []), runId, company.userId, company.userName.slice(0, 200)],
          );
          await this.audit.record(client, { action: 'create', record: { type: 'research_brief', id: rows[0]!.id, label: `${research.topic} (${research.country})` }, after: { topic: research.topic, country: research.country, practice: true } });
          return { id: rows[0]!.id, topic: research.topic, practice: true };
        });
      },
      undoData: (_input, output) => ({ id: (output as { id: string }).id }),
      undo: async (context, data) => {
        // M29 fix: undoing deletes the brief, so it needs plan:edit like deleting it (remove()).
        if (!can(context.company, 'plan:edit')) throw ApiError.forbidden();
        const id = (data as { id: string }).id;
        const { rowCount } = await context.client!.query(`DELETE FROM agents.research_briefs WHERE id = $1`, [id]);
        if (rowCount) await this.audit.record(context.client!, { action: 'delete', record: { type: 'research_brief', id, label: 'research brief' }, after: { undo: true } });
        return { removed: Boolean(rowCount) };
      },
    });

    this.loop.register({
      agent: 'research',
      max: 4,
      fields: [
        { key: 'topic', kind: 'text', required: true },
        { key: 'country', kind: 'select', options: [...RESEARCH_COUNTRIES], default: 'IN' },
      ],
      params: (body) => readResearch(body),
      goal: (params) => `Research ${String(params.topic)} in ${String(params.country)} (practice data)`,
      candidates: async (_company, params) => {
        const { topic, country } = params as { topic: string; country: ResearchCountry };
        const research = practiceResearch(topic, country);
        const learnings = suggestedLearnings(research);
        return [
          { key: 'sources', tool: 'research.practiceSources', input: { topic, country }, title: 'Read the practice sources', reason: 'Competitors, trends and keywords for the topic, from practice data only.' },
          { key: 'brief', tool: 'research.saveBrief', input: { topic, country, learnings }, title: 'Save the research brief', reason: `${research.competitors.length} practice competitors, ${research.trends.length} rising trends and ${research.keywords.length} keywords to keep for the team.` },
          ...learnings.map((text, index) => ({ key: `learn-${index + 1}`, tool: 'memory.remember', input: { text }, title: 'Keep a learning in memory', reason: 'A practice-data learning the other agents can use (labelled practice).' })),
        ];
      },
      instructions: 'Read the sources, save the brief, then keep the learnings that matter. Everything here is practice data: say so.',
    });
  }

  /** GET /v1/agents/research/briefs: the company's research briefs (agents:use). */
  async list(company: CompanyContext) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query(`SELECT * FROM agents.research_briefs ORDER BY created_at DESC LIMIT 50`);
      return { items: rows.map(view), canDelete: can(company, 'plan:edit') };
    });
  }

  async get(company: CompanyContext, id: string) {
    if (!isUuid(id)) throw ApiError.notFound();
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = (await client.query(`SELECT * FROM agents.research_briefs WHERE id = $1`, [id])).rows[0];
      if (!row) throw ApiError.notFound();
      return view(row);
    });
  }

  /** DELETE /v1/agents/research/briefs/:id (plan:edit; audited). */
  async remove(company: CompanyContext, id: string) {
    if (!isUuid(id)) throw ApiError.notFound();
    await this.database.inTenant(company.tenantId, async (client) => {
      const row = (await client.query<{ topic: string; country: string }>(`DELETE FROM agents.research_briefs WHERE id = $1 RETURNING topic, country`, [id])).rows[0];
      if (!row) throw ApiError.notFound();
      await this.audit.record(client, { action: 'delete', record: { type: 'research_brief', id, label: `${row.topic} (${row.country})` }, before: { topic: row.topic, country: row.country } });
    });
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function view(row: any): ResearchBriefView {
  return {
    id: row.id,
    topic: row.topic,
    country: row.country,
    practice: true,
    competitors: row.brief?.competitors ?? [],
    trends: row.brief?.trends ?? [],
    keywords: row.brief?.keywords ?? [],
    learnings: row.learnings ?? [],
    runId: row.run_id,
    createdBy: row.created_by_name,
    createdAt: new Date(row.created_at).toISOString(),
  };
}
