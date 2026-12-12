// M27-06: AI test ideas (WD-388) — "Suggest test ideas" on the Experiments page and a campaign's A/B
// tab. The AI layer is asked through the gateway (the company's AI budget and data-region rules
// apply) with figures only — past tests, rates, channels, never contact data. When the AI is off,
// over budget or not allowed in the region, rule-based ideas from the same figures are shown,
// labelled as such. Ideas are suggestions only: nothing is created or started; each request is kept
// as an AI suggestion (ai.suggestions, target "test_ideas").
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { type Language, LANGUAGES } from '../../errors/messages.js';
import { AiGateway } from '../ai/ai-gateway.js';
import { SuggestionTargets } from '../ai/suggestion-targets.js';
import { SuggestionsService } from '../ai/suggestions.service.js';
import { AbTestsService } from '../campaigns/ab-tests.service.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { checkedIdeas, type Idea, type IdeaFacts, IDEA_KINDS, IDEA_METRICS, IDEA_REASONS, ruleIdeas } from './test-ideas.js';

export const TEST_IDEAS = 'test_ideas';
/** The reasons the AI chip may show (codes; the page has the words). */
const CHIP_REASONS = ['past_tests', 'no_past_tests', 'calculator'] as const;
const FALLBACK_CODES = new Set(['ai_off', 'ai_budget_reached', 'ai_region_not_allowed', 'ai_unavailable', 'ai_invalid_output']);

const SYSTEM = `You suggest what a marketing team should A/B test next, from the figures of their past tests.
Answer with one JSON object: {"ideas":[{"kind":…,"metric":…,"hypothesis":…,"variants":[…],"why":…,"reason":…}],"confidence":0–1,"reasons":[codes]}.
Up to 3 ideas. kind is one of ${IDEA_KINDS.join(', ')}; metric one of ${IDEA_METRICS.join(', ')}; reason one of ${IDEA_REASONS.join(', ')}.
hypothesis: one sentence; variants: 2–4 short descriptions; why: one sentence based on the figures. Write in the language asked.
Never invent figures and never suggest sending anything: these are suggestions a person may use.`;
const SCHEMA = {
  type: 'object',
  properties: {
    ideas: { type: 'array', items: { type: 'object', properties: { kind: { enum: [...IDEA_KINDS] }, metric: { enum: [...IDEA_METRICS] }, hypothesis: { type: 'string' }, variants: { type: 'array', items: { type: 'string' } }, why: { type: 'string' }, reason: { enum: [...IDEA_REASONS] } } } },
    confidence: { type: 'number' },
    reasons: { type: 'array', items: { enum: [...CHIP_REASONS] } },
  },
};
const LANGUAGE_NAME: Record<Language, string> = { en: 'English', ar: 'Arabic', hi: 'Hindi' };

@Injectable()
export class TestIdeasService implements OnModuleInit {
  private readonly logger = new Logger('TestIdeas');

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AiGateway) private readonly gateway: AiGateway,
    @Inject(SuggestionsService) private readonly suggestions: SuggestionsService,
    @Inject(SuggestionTargets) private readonly targets: SuggestionTargets,
    @Inject(AbTestsService) private readonly abTests: AbTestsService,
  ) {}

  onModuleInit(): void {
    // A test idea changes nothing by itself: "Use this idea" opens a Draft the person saves and starts.
    this.targets.register({
      type: TEST_IDEAS,
      permission: 'campaigns:edit',
      check: (value) => value,
      apply: async () => ({}),
      revert: async () => undefined,
      describe: (value) => `${Array.isArray((value as { ideas?: unknown[] })?.ideas) ? (value as { ideas: unknown[] }).ideas.length : 0} test ideas`,
    });
  }

  /** The figures the ideas come from (no contact data). */
  private async facts(client: pg.PoolClient, company: CompanyContext, campaignId: string | null): Promise<IdeaFacts> {
    let channels: string[] = [];
    if (campaignId) {
      const campaign = (await client.query<{ channels: string[]; brand_id: string | null }>('SELECT channels, brand_id FROM campaigns.campaigns WHERE id = $1', [campaignId])).rows[0];
      if (!campaign || (campaign.brand_id ? !mayUseBrand(company, campaign.brand_id) : company.brandIds !== null)) throw ApiError.notFound();
      channels = campaign.channels;
    }
    const summaries = await this.abTests.summaries(client, company);
    const tests = summaries.map((s) => ({ variable: s.variable, channel: s.channel, metric: s.metric, status: s.status, winner: s.winner !== null, confidence: s.assessment?.confidence ?? null, lift: s.assessment?.lift?.relative ?? null }));
    if (!campaignId) channels = [...new Set(summaries.map((s) => s.channel))];
    const { rows } = await client.query<{ kind: 'journey' | 'page' | 'offer'; n: number; brand_id: string }>(`SELECT kind, brand_id, count(*)::int AS n FROM experiments.tests GROUP BY kind, brand_id`);
    const otherTests = { journey: 0, page: 0, offer: 0 };
    for (const row of rows) if (mayUseBrand(company, row.brand_id)) otherTests[row.kind] += row.n;
    return { tests: tests.slice(0, 50), otherTests, channels, rates: {}, dailyPeople: null, campaign: campaignId !== null };
  }

  /** POST /v1/experiments/ideas (campaigns:edit): up to 3 ideas, from the AI or, failing that, the rules. */
  async suggest(company: CompanyContext, body: unknown, userLanguage: Language) {
    if (!can(company, 'campaigns:edit')) throw ApiError.forbidden();
    const raw = (typeof body === 'object' && body !== null && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
    for (const key of Object.keys(raw)) if (key !== 'campaignId' && key !== 'language') throw ApiError.invalidFields([{ field: key, code: 'field_invalid' }]);
    const campaignId = raw.campaignId === undefined || raw.campaignId === null ? null : String(raw.campaignId);
    if (campaignId !== null && !/^[0-9a-f-]{36}$/i.test(campaignId)) throw ApiError.notFound();
    const language: Language = LANGUAGES.includes(raw.language as Language) ? (raw.language as Language) : userLanguage;
    const facts = await this.database.inTenant(company.tenantId, (client) => this.facts(client, company, campaignId));

    let ideas: Idea[] = [];
    let source: 'ai' | 'rules' = 'ai';
    let fallback: string | null = null;
    let confidence = 0.6;
    let reasons: string[] = [];
    try {
      const answer = await this.gateway.complete({
        tenantId: company.tenantId,
        agent: 'analyst',
        purpose: 'suggest.test_ideas',
        system: SYSTEM,
        messages: [{ role: 'user', content: `Suggest up to 3 tests to run next${facts.campaign ? ' for this campaign (A/B kinds only)' : ''}. Write in ${LANGUAGE_NAME[language]}.` }],
        data: [{ label: 'test_figures', text: JSON.stringify(facts) }],
        json: true,
        schema: SCHEMA,
        validate: (value) => checkedIdeas(value, facts).length > 0,
        maxTokens: 1200,
        meta: { facts, language },
      });
      const json = answer.json as { confidence?: unknown; reasons?: unknown };
      ideas = checkedIdeas(answer.json, facts);
      confidence = typeof json.confidence === 'number' && Number.isFinite(json.confidence) ? Math.min(1, Math.max(0, json.confidence)) : 0.6;
      reasons = (Array.isArray(json.reasons) ? json.reasons : []).filter((code): code is string => (CHIP_REASONS as readonly unknown[]).includes(code)).slice(0, 4);
      if (answer.flags.includes('instruction_like')) {
        reasons.unshift('flagged');
        confidence = Math.min(confidence, 0.5);
      }
    } catch (error) {
      const code = error instanceof ApiError ? error.code : 'ai_unavailable';
      if (!FALLBACK_CODES.has(code)) this.logger.warn(`Test ideas fell back to the rules: ${(error as Error).message.split('\n')[0]}`);
      source = 'rules';
      fallback = FALLBACK_CODES.has(code) ? code : 'ai_unavailable';
      ideas = ruleIdeas(facts, language);
      confidence = 0;
      reasons = ['rules'];
    }
    const saved = await this.database.inTenant(company.tenantId, (client) =>
      this.suggestions.create(client, company, {
        agent: 'analyst',
        targetType: TEST_IDEAS,
        targetId: campaignId ?? company.tenantId,
        field: 'ideas',
        proposed: { source, fallback, language, ideas },
        confidence,
        reasons: reasons.map((code) => ({ code, params: {} })),
      }),
    );
    return { suggestionId: saved.id, source, fallback, confidence: source === 'ai' ? confidence : null, reasons, language, ideas };
  }
}
