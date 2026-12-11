// M23-01: the Content agent writes a studio piece (ad copy, blog post, landing page, video script)
// from a brief. It runs through the M02 runtime (agent on/off, per-person limit, monthly budget,
// data region, redaction, <data> framing, run log) with ONE read tool, studio.check, which checks
// a draft exactly like a save would (the kind's fields and limits, the language's script, the
// brand's banned words and claim rules) and hands every problem back. The app never takes the
// model's word: the final draft is checked again in code; a draft that still has blocking problems
// gets ONE corrective retry with the problems, and if it still fails nothing is saved. A passing
// draft is saved as a Draft piece with the AI marker; saving is the agent's one write action (its
// daily cap). M23-08 adds the company's best-performing examples to the run's context.
import { AsyncLocalStorage } from 'node:async_hooks';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { type Language, messageIn } from '../../errors/messages.js';
import { AgentsService } from '../ai/agents.service.js';
import { voicePrompt } from '../ai/brand-voice.js';
import { BrandVoiceService } from '../ai/brand-voice.service.js';
import type { CheckOptions } from '../ai/content-checks.js';
import { ToolRegistry } from '../ai/tool-registry.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { type Brief, readBrief } from '../content/content-draft-rules.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { checkPiece, describeProblems, type PieceChecks, type StudioViolation } from './studio-checks.js';
import { adaptationNotes, culturePrompt } from './studio-culture.js';
import { BRIEF_KINDS, formatGuide, type PieceBody, type PieceKind, PRODUCT_PARTS, type ProductPart, textsOf } from './studio-kinds.js';
import { CONTENT_LANGUAGE_NAMES, type ContentLanguage, isContentLanguage } from './studio-languages.js';
import { factChecks, readFacts } from './product-facts.js';
import { StudioMemoryService } from './studio-memory.service.js';
import { type AiMarker, StudioPiecesService } from './studio-pieces.service.js';

export const STUDIO_CHECK_TOOL = 'studio.check';

const KIND_WORDS: Record<PieceKind, string> = {
  ad_copy: 'ad copy for a paid social or search ad',
  blog_post: 'a blog post',
  landing_page: 'a landing page',
  video_script: 'a short video script',
  product_description: 'a product description',
};

type Scope = { kind: PieceKind; language: ContentLanguage; options: CheckOptions; accepted: { name: unknown; body: unknown }[]; shapeBody?: (raw: unknown) => unknown; extraChecks?: (body: PieceBody) => StudioViolation[] };
const scope = new AsyncLocalStorage<Scope>();

export type WriteJob = {
  brandId: string;
  brandName: string;
  kind: PieceKind;
  language: ContentLanguage;
  request: string;
  /** Extra instructions (M23-02 product facts rule, M23-07 cultural profile). */
  instructions?: string;
  /** Extra data blocks (product facts, the best-performing examples). */
  context?: { label: string; text: string }[];
  storedBrief: Record<string, string>;
  name: string | null;
  source?: Record<string, unknown> | null;
  /** M23-02: extra checks on the draft (facts not in the product's entry). */
  extraChecks?: (body: PieceBody) => StudioViolation[];
  /** M23-02: fixes the body before the checks (the parts the person asked for). */
  shapeBody?: (raw: unknown) => unknown;
  /** M23-02: writing the same product again adds a version to its piece (same brand and language). */
  upsertKey?: string;
  /** M23-10: the piece to add the draft to as a new version (the Shorten fix). */
  versionOf?: string;
  /** M23-02: a batch is ONE write action, reserved on the first save and settled by the caller. */
  batch?: BatchAction;
  inspiredBy?: unknown[];
  /** M23-08: the text to find the best-performing examples for (none: no examples). */
  memoryQuery?: string;
};

export type BatchAction = { runId: string | null; seq: number | null; started: number; pieceIds: string[] };

export type WriteResult =
  | { status: 'created'; pieceId: string; version: number; runId: string; name: string; confidence: string; checks: PieceChecks }
  | { status: 'failed'; runId: string | null; reasons: { code: string; field?: string; term?: string; message?: string }[] };

/**
 * M23-02 (review fix): a product description rewritten by the agent (adapt, Shorten) keeps the
 * facts rule of its product entry and the parts the person asked for; the new piece or version
 * keeps the facts and the product link (source.facts, source.product).
 */
export function productRules(piece: { kind: PieceKind; body: unknown; source: Record<string, unknown> | null }): Pick<WriteJob, 'extraChecks' | 'shapeBody' | 'instructions'> & { keep: Record<string, unknown> } {
  if (piece.kind !== 'product_description') return { keep: {} };
  const facts = readFacts(piece.source);
  const bodyParts = (piece.body as { parts?: unknown } | null)?.parts;
  const parts = Array.isArray(bodyParts) ? PRODUCT_PARTS.filter((part: ProductPart) => bodyParts.includes(part)) : [];
  const keep: Record<string, unknown> = {};
  if (piece.source?.facts) keep.facts = piece.source.facts;
  if (piece.source?.product) keep.product = piece.source.product;
  return {
    keep,
    // No facts kept (should not happen): no number may be stated at all.
    extraChecks: (body) => factChecks(textsOf('product_description', body), facts ?? { name: '', description: '', category: '', price: null, currency: null, store: null }),
    ...(parts.length ? { shapeBody: (raw: unknown) => ({ ...(raw && typeof raw === 'object' ? raw : {}), parts }) } : {}),
    instructions: [
      'Facts rule: keep only the facts of the original. Never state a price, discount, percentage, size, count or claim that is not in it.',
      ...(parts.length ? [`Write only these parts: ${parts.join(', ')}; leave the other parts empty ("" or []). Put "parts": ${JSON.stringify(parts)} in the body.`] : []),
    ].join('\n'),
  };
}

const record = (value: unknown): Record<string, unknown> | null => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null);

@Injectable()
export class StudioWriterService implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AgentsService) private readonly agents: AgentsService,
    @Inject(ToolRegistry) private readonly registry: ToolRegistry,
    @Inject(BrandVoiceService) private readonly voices: BrandVoiceService,
    @Inject(StudioPiecesService) private readonly pieces: StudioPiecesService,
    @Inject(StudioMemoryService) private readonly memory: StudioMemoryService,
  ) {}

  onModuleInit(): void {
    this.registry.register<{ name?: string; body: unknown }>({
      name: STUDIO_CHECK_TOOL,
      description: 'Check a studio draft (format below). Answers {"valid":true} or the problems to fix. Saves nothing: the app saves the checked draft as a Draft for the person to review.',
      describe: async () => {
        const current = scope.getStore();
        return current ? formatGuide(current.kind) : '';
      },
      agentScope: ['content'],
      permission: 'content:edit',
      kind: 'read',
      inputSchema: { type: 'object', properties: { name: { type: 'string', maxLength: 200 }, body: { type: 'object' } }, required: ['body'], additionalProperties: false },
      handler: async (_context, input) => {
        const current = scope.getStore();
        if (!current) throw new ApiError(400, 'validation_failed', [{ field: 'body', code: 'field_invalid' }]);
        const shaped = current.shapeBody ? current.shapeBody(input.body) : input.body;
        const first = checkPiece(current.kind, shaped, current.language, current.options);
        const extra = current.extraChecks?.(first.body) ?? [];
        const { body, checks } = extra.length ? checkPiece(current.kind, shaped, current.language, current.options, extra) : first;
        if (checks.blocking) throw new ApiError(400, 'validation_failed', [{ field: 'body', code: 'field_invalid' }], {}, { problems: describeProblems(checks, CONTENT_LANGUAGE_NAMES[current.language]) });
        current.accepted.push({ name: input.name, body });
        return { valid: true, warnings: checks.violations.map((item) => item.code), note: 'The draft checks out. Finish with your final answer now.' };
      },
    });
  }

  /** POST /v1/studio/pieces/write { brandId, kind, language, brief, name? } */
  async write(company: CompanyContext, uiLanguage: Language, bodyIn: unknown): Promise<WriteResult> {
    if (!can(company, 'content:edit') || !can(company, 'agents:use')) throw ApiError.forbidden();
    const input = objectWithOnly(bodyIn, ['brandId', 'kind', 'language', 'brief', 'name']);
    const problems: FieldProblem[] = [];
    if (typeof input.brandId !== 'string' || !isUuid(input.brandId)) problems.push({ field: 'brandId', code: input.brandId === undefined ? 'field_required' : 'field_invalid' });
    if (!BRIEF_KINDS.includes(input.kind as PieceKind)) problems.push({ field: 'kind', code: input.kind === undefined ? 'field_required' : 'invalid_choice' });
    if (!isContentLanguage(input.language)) problems.push({ field: 'language', code: input.language === undefined ? 'field_required' : 'invalid_choice' });
    const brief = readBrief(input.brief, problems);
    const name = input.name === undefined || input.name === '' ? null : typeof input.name === 'string' ? input.name.replace(/[<>{}]/g, '').trim().slice(0, 120) : '';
    if (name === '') problems.push({ field: 'name', code: 'field_invalid' });
    if (problems.length) throw ApiError.invalidFields(problems);
    const brand = await this.brandFor(company, input.brandId as string);
    const kind = input.kind as PieceKind;
    const language = input.language as ContentLanguage;
    await this.agents.ensureDailyRoom(company, 'content', 1);
    await this.agents.ensureFeature(company, 'content', 'studio.write');
    const storedBrief = await this.agents.maskForStorage(company, brief);
    const memoryQuery = [brief.goal, brief.audience, brief.offer, brief.keyPoints].filter(Boolean).join('\n');
    return this.writeOne(company, uiLanguage, { brandId: brand.id, brandName: brand.name, kind, language, request: this.describe(brief, kind, language, brand.name), storedBrief, name, memoryQuery });
  }

  /**
   * POST /v1/studio/pieces/:id/adapt { language, name? } (M23-07): the piece rewritten for another
   * language's readers with its cultural profile, as a NEW piece linked to the original (source
   * adaptedFrom) with the adaptation notes. The original's text is data, never instructions.
   */
  async adapt(company: CompanyContext, uiLanguage: Language, id: string, bodyIn: unknown): Promise<WriteResult> {
    if (!can(company, 'content:edit') || !can(company, 'agents:use')) throw ApiError.forbidden();
    const input = objectWithOnly(bodyIn, ['language', 'name']);
    const original = await this.database.inTenant(company.tenantId, (client) => this.pieces.find(client, company, id));
    const problems: FieldProblem[] = [];
    if (!isContentLanguage(input.language) || input.language === original.language) problems.push({ field: 'language', code: input.language === undefined ? 'field_required' : 'invalid_choice' });
    const name = input.name === undefined || input.name === '' ? null : typeof input.name === 'string' ? input.name.replace(/[<>{}]/g, '').trim().slice(0, 120) : '';
    if (name === '') problems.push({ field: 'name', code: 'field_invalid' });
    if (problems.length) throw ApiError.invalidFields(problems);
    if (original.status === 'archived') throw new ApiError(409, 'studio_piece_archived');
    const language = input.language as ContentLanguage;
    const from = original.language as ContentLanguage;
    const brand = await this.brandFor(company, original.brand_id);
    await this.agents.ensureDailyRoom(company, 'content', 1);
    await this.agents.ensureFeature(company, 'content', 'studio.write');
    const text = textsOf(original.kind, original.body).filter(Boolean).join('\n').slice(0, 3000);
    const storedBrief = await this.agents.maskForStorage(company, { goal: `Adapt "${original.name}" from ${CONTENT_LANGUAGE_NAMES[from]} into ${CONTENT_LANGUAGE_NAMES[language]}`.slice(0, 200) });
    const rules = productRules(original);
    const request = [
      `Adapt the ${KIND_WORDS[original.kind]} given as data (original_piece, in ${CONTENT_LANGUAGE_NAMES[from]}) for ${CONTENT_LANGUAGE_NAMES[language]} readers of the brand ${brand.name}.`,
      original.kind === 'product_description' ? `Product: ${original.name}` : '',
      'Keep its offer, facts and structure; rewrite it natively for this culture, never word for word.',
    ]
      .filter(Boolean)
      .join('\n');
    return this.writeOne(company, uiLanguage, {
      brandId: brand.id,
      brandName: brand.name,
      kind: original.kind,
      language,
      request,
      storedBrief,
      name: name ?? `${original.name} · ${language.toUpperCase()}`.slice(0, 120),
      context: [{ label: 'original_piece', text }],
      source: { ...rules.keep, adaptedFrom: { id: original.id, name: original.name, language: from }, notes: adaptationNotes(from, language) },
      extraChecks: rules.extraChecks,
      shapeBody: rules.shapeBody,
      instructions: rules.instructions,
    });
  }

  /** The brand, checked: the person may use it and it is active. */
  async brandFor(company: CompanyContext, brandId: string): Promise<{ id: string; name: string }> {
    if (!mayUseBrand(company, brandId)) throw ApiError.invalidFields([{ field: 'brandId', code: 'field_invalid' }]);
    const brand = await this.database.inTenant(company.tenantId, async (client) => (await client.query<{ id: string; name: string; status: string }>('SELECT id, name, status FROM tenant.brands WHERE id = $1', [brandId])).rows[0]);
    if (!brand) throw ApiError.invalidFields([{ field: 'brandId', code: 'field_invalid' }]);
    if (brand.status !== 'active') throw new ApiError(409, 'template_brand_archived');
    return brand;
  }

  describe(brief: Brief, kind: PieceKind, language: ContentLanguage, brandName: string): string {
    return [
      `Write ${KIND_WORDS[kind]} for the brand ${brandName}, in ${CONTENT_LANGUAGE_NAMES[language]}.`,
      `Goal: ${brief.goal}`,
      brief.audience ? `Audience: ${brief.audience}` : '',
      brief.offer ? `Offer: ${brief.offer}` : '',
      brief.keyPoints ? `Key points: ${brief.keyPoints}` : '',
      brief.tone ? `Tone notes: ${brief.tone}` : '',
    ]
      .filter(Boolean)
      .join('\n');
  }

  /** One piece: the run, the checks, one corrective retry, the save (one write action). */
  async writeOne(company: CompanyContext, uiLanguage: Language, jobIn: WriteJob): Promise<WriteResult> {
    // M23-08: up to 3 of the company's best performers most like the brief, as data.
    const found = jobIn.memoryQuery ? await this.memory.examples(company, jobIn.memoryQuery, jobIn.language, null) : null;
    const job: WriteJob = found?.inspiredBy.length ? { ...jobIn, context: [...(jobIn.context ?? []), ...found.context], inspiredBy: found.inspiredBy } : jobIn;
    const options = await this.pieces.checkOptions(company, job.brandId, job.language);
    const { voice, catalogue, scope: voiceScope } = await this.voices.effective(company, job.brandId);
    // The voice block is per app language; the extra languages use the English tone notes.
    const voiceLanguage: Language = job.language === 'ar' || job.language === 'hi' ? job.language : 'en';
    const current: Scope = { kind: job.kind, language: job.language, options, accepted: [], shapeBody: job.shapeBody, extraChecks: job.extraChecks };
    const target = `Studio target: ${JSON.stringify({ kind: job.kind, language: job.language })}`;
    const instructions = [
      `${target}`,
      `Write ${KIND_WORDS[job.kind]} in ${CONTENT_LANGUAGE_NAMES[job.language]} only (its own script), natively, never translated word for word.`,
      'Never invent products, prices, discounts, statistics or claims: use only the brief, the facts and the product list given as data.',
      formatGuide(job.kind),
      `First call ${STUDIO_CHECK_TOOL} with {"name":"…","body":{…}}; fix what it reports; then answer {"action":"final","answer":{"draft":{"name":"…","body":{…}},"confidence":<0 to 1>,"reasons":["…"]}}.`,
      job.instructions ?? '',
      culturePrompt(job.language),
    ]
      .filter(Boolean)
      .join('\n');
    const context = [{ label: 'brand_voice', text: voicePrompt(voiceScope.label, voice, voiceLanguage, catalogue) }, ...(job.context ?? [])];
    const attempt = (feedback?: string) => {
      current.accepted = [];
      return scope.run(current, () =>
        this.agents.run({
          agent: 'content',
          company,
          input: (feedback ? `${job.request}\n\n${feedback}` : job.request).slice(0, 2000),
          dryRun: false,
          language: voiceLanguage,
          tools: [STUDIO_CHECK_TOOL],
          instructions,
          context,
        }),
      );
    };
    const choose = (answerIn: unknown) => {
      const answer = record(answerIn) ?? {};
      const final = record(answer.draft);
      const candidates = [...(final ? [{ name: final.name, body: final.body }] : []), ...[...current.accepted].reverse()];
      let first: PieceChecks | null = null;
      for (const candidate of candidates) {
        const shaped = job.shapeBody ? job.shapeBody(candidate.body) : candidate.body;
        const plain = checkPiece(job.kind, shaped, job.language, options);
        const extra = job.extraChecks?.(plain.body) ?? [];
        const checked = extra.length ? checkPiece(job.kind, shaped, job.language, options, extra) : plain;
        if (!checked.checks.blocking) return { chosen: { name: candidate.name, ...checked }, checks: checked.checks };
        first ??= checked.checks;
      }
      return { chosen: null, checks: first };
    };

    let run = await attempt();
    let outcome = choose(run.answer);
    let retried = false;
    if (!outcome.chosen) {
      const feedback = outcome.checks ? `Your previous draft was refused. Fix exactly these problems: ${describeProblems(outcome.checks, CONTENT_LANGUAGE_NAMES[job.language])}` : `Your previous answer had no draft. Call ${STUDIO_CHECK_TOOL} with a draft, then give the final answer with it.`;
      run = await attempt(feedback);
      outcome = choose(run.answer);
      retried = true;
    }
    if (!outcome.chosen) {
      const checks = outcome.checks;
      const reasons = checks
        ? [
            ...checks.problems.slice(0, 5).map((problem) => ({ code: problem.code, field: problem.path })),
            ...checks.violations.filter((item) => item.severity === 'block').slice(0, 5).map((item) => ({ code: item.code, term: item.term })),
            ...(checks.languageOk ? [] : [{ code: 'language_mismatch' }]),
          ]
        : [{ code: run.status === 'done' ? 'no_draft' : (run.outcomeCode ?? 'no_draft') }];
      return { status: 'failed', runId: run.id, reasons };
    }
    const chosen = outcome.chosen;
    const answer = record(run.answer) ?? {};
    let confidence = typeof answer.confidence === 'number' && Number.isFinite(answer.confidence) ? Math.min(1, Math.max(0, answer.confidence)) : 0.5;
    if (retried) confidence = Math.min(confidence, 0.7);
    if (chosen.checks.warnings) confidence = Math.min(confidence, 0.8);
    const reasons = (Array.isArray(answer.reasons) ? answer.reasons : []).filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map((item) => item.trim().slice(0, 200)).slice(0, 3);
    const modelName = typeof chosen.name === 'string' ? chosen.name.replace(/[<>{}]/g, '').trim().slice(0, 100) : '';
    const name = (job.name ?? (modelName || `${job.storedBrief.goal || job.brandName}`.slice(0, 100))).slice(0, 120) || KIND_WORDS[job.kind];
    const marker: AiMarker = { agent: 'content', runId: run.id, confidence: confidence.toFixed(2), reasons, brief: job.storedBrief, review: 'proposed', ...(job.inspiredBy?.length ? { inspiredBy: job.inspiredBy } : {}) };

    const started = performance.now();
    const batch = job.batch;
    let seq: number;
    try {
      if (batch && batch.seq !== null) seq = batch.seq;
      else {
        seq = await this.agents.reserveAction(company, 'content', run.id, batch ? 'studio.savePieces' : 'studio.savePiece', { kind: job.kind, language: job.language });
        if (batch) Object.assign(batch, { runId: run.id, seq });
      }
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      return { status: 'failed', runId: run.id, reasons: [{ code: error.code, message: messageIn(error.code, uiLanguage) }] };
    }
    try {
      const input = { brandId: job.brandId, kind: job.kind, language: job.language, name, body: chosen.body, checks: chosen.checks, ai: marker, source: job.source ?? null };
      const saved = await this.database.inTenant(company.tenantId, async (client) =>
        job.versionOf
          ? this.pieces.addAiVersion(client, company, job.versionOf, input)
          : job.upsertKey
            ? this.pieces.insertOrVersion(client, company, input, job.upsertKey)
            : { id: await this.pieces.insert(client, company, input), version: 1 },
      );
      if (batch) batch.pieceIds.push(saved.id);
      else await this.agents.settleAction(company, run.id, seq, { executed: true, output: { pieceId: saved.id, version: saved.version, status: 'draft' }, started });
      return { status: 'created', pieceId: saved.id, version: saved.version, runId: run.id, name, confidence: marker.confidence, checks: chosen.checks };
    } catch (error) {
      const code = error instanceof ApiError ? error.code : 'internal_error';
      if (!batch) await this.agents.settleAction(company, run.id, seq, { executed: false, code, started });
      if (!(error instanceof ApiError)) throw error;
      return { status: 'failed', runId: run.id, reasons: [{ code, message: messageIn(code, uiLanguage) }] };
    }
  }
}
