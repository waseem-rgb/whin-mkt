// M05-05: "Draft with AI" — the Content agent writes a template from a brief, per channel and per
// language (one run per language, each written natively, never translated word for word). It runs
// through the M02 runtime (agent on/off, per-person limit, monthly budget, residency, redaction,
// <data> framing, run log) with ONE tool, templates.draft, which checks a draft exactly like a save
// would (channel fields and limits, the variable registry, SMS parts, WhatsApp structure, the
// brand's banned words and claim rules, the country pack's opt-out rules) plus the language, and
// hands every problem back with path, expected, received and a hint. The app never takes the
// model's word: the final draft is checked again in code; required compliance text the model
// dropped (the pack's preferred SMS opt-out line, an email unsubscribe line, a WhatsApp stop
// button) is added back in code with a lower confidence; a draft that still has blocking problems
// gets ONE corrective retry with the feedback, and if it still fails nothing is saved and the
// person sees the reasons. A passing draft is saved as a template version in Draft status with an
// "AI draft" marker and its run (never Approved, never submitted): the person edits it and submits
// it through the approval workflow (M05-04). Saving counts as one action against the Content
// agent's daily action cap.
import { AsyncLocalStorage } from 'node:async_hooks';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { isErrorCode, type Language, LANGUAGES, messageIn } from '../../errors/messages.js';
import { AGENTS } from '../ai/agents.js';
import { AgentsService } from '../ai/agents.service.js';
import { type EffectiveVoice, voicePrompt } from '../ai/brand-voice.js';
import { BrandVoiceService, OPT_OUT_ADDED_CONFIDENCE } from '../ai/brand-voice.service.js';
import { inLanguage, normaliseText } from '../ai/content-checks.js';
import { ToolRegistry } from '../ai/tool-registry.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { CountryPacksService } from '../country-packs/country-packs.service.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { BrandKitsService } from './brand-kits.service.js';
import type { AiDraftMarker } from './content-approval.service.js';
import { type Brief, cleanName, describeBrief, DRAFT_TOOL, draftGuide, draftInstructions, type DraftProblem, explainDraft, readBrief } from './content-draft-rules.js';
import { type Evaluation, type Target, TemplatesService } from './templates.service.js';
import { MAX_BUTTONS, renderBody, TEMPLATE_CATEGORIES, TEMPLATE_CHANNELS, type TemplateBody, type TemplateCategory, type TemplateChannel } from './template-rules.js';

export const CONTENT_DRAFT_TOOLS = [DRAFT_TOOL];
/** Confidence caps when the app had to step in (the checks win over the model's own confidence). */
export const DRAFT_CONFIDENCE_CAPS = { opt_out_added: OPT_OUT_ADDED_CONFIDENCE, unsubscribe_added: OPT_OUT_ADDED_CONFIDENCE, stop_button_added: 0.8, retried: 0.7, used_checked_draft: 0.7, warnings: 0.8 } as const;
export type DraftFix = 'opt_out_added' | 'unsubscribe_added' | 'stop_button_added' | 'retried' | 'used_checked_draft';

const CHANNEL_NAMES: Record<TemplateChannel, Record<Language, string>> = {
  email: { en: 'Email', ar: 'بريد إلكتروني', hi: 'ईमेल' },
  whatsapp: { en: 'WhatsApp', ar: 'واتساب', hi: 'व्हाट्सऐप' },
  sms: { en: 'SMS', ar: 'رسالة نصية', hi: 'एसएमएस' },
  push: { en: 'Push', ar: 'إشعار', hi: 'पुश सूचना' },
  social: { en: 'Social post', ar: 'منشور', hi: 'सोशल पोस्ट' },
  landing_page: { en: 'Landing page', ar: 'صفحة هبوط', hi: 'लैंडिंग पेज' },
};
const UNSUBSCRIBE_LINE: Record<Language, string> = { en: 'Unsubscribe: {{unsubscribe_link}}', ar: 'لإلغاء الاشتراك: {{unsubscribe_link}}', hi: 'सदस्यता छोड़ें: {{unsubscribe_link}}' };
const STOP_BUTTON: Record<Language, string> = { en: 'Stop offers', ar: 'إيقاف العروض', hi: 'ऑफ़र बंद करें' };
/** A pack whose examples have no line in this language, but names a short-code mechanism (UAE: 7726). */
const MECHANISM_LINE: Record<Language, (code: string) => string> = {
  en: (code) => `To stop, send B to ${code}`,
  ar: (code) => `للإلغاء أرسل B إلى ${code}`,
  hi: (code) => `रोकने के लिए B लिखकर ${code} पर भेजें।`,
};

type Accepted = { name: unknown; body: unknown };
type Scope = {
  company: CompanyContext;
  target: Target;
  country: string;
  hinglish: boolean;
  optOutLine: string | null;
  optOut: { phrases: string[]; preferred: string | null } | null;
  accepted: Accepted[];
};
const scope = new AsyncLocalStorage<Scope>();

export type DraftReason = { code: string; field?: string; term?: string; message?: string };
export type DraftResult =
  | { language: Language; status: 'created'; runId: string; templateId: string; name: string; confidence: string; reasons: string[]; fixes: DraftFix[]; warnings: unknown[]; preview: unknown }
  | { language: Language; status: 'failed'; runId: string | null; reasons: DraftReason[] };

const record = (value: unknown): Record<string, unknown> | null => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null);

@Injectable()
export class ContentDraftService implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AgentsService) private readonly agents: AgentsService,
    @Inject(ToolRegistry) private readonly registry: ToolRegistry,
    @Inject(TemplatesService) private readonly templates: TemplatesService,
    @Inject(BrandKitsService) private readonly kits: BrandKitsService,
    @Inject(BrandVoiceService) private readonly voices: BrandVoiceService,
    @Inject(CountryPacksService) private readonly packs: CountryPacksService,
  ) {}

  onModuleInit(): void {
    this.registry.register<{ name?: string; body: unknown }>({
      name: DRAFT_TOOL,
      description:
        'Check a template draft for this run\'s channel and language (format below). Answers {"valid":true} or the problems to fix. ' +
        'Saves nothing itself: the app saves the checked draft as a Draft for the person to review.',
      describe: async () => {
        const current = scope.getStore();
        return current ? draftGuide(current.target.channel) : '';
      },
      agentScope: ['content'],
      permission: 'content:edit',
      kind: 'read',
      // Deliberately loose here: the checks below say exactly what is wrong.
      inputSchema: { type: 'object', properties: { name: { type: 'string', maxLength: 200 }, body: { type: 'object', description: 'the channel\'s fields' } }, required: ['body'], additionalProperties: false },
      handler: async (_context, input) => {
        const current = scope.getStore();
        if (!current) throw new ApiError(400, 'validation_failed', [{ field: 'body', code: 'field_invalid' }], {}, { problems: [{ path: 'body', expected: 'a draft run started from "Draft with AI"', received: 'a run without a brief' }] });
        const { problems, evaluation } = await this.check(current, input.body);
        if (problems.length) throw new ApiError(400, 'validation_failed', [{ field: 'body', code: 'field_invalid' }], {}, { problems });
        current.accepted.push({ name: input.name, body: evaluation.body });
        return {
          valid: true,
          warnings: evaluation.warnings.map((warning) => warning.code),
          ...(evaluation.sms && { smsParts: evaluation.sms.segments }),
          note: 'The draft checks out. Finish with your final answer now.',
        };
      },
    });
  }

  // ------------------------------------------------------------ checks and repairs

  /** The template rules and content checks of a save, plus the language (blocking for the agent). */
  private async check(current: Scope, rawBody: unknown): Promise<{ problems: DraftProblem[]; evaluation: Evaluation }> {
    const evaluation = await this.templates.evaluate(current.company, current.target, rawBody);
    // The language is checked on the template's own words (variables left out: links and sample names are Latin).
    const own = Object.values(renderBody(current.target.channel, evaluation.body, {})).join('\n') + (evaluation.body.buttons ?? []).map((button) => `\n${button.text}`).join('');
    const warnings = evaluation.warnings.filter((warning) => warning.code !== 'language_mismatch');
    if (own.trim() && !inLanguage(own, current.target.language, current.hinglish)) warnings.push({ code: 'language_mismatch', params: { language: current.target.language } });
    const checked = { ...evaluation, warnings };
    return { problems: explainDraft(rawBody, checked, { channel: current.target.channel, language: current.target.language, optOutLine: current.optOutLine }), evaluation: checked };
  }

  /**
   * Compliance text is never left to the model: the pack's preferred SMS opt-out line, an email
   * unsubscribe line (when the brand kit's footer has none), a WhatsApp stop button.
   */
  private async repair(current: Scope, rawBody: unknown): Promise<{ body: unknown; fixes: DraftFix[] }> {
    const body = record(rawBody);
    if (!body) return { body: rawBody, fixes: [] };
    const out: Record<string, unknown> = { ...body };
    const fixes: DraftFix[] = [];
    const { channel, language } = current.target;
    if (channel === 'sms' && current.optOutLine && current.optOut && typeof out.body === 'string' && out.body.trim()) {
      const text = normaliseText(out.body);
      const has = current.optOut.phrases.some((phrase) => normaliseText(phrase) && text.includes(normaliseText(phrase))) && (!current.optOut.preferred || text.includes(normaliseText(current.optOut.preferred)));
      if (!has) {
        const trimmed = out.body.trim();
        out.body = `${trimmed}${/[.!?。؟।]$/.test(trimmed) ? '' : '.'} ${current.optOutLine}`;
        fixes.push('opt_out_added');
      }
    }
    if (channel === 'email' || channel === 'whatsapp') {
      const evaluation = await this.templates.evaluate(current.company, current.target, out);
      if (channel === 'email' && typeof out.body === 'string' && out.body.trim() && evaluation.violations.some((item) => item.code === 'opt_out_missing')) {
        out.body = `${out.body.trim()}\n\n${UNSUBSCRIBE_LINE[language]}`;
        fixes.push('unsubscribe_added');
      }
      const needsButton = evaluation.violations.some((item) => item.code === 'opt_out_missing') || evaluation.warnings.some((item) => item.code === 'whatsapp_opt_out_button_missing');
      if (channel === 'whatsapp' && needsButton) {
        const buttons = Array.isArray(out.buttons) ? [...out.buttons] : [];
        if (buttons.length < MAX_BUTTONS) {
          out.buttons = [...buttons, { type: 'quick_reply', text: STOP_BUTTON[language] }];
          fixes.push('stop_button_added');
        }
      }
    }
    return { body: out, fixes };
  }

  // ------------------------------------------------------------ the draft

  /**
   * POST /v1/templates/draft { brandId, channel, languages: ['en','ar'…], category?, brief: { goal,
   * audience?, offer?, keyPoints?, tone? }, name? } → one result per language: a saved Draft
   * template (with its AI chip) or the reasons it could not be drafted.
   */
  async draft(company: CompanyContext, uiLanguage: Language, bodyIn: unknown, extra: { context?: { label: string; text: string }[] } = {}): Promise<{ results: DraftResult[] }> {
    if (!can(company, 'content:edit') || !can(company, 'agents:use')) throw ApiError.forbidden();
    const input = objectWithOnly(bodyIn, ['brandId', 'channel', 'languages', 'category', 'brief', 'name']);
    const problems: FieldProblem[] = [];
    if (typeof input.brandId !== 'string' || !isUuid(input.brandId)) problems.push({ field: 'brandId', code: input.brandId === undefined ? 'field_required' : 'field_invalid' });
    if (!(TEMPLATE_CHANNELS as readonly unknown[]).includes(input.channel)) problems.push({ field: 'channel', code: input.channel === undefined ? 'field_required' : 'invalid_choice' });
    const languages = Array.isArray(input.languages) ? [...new Set(input.languages)] : [];
    if (!languages.length || languages.length > LANGUAGES.length || languages.some((item) => !(LANGUAGES as readonly unknown[]).includes(item))) problems.push({ field: 'languages', code: input.languages === undefined ? 'field_required' : 'invalid_choice' });
    const category = input.category ?? 'promotional';
    if (!(TEMPLATE_CATEGORIES as readonly unknown[]).includes(category)) problems.push({ field: 'category', code: 'invalid_choice' });
    const brief = readBrief(input.brief, problems);
    const givenName = input.name === undefined || input.name === '' ? null : cleanName(input.name);
    if (input.name !== undefined && input.name !== '' && !givenName) problems.push({ field: 'name', code: 'field_invalid' });
    if (problems.length) throw ApiError.invalidFields(problems);
    const brandId = input.brandId as string;
    // Agency members: their brands only (as every template).
    if (!mayUseBrand(company, brandId)) throw ApiError.invalidFields([{ field: 'brandId', code: 'field_invalid' }]);
    const brand = await this.database.inTenant(company.tenantId, async (client) => (await client.query<{ name: string; status: string }>('SELECT name, status FROM tenant.brands WHERE id = $1', [brandId])).rows[0]);
    if (!brand) throw ApiError.invalidFields([{ field: 'brandId', code: 'field_invalid' }]);
    if (brand.status !== 'active') throw new ApiError(409, 'template_brand_archived');

    // Before any model call: the Content agent is on, today's action cap has room for every
    // language, and the person is within the draft's per-person limit (one use per language).
    await this.agents.ensureDailyRoom(company, 'content', languages.length);
    for (let index = 0; index < languages.length; index += 1) await this.agents.ensureFeature(company, 'content', 'content.draft');

    // WD-36: the brief is kept with the draft only as the run log keeps it (personal data masked).
    const storedBrief = await this.agents.maskForStorage(company, brief);
    const country = await this.templates.country(company);
    const { voice, catalogue, scope: voiceScope } = await this.voices.effective(company, brandId);
    const results: DraftResult[] = [];
    for (const language of languages as Language[]) {
      const target: Target = { brandId, channel: input.channel as TemplateChannel, language, category: category as TemplateCategory };
      try {
        results.push(await this.draftOne(company, uiLanguage, { target, country, brief, storedBrief, brandName: brand.name, voiceLabel: voiceScope.label, voice, catalogue, givenName, multi: languages.length > 1, context: extra.context ?? [] }));
      } catch (error) {
        // Nothing saved yet: the refusal (budget, residency, provider, cap) is the answer.
        if (!(error instanceof ApiError) || !results.some((result) => result.status === 'created')) throw error;
        results.push({ language, status: 'failed', runId: null, reasons: [{ code: error.code, message: messageIn(error.code, uiLanguage) }] });
      }
    }
    return { results };
  }

  private optOutFor(target: Target, country: string, voice: EffectiveVoice): Pick<Scope, 'optOutLine' | 'optOut'> {
    if (target.channel !== 'sms' || target.category !== 'promotional') return { optOutLine: null, optOut: null };
    const checkTarget = { language: target.language, country, channel: 'sms' as const, category: 'promotional' as const };
    const options = this.voices.checkOptions(voice, checkTarget);
    const preferred = options.optOutMechanism?.[0] ?? null;
    let line = this.voices.standardOptOut(checkTarget);
    // The pack's preferred mechanism (UAE: 7726) is always in the line the agent is held to.
    if (line && preferred && !normaliseText(line).includes(normaliseText(preferred)) && /^\d+$/.test(preferred)) line = MECHANISM_LINE[target.language](preferred);
    return { optOutLine: line, optOut: { phrases: options.optOutPhrases ?? [], preferred } };
  }

  private async draftOne(
    company: CompanyContext,
    uiLanguage: Language,
    job: { target: Target; country: string; brief: Brief; storedBrief: Brief; brandName: string; voiceLabel: string; voice: EffectiveVoice; catalogue: Parameters<typeof voicePrompt>[3]; givenName: string | null; multi: boolean; context?: { label: string; text: string }[] },
  ): Promise<DraftResult> {
    const { target } = job;
    const hinglish = target.language === 'hi' && job.voice.tone.hi.script === 'hinglish';
    const kit = await this.kits.forRendering(company, target.brandId, target.language);
    const current: Scope = { company, target, country: job.country, hinglish, ...this.optOutFor(target, job.country, job.voice), accepted: [] };
    const instructions = draftInstructions({ ...target, country: job.country, hinglish }, { optOutLine: current.optOutLine, footerHasUnsubscribe: Boolean(kit.footer?.unsubscribeLine.includes('{{unsubscribe_link}}')) });
    const request = describeBrief(job.brief, { ...target, brandName: job.brandName });
    const attempt = (feedback?: string) => {
      current.accepted = [];
      return scope.run(current, () =>
        this.agents.run({
          agent: 'content',
          company,
          input: feedback ? `${request}\n\n${feedback}`.slice(0, 2000) : request,
          dryRun: false,
          language: target.language,
          tools: CONTENT_DRAFT_TOOLS,
          instructions,
          // CW-5: the voice and the product list are staff-typed text: data, framed and redacted.
          context: [{ label: 'brand_voice', text: voicePrompt(job.voiceLabel, job.voice, target.language, job.catalogue) }, ...(job.context ?? [])],
        }),
      );
    };

    let run = await attempt();
    let outcome = await this.choose(current, run.answer);
    const fixes: DraftFix[] = [];
    if (!outcome.chosen) {
      // ONE corrective retry, told exactly what was wrong.
      const feedback = outcome.problems.length
        ? `Your previous draft was refused. Fix exactly these problems: ${outcome.problems.map((problem) => `${problem.path}: expected ${problem.expected}, received ${problem.received}${problem.hint ? ` (${problem.hint})` : ''}`).join('; ')}`.slice(0, 380)
        : `Your previous answer had no draft. Call ${DRAFT_TOOL} with a draft, then give the final answer with it.`;
      run = await attempt(feedback);
      outcome = await this.choose(current, run.answer);
      fixes.push('retried');
    }
    if (!outcome.chosen) {
      const reasons: DraftReason[] = outcome.problems.length
        ? outcome.problems.slice(0, 8).map((problem) => ({
            code: problem.code,
            ...(problem.path !== 'body' && { field: problem.path }),
            ...(['banned_word', 'unsupported_claim'].includes(problem.code) && { term: problem.received.replace(/^"|"$/g, '') }),
            ...(isErrorCode(problem.code) && { message: messageIn(problem.code, uiLanguage) }),
          }))
        : [{ code: run.status === 'done' ? 'no_draft' : (run.outcomeCode ?? 'no_draft') }];
      return { language: target.language, status: 'failed', runId: run.id, reasons };
    }
    const { chosen } = outcome;
    fixes.push(...chosen.fixes);
    if (outcome.usedChecked) fixes.push('used_checked_draft');

    const answer = record(run.answer) ?? {};
    let confidence = typeof answer.confidence === 'number' && Number.isFinite(answer.confidence) ? Math.min(1, Math.max(0, answer.confidence)) : 0.5;
    for (const fix of fixes) confidence = Math.min(confidence, DRAFT_CONFIDENCE_CAPS[fix]);
    if (chosen.warnings > 0) confidence = Math.min(confidence, DRAFT_CONFIDENCE_CAPS.warnings);
    const reasons = (Array.isArray(answer.reasons) ? answer.reasons : [])
      .filter((reason): reason is string => typeof reason === 'string' && reason.trim().length > 0)
      .map((reason) => reason.trim().slice(0, 200))
      .filter((reason) => inLanguage(reason, target.language, hinglish))
      .slice(0, 3);
    const fallbackName = `${job.storedBrief.goal.replace(/\s+/g, ' ').slice(0, 60)} · ${CHANNEL_NAMES[target.channel][target.language]}`;
    const modelName = cleanName(chosen.name);
    const baseName = job.givenName ?? (modelName && inLanguage(modelName, target.language, hinglish) ? modelName : fallbackName);
    const name = `${baseName}${job.multi || job.givenName ? ` (${target.language.toUpperCase()})` : ''}`.replace(/[<>{}]/g, '').slice(0, 120);
    const marker: AiDraftMarker = { agent: 'content', confidence: (Math.round(confidence * 100) / 100).toFixed(2), reasons, fixes, brief: { ...job.storedBrief } };

    // Saving is the agent's one write action of this run: it counts against today's cap.
    const started = performance.now();
    const seq = await this.agents.reserveAction(company, 'content', run.id, 'templates.saveDraft', { channel: target.channel, language: target.language });
    try {
      const template = await this.templates.createAiDraft(company, { target, name, body: chosen.body, runId: run.id, marker, agentName: AGENTS.content.name });
      await this.agents.settleAction(company, run.id, seq, { executed: true, output: { templateId: template.id, version: 1, status: 'draft' }, started });
      return {
        language: target.language,
        status: 'created',
        runId: run.id,
        templateId: template.id,
        name: template.name,
        confidence: marker.confidence,
        reasons,
        fixes,
        warnings: template.latest.warnings,
        preview: template.preview,
      };
    } catch (error) {
      const code = error instanceof ApiError ? error.code : 'internal_error';
      await this.agents.settleAction(company, run.id, seq, { executed: false, code, started });
      if (!(error instanceof ApiError)) throw error;
      return { language: target.language, status: 'failed', runId: run.id, reasons: [{ code, message: messageIn(code, uiLanguage) }] };
    }
  }

  /**
   * The draft to save: the final answer's draft if it passes (after the code repairs), else the
   * last draft templates.draft accepted. With none: the problems of the final answer's draft.
   */
  private async choose(current: Scope, answerIn: unknown): Promise<{ chosen: { name: unknown; body: TemplateBody; fixes: DraftFix[]; warnings: number } | null; usedChecked: boolean; problems: DraftProblem[] }> {
    const answer = record(answerIn) ?? {};
    const final = record(answer.draft) ?? (record(answer.body) ? answer : null);
    const candidates: { name: unknown; body: unknown; checked: boolean }[] = [...(final ? [{ name: final.name, body: final.body, checked: false }] : []), ...[...current.accepted].reverse().map((item) => ({ ...item, checked: true }))];
    let problems: DraftProblem[] = [];
    for (const [index, candidate] of candidates.entries()) {
      const repaired = await this.repair(current, candidate.body);
      const result = await this.check(current, repaired.body);
      if (!result.problems.length) {
        const warnings = result.evaluation.warnings.length + result.evaluation.violations.filter((item) => item.severity === 'warn').length;
        return { chosen: { name: candidate.name, body: result.evaluation.body, fixes: repaired.fixes, warnings }, usedChecked: index > 0 || (candidate.checked && !final), problems: [] };
      }
      if (index === 0) problems = result.problems;
    }
    return { chosen: null, usedChecked: false, problems };
  }
}

