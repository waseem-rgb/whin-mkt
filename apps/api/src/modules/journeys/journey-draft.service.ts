// M09-05: "Describe a journey" — the Journey agent turns a sentence (EN / AR / HI) into a draft
// journey: trigger, steps, waits and branches. It runs through the M02 runtime (agent on/off, the
// per-person limit, the monthly budget, residency, redaction of personal data, <data> framing, the
// run log) with ONE read-only tool, journeys.draft, which checks a definition exactly like a save
// (the step schema, the brand's approved templates, forms, segments and lists) and names every
// problem with its path. The app never takes the model's word: the final definition is checked again
// in code; anything that names something the company does not have is cleared and marked "to fill";
// the draft is saved as a Draft journey (never live: Make live stays a person's act, with its own
// checks) with the AI chip (confidence, reasons, a note per step). Saving counts as one action
// against the Journey agent's daily action cap (WD-104).
import { AsyncLocalStorage } from 'node:async_hooks';
import { Body, Controller, HttpCode, Inject, Injectable, type OnModuleInit, Post } from '@nestjs/common';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { type Language, LANGUAGES } from '../../errors/messages.js';
import { AGENTS } from '../ai/agents.js';
import { AgentsService } from '../ai/agents.service.js';
import { inLanguage } from '../ai/content-checks.js';
import { ToolRegistry } from '../ai/tool-registry.js';
import { objectWithOnly } from '../contacts/contact-input.js';
import { can, type CompanyContext, CurrentAuth, CurrentCompany, mayUseBrand, type RequestAuth, RequirePermission } from '../identity/session-context.js';
import { CONDITION_HELP, type Definition, EVENT_KINDS, isUuid, layoutDefinition, NODE_TYPES, parseDefinition, problemNodeId, TRIGGER_KINDS } from './journey-definition.js';
import { JourneysService } from './journeys.service.js';

export const JOURNEY_DRAFT_TOOL = 'journeys.draft';
export const MAX_JOURNEY_PROMPT = 500;
/** Caps on the model's confidence when the checks find a reason to doubt the draft. */
export const JOURNEY_CONFIDENCE_CAPS = { to_fill: 0.75, cleared: 0.6, used_checked_draft: 0.7, not_covered: 0.55 } as const;
export type JourneyDraftWarning = keyof typeof JOURNEY_CONFIDENCE_CAPS;

export const JOURNEY_DRAFT_INSTRUCTIONS =
  'The person describes an automation in their own words. Turn it into a journey definition: call journeys.draft with {"definition":{...}}; it checks it. ' +
  'If it answers with problems, fix exactly what each problem says (path, expected, hint) and call it again. ' +
  'Use only the templates, forms, pages, segments, lists and date fields journeys.draft lists for this brand; never invent an id. ' +
  'When the request needs something that is not listed (a template, a segment, a person), leave that value out: the person fills it in. ' +
  'Waits keep "quietHours": true. Never ask the person anything back: propose your best reading of the request. ' +
  'When the request says to stop once the person does something (buys, books, replies, registers), put that in "goal":{"condition":{...}} (they leave the journey when it happens), not in a branch. ' +
  'There is no "added to a list" trigger: when the request starts from a list, use segment_joined with a listed segment of the same name if there is one, else manual, and say so in notCovered. ' +
  'Pick templates whose name or label fits the request\'s topic or season; when none fits, leave the template out so the person picks one. ' +
  'When the definition checks out, finish with {"action":"final","answer":{"name":"<a short journey name in the person\'s language>","definition":<the definition you checked>,' +
  '"steps":[{"id":"<step id>","why":"<one plain sentence in the person\'s language: what this step does and why>"}],' +
  '"explanation":"<one or two plain sentences in the person\'s language>","confidence":<0 to 1: how sure you are this matches the request>,' +
  '"reasons":["<up to 3 short reasons, in the person\'s language>"],"notCovered":["<parts of the request a journey cannot do, in the person\'s language; [] when none>"]}}.';

type Accepted = Record<string, unknown>;
type Scope = { company: CompanyContext; brandId: string; accepted: Accepted[]; guide: string };
const scope = new AsyncLocalStorage<Scope>();

const record = (value: unknown): Record<string, unknown> | null => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null);
const texts = (value: unknown, max: number, count: number) =>
  (Array.isArray(value) ? value : [])
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim().slice(0, max))
    .slice(0, count);

/** What each problem code means for the model (path, expected, hint). */
const EXPECTED: Partial<Record<string, { expected: string; hint?: string }>> = {
  field_required: { expected: 'a value', hint: 'Leave the key out entirely when you do not have the value: the person fills it in.' },
  field_invalid: { expected: 'a valid value in the format described' },
  invalid_choice: { expected: 'one of the listed values or ids', hint: 'Use only ids journeys.draft lists for this brand.' },
  journey_template_not_approved: { expected: 'an approved template id of this brand (listed)', hint: 'Leave the template out if none fits.' },
  journey_has_loop: { expected: 'a tree: each step has one way in, no step leads back' },
  journey_edge_duplicate: { expected: 'one next step per step (a branch: one "yes" and one "no")' },
  journey_too_many_steps: { expected: 'at most 60 steps' },
  journey_webhook_not_allowed: { expected: 'no webhook step', hint: 'Leave webhooks to the person.' },
  journey_webhook_secret_missing: { expected: 'no webhook step', hint: 'Leave webhooks to the person.' },
  lead_auto_reply_dlt_missing: { expected: 'an SMS template with a DLT template id', hint: 'Leave the SMS template out if none has one.' },
};

@Injectable()
export class JourneyDraftService implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AgentsService) private readonly agents: AgentsService,
    @Inject(ToolRegistry) private readonly registry: ToolRegistry,
    @Inject(JourneysService) private readonly journeys: JourneysService,
  ) {}

  onModuleInit(): void {
    this.registry.register<{ definition: unknown }>({
      name: JOURNEY_DRAFT_TOOL,
      description: 'Check a draft journey definition for this brand (format and the brand\'s templates, forms, pages, segments and lists below). Answers {"valid":true,"toFill":[...]} or the problems to fix. Saves nothing: the app saves the checked draft as a Draft journey for the person to review.',
      describe: async () => scope.getStore()?.guide ?? '',
      agentScope: ['journey'],
      permission: 'journeys:view',
      kind: 'read',
      // Deliberately loose here: the checks below say exactly what is wrong.
      inputSchema: { type: 'object', properties: { definition: { type: 'object', description: 'the journey definition' } }, required: ['definition'], additionalProperties: false },
      handler: async (_context, input) => {
        const current = scope.getStore();
        if (!current) throw new ApiError(400, 'validation_failed', [{ field: 'definition', code: 'field_invalid' }], {}, { problems: [{ path: 'definition', expected: 'a draft run started from "Describe a journey"', received: 'a run without a request' }] });
        const problems = await this.problemsOf(current, input.definition);
        if (problems.length) throw new ApiError(400, 'validation_failed', [{ field: 'definition', code: 'field_invalid' }], {}, { problems: problems.slice(0, 12) });
        current.accepted.push(input.definition as Accepted);
        const parsed = parseDefinition(input.definition, true);
        return { valid: true, toFill: parsed.problems.map((problem) => problem.field.replace(/^definition\./, '')).slice(0, 20), note: 'The draft checks out. Finish with your final answer now.' };
      },
    });
  }

  /** The draft's problems, as the model needs them to correct itself (values left out are fine). */
  private async problemsOf(current: Scope, raw: unknown): Promise<{ path: string; code: string; expected: string; received: string; hint?: string }[]> {
    const parsed = parseDefinition(raw, false);
    const found: FieldProblem[] = [...parsed.problems];
    if (!parsed.definition.nodes.length) found.push({ field: 'definition.nodes', code: 'journey_no_steps' });
    if (!found.length) found.push(...(await this.journeys.referenceProblems(current.company, current.brandId, parsed.definition)));
    return found.map((problem) => {
      const path = problem.field.replace(/^definition\.?/, '') || 'definition';
      const help = EXPECTED[problem.code] ?? { expected: problem.code.replace(/_/g, ' ') };
      return { path, code: problem.code, expected: help.expected, received: JSON.stringify(valueAt(raw, path) ?? null).slice(0, 120), ...(help.hint && { hint: help.hint }) };
    });
  }

  /** What the agent may use for this brand, as text for its tool description (names and ids only, no personal data). */
  private async guideFor(company: CompanyContext, brandId: string): Promise<string> {
    const options = await this.journeys.options(company);
    const ofBrand = <T extends { brandId: string | null }>(list: T[]) => list.filter((item) => item.brandId === null || item.brandId === brandId);
    const quote = (text: string) => JSON.stringify(text.slice(0, 80));
    const lines = [
      'Definition format: {"trigger":{"kind":"form_submitted","formId":"<id or leave out for any form>"},"entry":{"reEntry":"never"},"goal":null or {"condition":<a condition>},"start":"<first step id>",' +
        '"nodes":[{"id":"<a-z, 0-9, - or _>","type":"<step type>","config":{...}}],"edges":[{"from":"<id>","to":"<id>"},{"from":"<branch id>","to":"<id>","branch":"yes"}]}.',
      `Trigger kinds: ${TRIGGER_KINDS.join(', ')}. form_submitted {formId?}, page_visit {pageId?}, segment_joined {segmentId}, purchase {source:"any"|"finance"|"manual"}, date {field, time:"HH:MM"}, score_changed {atLeast}, manual {}.`,
      `Step types: ${NODE_TYPES.join(', ')}.`,
      'Step configs: send_email {templateId}, send_sms {templateId}, send_whatsapp {template:"<name>", language:"<code>"}, send_push {title, body, category:"promotional"|"service"}, ' +
        'wait {mode:"duration", amount, unit:"minutes"|"hours"|"days", quietHours:true} or {mode:"until", time:"HH:MM", quietHours:true}, branch {condition}, tag {add:[..], remove:[..]}, ' +
        'list {listId, action:"add"|"remove"}, lead_stage {status:"working"|"qualified"|"lost"}, assign_owner {userId} (leave out), create_task {title, dueInDays}, notify {userId} (leave out), crm {}, exit {}.',
      `Conditions: ${CONDITION_HELP} Events: ${EVENT_KINDS.join(', ')}.`,
      'A branch has one edge with "branch":"yes" and at most one with "branch":"no"; every other step has at most one next step. No loops.',
      'This brand has:',
      ...options.templates.filter((item) => item.brandId === brandId).map((item) => `- ${item.channel} template id=${item.id} category=${item.category} name=${quote(item.name)}`),
      ...options.whatsapp.filter((item) => item.brandId === brandId).map((item) => `- whatsapp template name=${item.name} language=${item.language} category=${item.category} label=${quote(item.label)}`),
      ...ofBrand(options.forms).map((item) => `- form id=${item.id} name=${quote(item.name)}`),
      ...ofBrand(options.pages).map((item) => `- page id=${item.id} name=${quote(item.name)}`),
      ...ofBrand(options.segments).map((item) => `- segment id=${item.id} name=${quote(item.name)}`),
      ...ofBrand(options.lists).map((item) => `- list id=${item.id} name=${quote(item.name)}`),
      ...options.dateFields.map((item) => `- date field key=${item.key} label=${quote(item.label)}`),
    ];
    return lines.join('\n');
  }

  /** POST /v1/journeys/draft { brandId, prompt, language? } → a Draft journey with the AI chip. */
  async draft(company: CompanyContext, uiLanguage: Language, body: unknown) {
    if (!can(company, 'journeys:edit') || !can(company, 'agents:use')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['brandId', 'prompt', 'language']);
    const language = (LANGUAGES as readonly unknown[]).includes(input.language) ? (input.language as Language) : uiLanguage;
    const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : '';
    const problems: FieldProblem[] = [];
    if (!prompt || prompt.length > MAX_JOURNEY_PROMPT) problems.push({ field: 'prompt', code: prompt ? 'field_too_long' : 'field_required' });
    if (!isUuid(input.brandId) || !mayUseBrand(company, input.brandId)) problems.push({ field: 'brandId', code: input.brandId === undefined ? 'field_required' : 'invalid_choice' });
    if (problems.length) throw ApiError.invalidFields(problems);
    const brandId = input.brandId as string;
    const brand = await this.database.inTenant(company.tenantId, async (client) => (await client.query<{ status: string }>('SELECT status FROM tenant.brands WHERE id = $1', [brandId])).rows[0]);
    if (!brand || brand.status !== 'active') throw ApiError.invalidFields([{ field: 'brandId', code: 'invalid_choice' }]);

    // Before any model call: the Journey agent is on, today's action cap has room for the save,
    // and the person is within the draft's per-person limit.
    await this.agents.ensureDailyRoom(company, 'journey', 1);
    await this.agents.ensureFeature(company, 'journey', 'journeys.draft');

    const current: Scope = { company, brandId, accepted: [], guide: await this.guideFor(company, brandId) };
    const run = await scope.run(current, () =>
      this.agents.run({ agent: 'journey', company, input: prompt, dryRun: false, language, tools: [JOURNEY_DRAFT_TOOL], instructions: JOURNEY_DRAFT_INSTRUCTIONS }),
    );
    if (run.status !== 'done') throw new ApiError(422, 'journey_draft_failed', [], {}, { runId: run.id, reason: run.outcomeCode });

    const answer = record(run.answer) ?? {};
    const warnings: JourneyDraftWarning[] = [];
    // The final answer's definition if its shape reads (names of things the brand does not have are
    // cleared below), else the last one journeys.draft accepted.
    let chosen: unknown = answer.definition;
    if (!readable(chosen)) {
      chosen = [...current.accepted].reverse()[0] ?? null;
      if (!chosen) throw new ApiError(422, 'journey_draft_failed', [], {}, { runId: run.id, reason: 'no_valid_definition' });
      warnings.push('used_checked_draft');
    }
    const { definition, cleared } = await this.clean(company, brandId, chosen);
    if (cleared) warnings.push('cleared');
    // "To fill": what going live would still ask for (each with its step).
    const strict = parseDefinition(definition, true).problems;
    // Values only going live asks for (e.g. a WhatsApp template's offer code) are left to fill too.
    for (const problem of await this.journeys.referenceProblems(company, brandId, definition, true)) {
      if (problem.code === 'field_required' && !strict.some((item) => item.field === problem.field)) strict.push(problem);
    }
    if (strict.length) warnings.push('to_fill');
    const notCovered = texts(answer.notCovered, 200, 5).filter((item) => inLanguage(item, language));
    if (notCovered.length) warnings.push('not_covered');

    let confidence = typeof answer.confidence === 'number' && Number.isFinite(answer.confidence) ? Math.min(1, Math.max(0, answer.confidence)) : 0.5;
    for (const warning of warnings) confidence = Math.min(confidence, JOURNEY_CONFIDENCE_CAPS[warning]);
    const ids = new Set(definition.nodes.map((node) => node.id));
    const steps: Record<string, string> = {};
    for (const item of Array.isArray(answer.steps) ? answer.steps.slice(0, 60) : []) {
      const step = record(item);
      if (step && typeof step.id === 'string' && ids.has(step.id) && typeof step.why === 'string' && step.why.trim() && inLanguage(step.why, language)) steps[step.id] = step.why.trim().slice(0, 300);
    }
    const given = typeof answer.explanation === 'string' ? answer.explanation.trim().slice(0, 600) : '';
    const modelName = typeof answer.name === 'string' ? answer.name.replace(/[<>{}]/g, '').trim().slice(0, 100) : '';
    const masked = await this.agents.maskForStorage(company, { prompt });
    const name = modelName && inLanguage(modelName, language) ? modelName : masked.prompt.slice(0, 100);
    const fill = [...new Set(strict.map((problem) => problem.field))].slice(0, 30);
    const detail = {
      language,
      runId: run.id,
      agent: AGENTS.journey.name,
      prompt: masked.prompt,
      explanation: given && inLanguage(given, language) ? given : '',
      confidence: (Math.round(confidence * 100) / 100).toFixed(2),
      reasons: texts(answer.reasons, 300, 5).filter((reason) => inLanguage(reason, language)),
      warnings,
      steps,
      fill,
      ...(notCovered.length ? { notCovered } : {}),
    };

    // Saving is the agent's one write action of this run: it counts against today's cap.
    const started = performance.now();
    const seq = await this.agents.reserveAction(company, 'journey', run.id, 'journeys.saveDraft', { brandId, steps: definition.nodes.length });
    try {
      const journey = await this.journeys.create(company, { brandId, name, description: (detail.explanation || masked.prompt).slice(0, 500), definition }, { origin: 'ai', detail, agentName: AGENTS.journey.name });
      await this.agents.settleAction(company, run.id, seq, { executed: true, output: { journeyId: journey.id, status: 'draft' }, started });
      return {
        journeyId: journey.id,
        runId: run.id,
        confidence: detail.confidence,
        reasons: detail.reasons,
        warnings,
        toFill: strict.map((problem) => ({ field: problem.field, code: problem.code, nodeId: problemNodeId(definition, problem.field) })),
        journey,
      };
    } catch (error) {
      await this.agents.settleAction(company, run.id, seq, { executed: false, code: error instanceof ApiError ? error.code : 'internal_error', started });
      throw error;
    }
  }

  /**
   * The definition to save: read without the strict checks, laid out for the canvas, with anything
   * that names what the brand does not have (another brand's template, an unknown form) cleared so
   * the person fills it in.
   */
  private async clean(company: CompanyContext, brandId: string, raw: unknown): Promise<{ definition: Definition; cleared: boolean }> {
    const definition = structuredClone(parseDefinition(raw, false).definition);
    let cleared = false;
    for (const problem of await this.journeys.referenceProblems(company, brandId, definition)) {
      const match = /^definition\.(nodes\.(\d+)\.config|trigger)\.([A-Za-z]+)/.exec(problem.field);
      if (!match) continue;
      const target = match[2] !== undefined ? definition.nodes[Number(match[2])]?.config : (definition.trigger as Record<string, unknown>);
      if (target && match[3] !== 'offer') {
        if (match[2] !== undefined) delete target[match[3]!];
        else target[match[3]!] = null;
        cleared = true;
      }
    }
    return { definition: layoutDefinition(definition), cleared };
  }
}

/** A definition whose shape reads (the step schema, edges, a tree) and has at least one step. */
function readable(raw: unknown): boolean {
  if (!record(raw)) return false;
  const parsed = parseDefinition(raw, false);
  return parsed.problems.length === 0 && parsed.definition.nodes.length > 0;
}

function valueAt(raw: unknown, path: string): unknown {
  let value: unknown = raw;
  for (const part of path.split('.')) {
    if (value === null || typeof value !== 'object') return undefined;
    value = (value as Record<string, unknown>)[part];
  }
  return value;
}

/** M09-05: POST /v1/journeys/draft (agents:use; the service also needs journeys:edit). */
@Controller('journeys/draft')
export class JourneyDraftController {
  constructor(@Inject(JourneyDraftService) private readonly drafts: JourneyDraftService) {}

  @Post()
  @HttpCode(200)
  @RequirePermission('agents:use')
  draft(@CurrentCompany() company: CompanyContext, @CurrentAuth() auth: RequestAuth, @Body() body: unknown) {
    return this.drafts.draft(company, auth.user.language, body);
  }
}
