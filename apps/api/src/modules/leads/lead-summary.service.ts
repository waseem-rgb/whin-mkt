// M08-05 / M08-09: the Lead agent's words about a lead, in the reader's language (AI chip):
//  - the summary of interest and activity (forms, opens / clicks, replies, visits, score history),
//    on demand and cached per language until the lead has new activity;
//  - the one-line summary in the lead inbox (need, budget, urgency), made for the visible leads
//    that have none yet, cached the same way.
// The facts are always masked before the model sees them (names, emails and numbers replaced;
// WD-70), whatever the company's redaction setting: leads are personal data.
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { AgentsService } from '../ai/agents.service.js';
import { AiGateway } from '../ai/ai-gateway.js';
import { Redactor } from '../ai/redaction.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';

type Language = 'en' | 'ar' | 'hi';
const LANGUAGE_NAMES: Record<Language, string> = { en: 'English', ar: 'Arabic', hi: 'Hindi' };
const SUMMARY_SYSTEM =
  'You are the Lead agent of WHIN-MKT. Summarise for a salesperson, in 2 to 4 short sentences, what this lead is interested in and what they did (source, forms, emails opened or clicked, replies, visits, score changes). ' +
  'Use only the facts given; never invent names, numbers or contact details. Answer with one JSON object: {"summary":"..."}.';
const LINE_SYSTEM =
  'You are the Lead agent of WHIN-MKT. From the facts about one lead, say in one line what they need, their budget and how urgent it is. Use "not said" (in the answer language) when a fact is missing. ' +
  'Answer with one JSON object: {"need":"...","budget":"...","urgency":"...","line":"<one line, at most 140 characters>"}.';

type FactsRow = { id: string; brand_id: string; source: string; stage: string; status: string; score: number; details: Record<string, string>; contact_id: string | null; display_name: string | null; first_name: string | null; last_name: string | null; ai_line: Record<string, unknown>; ai_summary: Record<string, unknown> };

@Injectable()
export class LeadSummaryService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AiGateway) private readonly gateway: AiGateway,
    @Inject(AgentsService) private readonly agents: AgentsService,
  ) {}

  private languageOf(value: unknown, fallback: Language): Language {
    return value === 'en' || value === 'ar' || value === 'hi' ? value : fallback;
  }

  private async facts(client: pg.PoolClient, row: FactsRow, now: Date, withActivity: boolean) {
    const names = [row.display_name, row.first_name, row.last_name].filter((name): name is string => !!name && name !== 'erased');
    const redactor = new Redactor(names);
    const clean = (text: string | undefined) => (text ? redactor.redact(text).slice(0, 300) : null);
    const facts: Record<string, unknown> = {
      source: row.source,
      stage: row.stage,
      status: row.status,
      score: row.score,
      need: clean(row.details.need),
      budget: clean(row.details.budget),
      urgency: clean(row.details.urgency),
      message: clean(row.details.message),
    };
    if (withActivity && row.contact_id) {
      const activity = await client.query<{ type: string; count: number }>(
        `SELECT type, count(*)::int AS count FROM contacts.events WHERE contact_id = $1 AND occurred_at > $2::timestamptz - interval '90 days' GROUP BY type`,
        [row.contact_id, now],
      );
      facts.activity = Object.fromEntries(activity.rows.map((item) => [item.type, item.count]));
      const replies = await client.query<{ count: number }>(`SELECT count(*)::int AS count FROM messaging.inbound_messages WHERE contact_id = $1 AND received_at > $2::timestamptz - interval '90 days'`, [row.contact_id, now]);
      if (replies.rows[0]!.count) (facts.activity as Record<string, number>).replies = replies.rows[0]!.count;
      const history = await client.query<{ score_before: number; score_after: number; trigger: string }>('SELECT score_before, score_after, trigger FROM scoring.history WHERE contact_id = $1 ORDER BY seq DESC LIMIT 5', [row.contact_id]);
      facts.scoreChanges = history.rows.length;
      facts.scoreHistory = history.rows.map((item) => `${item.score_before}→${item.score_after} (${item.trigger})`);
    }
    return { facts, names };
  }

  private async row(client: pg.PoolClient, id: string): Promise<FactsRow | null> {
    const { rows } = await client.query<FactsRow>(
      `SELECT r.id, r.brand_id, r.source, r.stage, r.status, r.score, r.details, r.contact_id, c.display_name, c.first_name, c.last_name, r.ai_line, r.ai_summary
         FROM pipeline.records r LEFT JOIN contacts.contacts c ON c.id = r.contact_id WHERE r.id = $1 AND r.kind = 'lead'`,
      [id],
    );
    return rows[0] ?? null;
  }

  /** POST /v1/leads/:id/summary { language?, refresh? }: the cached summary, or a new one. */
  async summary(company: CompanyContext, id: string, body: unknown, userLanguage: Language, now = new Date()) {
    if (!can(company, 'agents:use') || !can(company, 'campaigns:view')) throw ApiError.forbidden();
    const input = objectWithOnly(body ?? {}, ['language', 'refresh']);
    const language = this.languageOf(input.language, userLanguage);
    if (!isUuid(id)) throw ApiError.notFound();
    const prepared = await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.row(client, id);
      if (!row || !mayUseBrand(company, row.brand_id)) throw ApiError.notFound();
      const cached = row.ai_summary[language] as { text: string; at: string } | undefined;
      if (cached && input.refresh !== true) return { cached };
      return { cached: null, ...(await this.facts(client, row, now, true)) };
    });
    if (prepared.cached) return { text: prepared.cached.text, at: prepared.cached.at, language, cached: true };
    await this.agents.ensureFeature(company, 'lead', 'leads.summary');
    const answer = await this.gateway.complete({
      tenantId: company.tenantId,
      agent: 'lead',
      purpose: 'summarise.lead',
      system: `${SUMMARY_SYSTEM}\nWrite in ${LANGUAGE_NAMES[language]} (${language}).`,
      messages: [{ role: 'user', content: 'Summarise this lead for sales.' }],
      data: [{ label: 'lead_facts', text: JSON.stringify(prepared.facts) }],
      knownNames: prepared.names,
      json: true,
      validate: (value: unknown) => typeof (value as { summary?: unknown } | null)?.summary === 'string' && (value as { summary: string }).summary.trim().length > 0,
      maxTokens: 400,
      meta: { facts: prepared.facts, language },
    });
    const text = String((answer.json as { summary: string }).summary).trim().slice(0, 1500);
    const at = now.toISOString();
    await this.database.inTenant(company.tenantId, (client) => client.query(`UPDATE pipeline.records SET ai_summary = ai_summary || jsonb_build_object($2::text, jsonb_build_object('text', $3::text, 'at', $4::text)) WHERE id = $1`, [id, language, text, at]));
    return { text, at, language, cached: false };
  }

  /** POST /v1/leads/lines { ids, language? }: one-line summaries for the visible leads that have none yet (at most 25 a call). */
  async lines(company: CompanyContext, body: unknown, userLanguage: Language, now = new Date()) {
    if (!can(company, 'agents:use') || !can(company, 'campaigns:view')) throw ApiError.forbidden();
    const input = objectWithOnly(body ?? {}, ['ids', 'language']);
    const language = this.languageOf(input.language, userLanguage);
    if (!Array.isArray(input.ids) || input.ids.length > 25 || !input.ids.every(isUuid)) throw ApiError.invalidFields([{ field: 'ids', code: 'field_invalid' }]);
    const todo = await this.database.inTenant(company.tenantId, async (client) => {
      const out: { id: string; facts: Record<string, unknown>; names: string[] }[] = [];
      for (const id of new Set(input.ids as string[])) {
        const row = await this.row(client, id);
        if (!row || !mayUseBrand(company, row.brand_id) || row.ai_line[language]) continue;
        out.push({ id, ...(await this.facts(client, row, now, false)) });
      }
      return out;
    });
    const made: Record<string, { text: string; need: string; budget: string; urgency: string }> = {};
    if (!todo.length) return { items: made, language };
    await this.agents.ensureFeature(company, 'lead', 'leads.line');
    for (const item of todo) {
      const answer = await this.gateway.complete({
        tenantId: company.tenantId,
        agent: 'lead',
        purpose: 'summarise.lead_line',
        system: `${LINE_SYSTEM}\nWrite in ${LANGUAGE_NAMES[language]} (${language}).`,
        messages: [{ role: 'user', content: 'One line about this lead: need, budget, urgency.' }],
        data: [{ label: 'lead_facts', text: JSON.stringify(item.facts) }],
        knownNames: item.names,
        json: true,
        validate: (value: unknown) => typeof (value as { line?: unknown } | null)?.line === 'string',
        maxTokens: 200,
        meta: { facts: item.facts, language },
      });
      const json = answer.json as { need?: unknown; budget?: unknown; urgency?: unknown; line: string };
      const text = (value: unknown) => (typeof value === 'string' ? value.trim().slice(0, 120) : '');
      const line = { text: json.line.trim().slice(0, 200), need: text(json.need), budget: text(json.budget), urgency: text(json.urgency), at: now.toISOString() };
      made[item.id] = line;
      await this.database.inTenant(company.tenantId, (client) => client.query(`UPDATE pipeline.records SET ai_line = ai_line || jsonb_build_object($2::text, $3::jsonb) WHERE id = $1`, [item.id, language, JSON.stringify(line)]));
    }
    return { items: made, language };
  }
}
