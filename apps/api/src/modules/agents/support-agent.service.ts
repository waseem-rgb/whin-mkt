// M29-06 the Support-to-Marketing agent (WD-428): what customers wrote in the last 30 days (WhatsApp
// and SMS replies in the inbox, survey comments) → themes as words and counts only (personal data
// masked and dropped in code, before anything reaches the model; nothing about a person is kept).
// Per theme it proposes, through tools and the policy: an FAQ email draft and a campaign idea (a
// Draft campaign); once per run, a segment of the people who wrote to us, by rule (consent filter
// on). Nothing is sent.
import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { Database } from '../../database/database.js';
import { ToolRegistry } from '../ai/tool-registry.js';
import { mayUseBrand, type CompanyContext } from '../identity/session-context.js';
import { commentsOf } from '../surveys/survey-rules.js';
import { type Candidate, AgentLoopService } from './loop.service.js';
import { faqBody, type Theme, THEME_DAYS, themesOf, WROTE_IN_NAME, WROTE_IN_RULES } from './support-themes.js';

const TEXTS_MAX = 1000;

export type SupportThemes = { days: number; texts: number; themes: Theme[] };

@Injectable()
export class SupportAgentService implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(ToolRegistry) private readonly registry: ToolRegistry,
    @Inject(AgentLoopService) private readonly loop: AgentLoopService,
  ) {}

  onModuleInit() {
    this.registry.register<Record<string, never>>({
      name: 'support.themes',
      description: `What customers asked about in the last ${THEME_DAYS} days (inbox replies and survey comments): words and counts only, no text and no people.`,
      agentScope: ['support'],
      permission: 'analytics:view',
      kind: 'read',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      handler: async ({ company }) => this.themes(company),
    });

    this.loop.register({
      agent: 'support',
      max: 8,
      schedulable: true,
      fields: [],
      params: () => ({}),
      goal: () => `Turn what customers asked in the last ${THEME_DAYS} days into marketing proposals`,
      candidates: async (company, _params, language) => {
        const found = await this.themes(company);
        const facts = await this.facts(company);
        return supportCandidates(found, { ...facts, language });
      },
      instructions: 'Propose content that answers what many people asked, most-asked first. Only words and counts are given: never guess who asked.',
    });
  }

  /** The themes of the last 30 days, for what the person may see (pure counting after masking). */
  async themes(company: CompanyContext): Promise<SupportThemes> {
    return this.database.inTenant(company.tenantId, async (client) => {
      const params: unknown[] = [THEME_DAYS];
      const brands = company.brandIds === null ? 'true' : (params.push(company.brandIds), `x.brand_id = ANY($${params.length}::uuid[])`);
      const replies = await client.query<{ text: string; names: string[] | null }>(
        `SELECT x.text, ARRAY[c.display_name, c.first_name, c.last_name] AS names
           FROM messaging.inbound_messages x LEFT JOIN contacts.contacts c ON c.id = x.contact_id
          WHERE x.received_at >= now() - make_interval(days => $1) AND x.kind = 'text' AND x.text IS NOT NULL AND x.keyword IS NULL AND ${brands}
          ORDER BY x.received_at DESC LIMIT ${TEXTS_MAX}`,
        params,
      );
      const responses = await client.query<{ questions: never; answers: never; names: string[] | null }>(
        `SELECT x.questions, r.answers, ARRAY[c.display_name, c.first_name, c.last_name] AS names
           FROM surveys.responses r JOIN surveys.surveys x ON x.id = r.survey_id LEFT JOIN contacts.contacts c ON c.id = r.contact_id
          WHERE r.submitted_at >= now() - make_interval(days => $1) AND ${brands}
          ORDER BY r.submitted_at DESC LIMIT ${TEXTS_MAX}`,
        params,
      );
      const texts = [...replies.rows.map((row) => row.text), ...responses.rows.flatMap((row) => commentsOf(row.questions, row.answers))].slice(0, TEXTS_MAX).map((text) => text.slice(0, 1000));
      const names = [...replies.rows, ...responses.rows].flatMap((row) => row.names ?? []).filter((name): name is string => !!name && name !== 'erased');
      return { days: THEME_DAYS, texts: texts.length, themes: themesOf(texts, names) };
    });
  }

  private async facts(company: CompanyContext): Promise<{ brandId: string | null; segmentExists: boolean }> {
    return this.database.inTenant(company.tenantId, async (client) => {
      const brandId = (await client.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE status = 'active' ORDER BY created_at, name`)).rows.map((row) => row.id).find((id) => mayUseBrand(company, id)) ?? null;
      const segmentExists = Boolean((await client.query(`SELECT 1 FROM segments.segments WHERE kind = 'segment' AND status = 'active' AND lower(name) = lower($1)`, [WROTE_IN_NAME])).rowCount);
      return { brandId, segmentExists };
    });
  }
}

/** The proposals (pure): per theme (at most 3) an FAQ draft and a campaign idea; one segment by rule. */
export function supportCandidates(found: SupportThemes, facts: { brandId: string | null; segmentExists: boolean; language: string }): Candidate[] {
  if (!found.themes.length) return [];
  const out: Candidate[] = [
    { key: 'themes', tool: 'support.themes', input: {}, title: 'Read the themes', reason: `${found.texts} messages and comments in the last ${found.days} days; ${found.themes.length} themes by how many mention them.` },
  ];
  for (const [index, theme] of found.themes.slice(0, 3).entries()) {
    const n = index + 1;
    const about = `${theme.count} messages and comments mention "${theme.term}".`;
    if (facts.brandId) {
      out.push({
        key: `faq-${n}`,
        tool: 'content.draftMessage',
        input: { brandId: facts.brandId, channel: 'email', language: facts.language, name: `FAQ: ${theme.term}`.slice(0, 120), body: faqBody(theme.term) },
        title: `An FAQ email draft about "${theme.term}"`,
        reason: `${about} A draft with the answers left for a person to write.`,
      });
    }
    out.push({
      key: `idea-${n}`,
      tool: 'campaigns.draft',
      input: { name: `Answer: ${theme.term}`.slice(0, 120), objective: 'retention', channels: ['email'], message: `Customers keep asking about ${theme.term}: answer it in our content.`, ...(facts.brandId ? { brandId: facts.brandId } : {}) },
      title: `A campaign idea about "${theme.term}" (Draft)`,
      reason: about,
    });
  }
  if (!facts.segmentExists) {
    out.push({
      key: 'segment',
      tool: 'segments.create',
      input: { name: WROTE_IN_NAME, description: `People who wrote to us in the last ${found.days} days (by rule; only those who gave consent).`, rules: WROTE_IN_RULES, marketableFor: ['email'] },
      title: 'A segment of the people who wrote to us',
      reason: `By rule (wrote to us in the last ${found.days} days), consent filter on; no list of who asked what is kept.`,
    });
  }
  return out;
}
