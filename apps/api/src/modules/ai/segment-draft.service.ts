// M01-07: "Describe your audience" → a draft segment. The Audience agent runs through the wave-A
// runtime (budget, residency, redaction, run log, autonomy) with ONE read-only tool, segments.draft,
// so it runs even on "Suggest only". Its final answer is never trusted as is: the rules are checked
// again, previewed with the person's own permissions and brand, described in plain words, and the
// model's confidence is capped by checks (no matches, unknown cities, parts it could not express).
// Nothing is saved: the builder loads the rules and the person saves as usual.
import { Body, Controller, HttpCode, Inject, Injectable, Post } from '@nestjs/common';
import { ApiError } from '../../errors/api-error.js';
import { type Language, LANGUAGES } from '../../errors/messages.js';
import { objectWithOnly } from '../contacts/contact-input.js';
import { can, type CompanyContext, CurrentAuth, CurrentCompany, type RequestAuth, RequirePermission } from '../identity/session-context.js';
import type { Condition, RuleDocument, RuleGroup } from '../segments/segment-rules.js';
import { describeRules } from '../segments/segment-rules-describe.js';
import { type DraftContext, explainDraft } from '../segments/segment-rules-guide.js';
import { SegmentsService } from '../segments/segments.service.js';
import { AgentsService } from './agents.service.js';
import { inLanguage } from './content-checks.js';

export const DRAFT_TOOL = 'segments.draft';
export const MAX_PROMPT = 500;

/** The final answer's shape and the rules of the draft, added to the Audience agent's instructions. */
export const DRAFT_INSTRUCTIONS =
  'The person describes an audience in their own words. Turn it into a segment: call segments.draft with your rule document; it checks it and counts the audience. ' +
  'If it answers with problems, fix exactly what each problem says (path, expected, hint) and call it again. ' +
  'Use only the fields, events, custom fields, lists and segments segments.draft lists. For consent prefer "marketableFor" (e.g. people you may WhatsApp → "marketableFor":["whatsapp"]) and consent conditions. ' +
  'Never ask the person anything back: propose your best reading of the request. ' +
  'When the draft checks out, finish with {"action":"final","answer":{"rules":<the rule document you checked>,"marketableFor":[...],' +
  '"explanation":"<one or two plain sentences in the person\'s language: who is in it and why>","confidence":<0 to 1: how sure you are this matches the request>,' +
  '"reasons":["<up to 3 short reasons, in the person\'s language>"],"notCovered":["<parts of the request the rules cannot express, in the person\'s language; [] when none>"]}}. ' +
  'The person\'s language is the one named in your instructions (their screen), even when the request is about people who speak another language: an English request about Hindi speakers is answered in English.';

export type DraftWarning = { code: 'no_matches' | 'unknown_city' | 'not_covered' | 'used_checked_draft'; params: Record<string, string | number> };

export type SegmentDraft = {
  runId: string;
  rules: RuleDocument;
  marketableFor: string[];
  explanation: string;
  /** The rules in plain words (built here, not by the model). */
  description: string;
  confidence: string;
  reasons: string[];
  notCovered: string[];
  warnings: DraftWarning[];
  preview: { count: number; matched: number; excluded: number };
};

/** Caps on the model's confidence when a check finds a reason to doubt the draft. */
export const CONFIDENCE_CAPS = { no_matches: 0.5, unknown_city: 0.6, not_covered: 0.55, used_checked_draft: 0.7 } as const;

const record = (value: unknown): Record<string, unknown> | null => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null);
const texts = (value: unknown, max: number, count: number) =>
  (Array.isArray(value) ? value : [])
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim().slice(0, max))
    .slice(0, count);

/** The draft in an answer: {rules:{version,root}, marketableFor} or the document itself. */
function draftOf(value: unknown): Record<string, unknown> | null {
  const answer = record(value);
  if (!answer) return null;
  const rules = record(answer.rules);
  if (rules && 'root' in rules) return { version: rules.version, root: rules.root, ...(answer.marketableFor !== undefined && { marketableFor: answer.marketableFor }) };
  if ('root' in answer) return { version: answer.version, root: answer.root, ...(answer.marketableFor !== undefined && { marketableFor: answer.marketableFor }) };
  return null;
}

function citiesOf(group: RuleGroup): string[] {
  const out: string[] = [];
  for (const rule of group.rules) {
    if ('op' in rule) out.push(...citiesOf(rule));
    else {
      const condition = rule as Condition;
      if (condition.type === 'field' && condition.field === 'city' && ['equals', 'in'].includes(condition.operator)) {
        out.push(...(Array.isArray(condition.value) ? condition.value : [condition.value]).filter((item): item is string => typeof item === 'string'));
      }
    }
  }
  return [...new Set(out.map((city) => city.trim()).filter(Boolean))];
}

@Injectable()
export class SegmentDraftService {
  constructor(
    @Inject(AgentsService) private readonly agents: AgentsService,
    @Inject(SegmentsService) private readonly segments: SegmentsService,
  ) {}

  /** POST /v1/segments/draft { prompt, brandId? } → a draft for the builder (nothing saved). */
  async draft(company: CompanyContext, language: Language, body: unknown): Promise<SegmentDraft> {
    // A draft fills the segment builder: only those who may build segments may ask for one.
    if (!can(company, 'segments:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['prompt', 'brandId', 'language']);
    // The language of the screen the person is on (their profile language otherwise).
    if ((LANGUAGES as readonly unknown[]).includes(input.language)) language = input.language as Language;
    const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : '';
    if (!prompt || prompt.length > MAX_PROMPT) throw ApiError.invalidFields([{ field: 'prompt', code: prompt ? 'field_too_long' : 'field_required' }]);
    const brandId = typeof input.brandId === 'string' && input.brandId ? input.brandId : null;

    // MF-2: the Audience agent must be on, and the person within the draft's limit.
    await this.agents.ensureFeature(company, 'audience', 'segments.draft');
    // CW-9: the drafts segments.draft accepted, exactly as sent (the run log keeps them masked).
    const checked: Record<string, unknown>[] = [];
    const run = await this.agents.run({
      agent: 'audience',
      company,
      input: prompt,
      dryRun: false,
      language,
      tools: [DRAFT_TOOL],
      instructions: DRAFT_INSTRUCTIONS,
      onToolResult: (name, toolInput, result) => {
        if (name === DRAFT_TOOL && result.outcome === 'executed') checked.push(toolInput);
      },
    });
    if (run.status !== 'done') throw new ApiError(422, 'segment_draft_failed', [], {}, { runId: run.id, reason: run.outcomeCode });

    const context = await this.segments.draftContext(company);
    const answer = record(run.answer) ?? {};
    const warnings: DraftWarning[] = [];
    let draft = draftOf(answer);
    if (!draft || explainDraft(draft, context).length) {
      // The final answer's rules are missing or wrong: fall back to the last draft the tool accepted.
      draft = lastCheckedDraft(checked, context);
      if (!draft) throw new ApiError(422, 'segment_draft_failed', [], {}, { runId: run.id, reason: 'no_valid_rules' });
      warnings.push({ code: 'used_checked_draft', params: {} });
    }
    const rules = { version: 1, root: draft.root } as RuleDocument;
    const marketableFor = (draft.marketableFor as string[] | undefined) ?? ['email'];
    const preview = await this.segments.preview(company, { rules, marketableFor, ...(brandId && { brandId }) });

    // Confidence: the model's own, capped by what the checks find.
    let confidence = typeof answer.confidence === 'number' && Number.isFinite(answer.confidence) ? Math.min(1, Math.max(0, answer.confidence)) : 0.5;
    const notCovered = texts(answer.notCovered, 200, 5);
    if (preview.count === 0) warnings.push({ code: 'no_matches', params: {} });
    const cities = citiesOf(rules.root);
    if (cities.length) {
      const known = await this.segments.knownCities(company, cities);
      for (const city of cities.filter((item) => !known.has(item.toLowerCase())).slice(0, 3)) warnings.push({ code: 'unknown_city', params: { city: city.slice(0, 60) } });
    }
    if (notCovered.length) warnings.push({ code: 'not_covered', params: {} });
    for (const warning of warnings) confidence = Math.min(confidence, CONFIDENCE_CAPS[warning.code]);

    const description = describeRules(rules, language, context);
    // M02 live eval: the explanation is in the person's language, or it is our own plain-words
    // description of the rules (never a text in another language).
    const given = typeof answer.explanation === 'string' ? answer.explanation.trim().slice(0, 600) : '';
    const explanation = given && inLanguage(given, language) ? given : description;
    return {
      runId: run.id,
      rules,
      marketableFor: preview.marketableFor,
      explanation,
      description,
      confidence: (Math.round(confidence * 100) / 100).toFixed(2),
      reasons: texts(answer.reasons, 300, 5).filter((reason) => inLanguage(reason, language)),
      notCovered,
      warnings,
      preview: { count: preview.count, matched: preview.matched, excluded: preview.excluded },
    };
  }
}

function lastCheckedDraft(inputs: Record<string, unknown>[], context: DraftContext): Record<string, unknown> | null {
  for (const input of [...inputs].reverse()) {
    const draft = draftOf(input);
    if (draft && !explainDraft(draft, context).length) return draft;
  }
  return null;
}

/** M01-07: POST /v1/segments/draft (agents:use; the service also needs segments:edit). */
@Controller('segments/draft')
export class SegmentDraftController {
  constructor(@Inject(SegmentDraftService) private readonly drafts: SegmentDraftService) {}

  @Post()
  @HttpCode(200)
  @RequirePermission('agents:use')
  draft(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Body() body: unknown) {
    return this.drafts.draft(company, auth.user.language, body);
  }
}
