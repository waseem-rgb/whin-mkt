// M08-04: "Suggest weights" (the AI chip in Settings › Lead scoring). The Lead agent looks at won
// and lost deals — built-in leads marked won / lost (ADR-0002) and, when the CRM link is on, the
// CRM's won / lost deal outcomes — and proposes new points for the model's rules, with reasons.
// Only counts go to the model (how often each rule matched won vs lost deals): no names, emails or
// phones (WD-66). A person Accepts, Changes or Dismisses; nothing changes until they accept, and
// Undo (30 s) puts the old points back. Accepting scores everyone again.
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { objectWithOnly } from '../contacts/contact-input.js';
import { AiGateway } from '../ai/ai-gateway.js';
import { AgentsService } from '../ai/agents.service.js';
import { SuggestionTargets } from '../ai/suggestion-targets.js';
import { type SuggestionReason, SuggestionsService, type SuggestionView } from '../ai/suggestions.service.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import { IntegrationsService } from '../integrations/integrations.service.js';
import { fitMatches, MAX_POINTS, ruleLabel, type ScoringRule } from './scoring-rules.js';
import { loadActivity, loadFacts } from './scoring-data.js';
import { ScoringService } from './scoring.service.js';
import type { Weight } from './scoring-weights-fake.js';

export const SCORING_WEIGHTS = 'scoring_weights';
/** Fewer won or lost deals than this: no suggestion (409 scoring_not_enough_deals). */
export const MIN_DEALS_EACH = 2;
export const WEIGHT_REASONS = ['won_more_often', 'lost_more_often', 'no_difference'] as const;

export { fakeScoringWeights, type RuleStat, type Weight } from './scoring-weights-fake.js';

const SYSTEM =
  'You are the Lead agent of WHIN-MKT. You get the rules of a lead scoring model and, for each rule, the share of won deals and of lost deals whose contact matched it. ' +
  'Propose new points (whole numbers from -100 to 100, never 0) only for rules worth changing: more points for rules that won deals match more often, fewer for rules lost deals match more often. ' +
  'Answer with one JSON object: {"weights":[{"ruleId":"...","points":<n>}],"confidence":<0 to 1>,"reasons":[{"code":"won_more_often|lost_more_often|no_difference","params":{"rule":"<rule label>","won":<percent>,"lost":<percent>}}]}.';

function cleanWeights(value: unknown): Weight[] | null {
  if (!Array.isArray(value) || !value.length || value.length > 50) return null;
  const out: Weight[] = [];
  for (const item of value) {
    const weight = item as { ruleId?: unknown; points?: unknown } | null;
    if (!weight || typeof weight.ruleId !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,39}$/.test(weight.ruleId)) return null;
    if (typeof weight.points !== 'number' || !Number.isInteger(weight.points) || weight.points === 0 || Math.abs(weight.points) > MAX_POINTS) return null;
    if (out.some((existing) => existing.ruleId === weight.ruleId)) return null;
    out.push({ ruleId: weight.ruleId, points: weight.points });
  }
  return out;
}

function cleanReasons(value: unknown): SuggestionReason[] {
  if (!Array.isArray(value)) return [];
  return value
    .slice(0, 5)
    .filter((item): item is { code: string; params?: Record<string, unknown> } => !!item && (WEIGHT_REASONS as readonly string[]).includes((item as { code?: string }).code ?? ''))
    .map((item) => {
      const params: Record<string, string | number> = {};
      if (typeof item.params?.rule === 'string') params.rule = item.params.rule.slice(0, 120);
      for (const key of ['won', 'lost'] as const) {
        const number = item.params?.[key];
        if (typeof number === 'number' && Number.isInteger(number) && number >= 0 && number <= 100) params[key] = number;
      }
      return { code: item.code, params };
    });
}

@Injectable()
export class ScoringWeightsSuggestions implements OnModuleInit {
  private readonly logger = new Logger('ScoringWeights');

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(SuggestionTargets) private readonly targets: SuggestionTargets,
    @Inject(SuggestionsService) private readonly suggestions: SuggestionsService,
    @Inject(AiGateway) private readonly gateway: AiGateway,
    @Inject(AgentsService) private readonly agents: AgentsService,
    @Inject(ScoringService) private readonly scoring: ScoringService,
    @Inject(IntegrationsService) private readonly integrations: IntegrationsService,
  ) {}

  onModuleInit(): void {
    this.targets.register({
      type: SCORING_WEIGHTS,
      // Changing the points by hand needs company:edit: so does accepting them.
      permission: 'company:edit',
      check: (value) => {
        const weights = cleanWeights(value);
        if (!weights) throw ApiError.invalidFields([{ field: 'value', code: 'field_invalid' }]);
        return weights;
      },
      apply: async (client, company, change) => {
        const before = await this.scoring.modelFor(client, company, change.targetId, true);
        const weights = cleanWeights(change.value) ?? [];
        if (weights.some((weight) => !before.rules.some((rule) => rule.id === weight.ruleId))) throw ApiError.invalidFields([{ field: 'value', code: 'invalid_choice' }]);
        const previous = before.rules.filter((rule) => weights.some((weight) => weight.ruleId === rule.id)).map((rule) => ({ ruleId: rule.id, points: rule.points }));
        const rules = before.rules.map((rule) => ({ ...rule, points: weights.find((weight) => weight.ruleId === rule.id)?.points ?? rule.points })) as ScoringRule[];
        await this.scoring.save(client, before, { name: before.name, mqlThreshold: before.mql_threshold, rules }, new Date(), { userId: company.userId, userName: company.userName }, { suggestedBy: change.agentName });
        return { before: previous };
      },
      revert: async (client, company, change) => {
        const model = await this.scoring.modelFor(client, company, change.targetId, true);
        const previous = cleanWeights((change.applied as { before?: unknown } | null)?.before) ?? [];
        const rules = model.rules.map((rule) => ({ ...rule, points: previous.find((weight) => weight.ruleId === rule.id)?.points ?? rule.points })) as ScoringRule[];
        await this.scoring.save(client, model, { name: model.name, mqlThreshold: model.mql_threshold, rules }, new Date(), { userId: company.userId, userName: company.userName }, { undoneSuggestionOf: change.agentName });
      },
      describe: (value) => {
        const weights = cleanWeights(Array.isArray(value) ? value : (value as { before?: unknown } | null)?.before) ?? [];
        return weights.map((weight) => `${weight.ruleId}: ${weight.points}`).join(', ');
      },
      visible: async (company, targetId) => {
        await this.scoring.get(company, targetId);
      },
      // Accepted (or undone): everyone in the model is scored again with the new points.
      afterCommit: (company, targetId) => {
        void this.scoring.recomputeModel(company.tenantId, targetId, new Date(), 'rules_changed').catch((error: Error) => this.logger.warn(`Recompute after weights failed: ${error.message.split('\n')[0]}`));
      },
    });
  }

  /** Won and lost deals: built-in leads, plus the CRM's outcomes when the link is on (latest outcome per deal). */
  private async deals(client: pg.PoolClient, tenantId: string, brandId: string | null): Promise<{ won: string[]; lost: string[] }> {
    const { rows } = await client.query<{ contact_id: string; status: 'won' | 'lost' }>(
      `SELECT DISTINCT ON (contact_id) contact_id, status FROM pipeline.records
        WHERE kind = 'lead' AND status IN ('won', 'lost') AND contact_id IS NOT NULL AND ($1::uuid IS NULL OR brand_id = $1)
        ORDER BY contact_id, updated_at DESC`,
      [brandId],
    );
    const outcome = new Map(rows.map((row) => [row.contact_id, row.status]));
    const crm = await client.query<{ status: string }>(`SELECT status FROM integrations.connections WHERE system = 'crm'`);
    if (crm.rows[0]?.status === 'connected') {
      try {
        const link = await this.integrations.crm(tenantId);
        const latest = new Map<string, { contactId: string; outcome: string }>();
        let cursor: string | null = null;
        for (let page = 0; page < 10; page++) {
          const result = await link.listDealStageChanges(cursor, 200);
          for (const change of result.items) if (change.outcome !== 'open') latest.set(change.dealId, { contactId: change.contactId, outcome: change.outcome });
          if (!result.hasMore) break;
          cursor = result.nextCursor;
        }
        const crmIds = [...new Set([...latest.values()].map((deal) => deal.contactId))];
        const linked = await client.query<{ id: string; crm_id: string }>(`SELECT id, crm_id FROM contacts.contacts WHERE crm_id = ANY($1::text[]) AND status = 'active'`, [crmIds]);
        for (const deal of latest.values()) {
          const contact = linked.rows.find((row) => row.crm_id === deal.contactId);
          if (contact && !outcome.has(contact.id)) outcome.set(contact.id, deal.outcome as 'won' | 'lost');
        }
      } catch (error) {
        // The CRM did not answer: the built-in deals are still used.
        this.logger.warn(`CRM deals not read (${(error as Error).name})`);
      }
    }
    return { won: [...outcome].filter(([, status]) => status === 'won').map(([id]) => id), lost: [...outcome].filter(([, status]) => status === 'lost').map(([id]) => id) };
  }

  /** POST /v1/ai/suggestions/scoring-weights { modelId }: the open suggestion, or a new one. */
  async suggest(company: CompanyContext, body: unknown, now = new Date()): Promise<SuggestionView> {
    if (!can(company, 'company:edit')) throw ApiError.forbidden();
    const { modelId } = objectWithOnly(body, ['modelId']);
    if (typeof modelId !== 'string') throw ApiError.invalidFields([{ field: 'modelId', code: 'field_invalid' }]);
    const model = await this.scoring.get(company, modelId);
    await this.agents.ensureFeature(company, 'lead', 'scoring.weights');
    const open = await this.database.inTenant(company.tenantId, (client) => this.suggestions.open(client, SCORING_WEIGHTS, model.id));
    if (open) return (await this.suggestions.list(company, { targetType: SCORING_WEIGHTS, targetId: model.id })).items.find((item) => item.id === open.id)!;
    const facts = await this.database.inTenant(company.tenantId, async (client) => {
      const deals = await this.deals(client, company.tenantId, model.brand?.id ?? null);
      if (deals.won.length < MIN_DEALS_EACH || deals.lost.length < MIN_DEALS_EACH) throw new ApiError(409, 'scoring_not_enough_deals', [], {}, { won: deals.won.length, lost: deals.lost.length, needed: MIN_DEALS_EACH });
      const ids = [...deals.won, ...deals.lost];
      const contactFacts = await loadFacts(client, ids);
      const activity = await loadActivity(client, ids, now);
      const share = (group: string[], test: (id: string) => boolean) => Math.round((group.filter(test).length / group.length) * 100) / 100;
      const stats: { ruleId: string; label: string; kind: 'fit' | 'behaviour'; points: number; wonShare: number; lostShare: number }[] = model.rules.map((rule) => {
        const matches = (id: string) => {
          if (rule.kind === 'fit') {
            const fact = contactFacts.get(id);
            return !!fact && fitMatches(rule, fact);
          }
          return (activity.get(id) ?? []).some((event) => event.type === rule.event && now.getTime() - event.at.getTime() <= rule.windowDays * 86_400_000);
        };
        return { ruleId: rule.id, label: ruleLabel(rule), kind: rule.kind, points: rule.points, wonShare: share(deals.won, matches), lostShare: share(deals.lost, matches) };
      });
      return { stats, deals: { won: deals.won.length, lost: deals.lost.length } };
    });
    // Only counts and rule descriptions go to the model (WD-66).
    const answer = await this.gateway.complete({
      tenantId: company.tenantId,
      agent: 'lead',
      purpose: 'suggest.scoring_weights',
      system: SYSTEM,
      messages: [{ role: 'user', content: 'Suggest new points for the rules of this lead scoring model.' }],
      data: [{ label: 'rule_statistics', text: JSON.stringify(facts) }],
      json: true,
      validate: (value: unknown) => typeof value === 'object' && value !== null && Array.isArray((value as { weights?: unknown }).weights),
      maxTokens: 800,
      meta: facts,
    });
    const json = answer.json as { weights?: unknown; confidence?: unknown; reasons?: unknown };
    const weights = (cleanWeights(json.weights) ?? []).filter((weight) => model.rules.some((rule) => rule.id === weight.ruleId && rule.points !== weight.points));
    if (!weights.length) throw new ApiError(409, 'scoring_weights_none');
    const confidence = typeof json.confidence === 'number' && Number.isFinite(json.confidence) ? json.confidence : 0.5;
    return this.database.inTenant(company.tenantId, (client) =>
      this.suggestions.create(client, company, { agent: 'lead', targetType: SCORING_WEIGHTS, targetId: model.id, field: 'rules', proposed: weights, confidence, reasons: cleanReasons(json.reasons) }),
    );
  }
}
