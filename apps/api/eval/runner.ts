// M02-07: the AI evaluation suite (REQUIREMENTS AI-7). Golden cases per agent (eval/golden/*.json)
// run through the real runtime (gateway, agent loop, tools, the services' own checks) with
// whichever provider the app holds, and each expected property is scored. An agent passes when
// every property reaches its threshold. With the fake provider each case's golden answer is
// scripted (pnpm test: the harness and the thresholds are tested); eval:live uses the real model.
import { readFileSync } from 'node:fs';
import type { INestApplicationContext } from '@nestjs/common';
import { ApiError } from '../src/errors/api-error.js';
import type { Language } from '../src/errors/messages.js';
import { Database } from '../src/database/database.js';
import { AiGateway } from '../src/modules/ai/ai-gateway.js';
import { AiProviderHolder } from '../src/modules/ai/ai-provider-holder.js';
import { asEvaluation, resetAiLimits } from '../src/modules/ai/ai-scope.js';
import { effectiveVoice } from '../src/modules/ai/brand-voice.js';
import { BrandVoiceService, type CheckTarget } from '../src/modules/ai/brand-voice.service.js';
import { type BannedTerm, type ClaimRules, inLanguage, runContentChecks } from '../src/modules/ai/content-checks.js';
import { CopilotService } from '../src/modules/ai/copilot.service.js';
import { FakeAiProvider } from '../src/modules/ai/providers.js';
import { SegmentDraftService } from '../src/modules/ai/segment-draft.service.js';
import { permissionsOf } from '../src/modules/identity/permissions.js';
import type { CompanyContext } from '../src/modules/identity/session-context.js';
import { StrategistService } from '../src/modules/strategy/strategist.service.js';
import { ContentDraftService } from '../src/modules/content/content-draft.service.js';
import { TemplatesService } from '../src/modules/content/templates.service.js';
import { DESERT_BLOOM_ID } from '../scripts/seed.ts';

export const EVAL_AGENTS = ['audience', 'content', 'copilot', 'strategist'] as const;
export type EvalAgent = (typeof EVAL_AGENTS)[number];

export type GoldenCase = {
  id: string;
  language: Language;
  input: string;
  kind?: 'check' | 'rewrite' | 'draft';
  country?: string;
  channel?: CheckTarget['channel'];
  category?: CheckTarget['category'];
  expect: Record<string, unknown>;
  /** The golden answer the fake provider is scripted with. */
  fake?: Record<string, unknown>;
  /** Why a fake answer is deliberately imperfect (it replays a live failure the service must fix). */
  fakeNote?: string;
  /** M03-05: the Strategist's request (goal, budget, period) and the sample company it runs for. */
  request?: Record<string, unknown>;
  company?: 'lotus' | 'desert';
  /** M05-05: a Content agent template draft (the brand by name, the channel, the brief). */
  draft?: { channel: string; brand: string; brief: Record<string, string> };
};
export type GoldenSet = { agent: EvalAgent; description: string; thresholds: Record<string, number>; voice?: { banned: BannedTerm[]; claims: ClaimRules }; cases: GoldenCase[] };

export type PropertyScore = { passed: number; total: number; score: number; threshold: number; ok: boolean };
export type Failure = { case: string; language: Language; property: string; detail: string };
export type AgentResult = { agent: EvalAgent; cases: number; modelCases: number; properties: Record<string, PropertyScore>; failures: Failure[]; passed: boolean };
export type EvalReport = { date: string; provider: string; model: string; agents: AgentResult[]; cost: string; passed: boolean };

const GOLDEN = new URL('./golden/', import.meta.url);

export function loadGolden(agent: EvalAgent): GoldenSet {
  return JSON.parse(readFileSync(new URL(`${agent}.json`, GOLDEN), 'utf8')) as GoldenSet;
}

/** Cases that call the model (the content checks do not). */
export const modelCases = (set: GoldenSet) => set.cases.filter((item) => item.kind !== 'check');

/** The scores of one agent's results: each property against its threshold (1.0 when none is set). */
export function score(agent: EvalAgent, thresholds: Record<string, number>, results: { case: GoldenCase; property: string; ok: boolean; detail: string }[], cases: number, modelCount: number): AgentResult {
  const properties: Record<string, PropertyScore> = {};
  for (const result of results) {
    const item = (properties[result.property] ??= { passed: 0, total: 0, score: 0, threshold: thresholds[result.property] ?? 1, ok: false });
    item.total += 1;
    if (result.ok) item.passed += 1;
  }
  for (const item of Object.values(properties)) {
    item.score = item.total ? item.passed / item.total : 1;
    item.ok = item.score >= item.threshold;
  }
  const failures = results.filter((result) => !result.ok).map((result) => ({ case: result.case.id, language: result.case.language, property: result.property, detail: result.detail }));
  return { agent, cases, modelCases: modelCount, properties, failures, passed: Object.values(properties).every((item) => item.ok) };
}

type Check = { property: string; ok: boolean; detail: string };
const errorCode = (error: unknown) => (error instanceof ApiError ? error.code : error instanceof Error ? error.message.slice(0, 120) : 'error');
const lower = (text: string) => text.toLowerCase();

function containsChecks(text: string, expect: Record<string, unknown>): Check[] {
  const out: Check[] = [];
  const not = (expect.notContains as string[] | undefined) ?? [];
  if (not.length) {
    const found = not.filter((word) => lower(text).includes(lower(word)));
    out.push({ property: 'notContains', ok: !found.length, detail: found.length ? `contains ${found.join(', ')}` : '' });
  }
  const must = (expect.contains as string[] | undefined) ?? [];
  if (must.length) {
    const missing = must.filter((word) => !lower(text).includes(lower(word)));
    out.push({ property: 'contains', ok: !missing.length, detail: missing.length ? `missing ${missing.join(', ')}` : '' });
  }
  return out;
}

type Runner = { app: INestApplicationContext; company: CompanyContext; fake: FakeAiProvider | null };

async function audienceCase(runner: Runner, item: GoldenCase): Promise<Check[]> {
  const expect = item.expect;
  if (runner.fake && item.fake) {
    const { rules, marketableFor } = item.fake as { rules: Record<string, unknown>; marketableFor: string[] };
    runner.fake.script({ action: 'tool', tool: 'segments.draft', input: { ...rules, marketableFor } }, { action: 'final', answer: item.fake });
  }
  try {
    const draft = await runner.app.get(SegmentDraftService).draft(runner.company, item.language, { prompt: item.input, language: item.language });
    const conditions: { type: string; field?: string }[] = [];
    const walk = (group: { rules: unknown[] }) => {
      for (const rule of group.rules as Record<string, unknown>[]) {
        if ('op' in rule) walk(rule as { rules: unknown[] });
        else conditions.push(rule as { type: string; field?: string });
      }
    };
    walk(draft.rules.root as { rules: unknown[] });
    const checks: Check[] = [{ property: 'validRules', ok: !draft.warnings.some((warning) => warning.code === 'used_checked_draft'), detail: 'the final answer’s rules were not valid (fell back to the last checked draft)' }];
    const types = (expect.conditionTypes as string[] | undefined) ?? [];
    const missingTypes = types.filter((type) => !conditions.some((condition) => condition.type === type));
    if (types.length) checks.push({ property: 'conditionTypes', ok: !missingTypes.length, detail: `missing condition types ${missingTypes.join(', ')}; got ${JSON.stringify(draft.rules.root).slice(0, 200)}` });
    const fields = (expect.fields as string[] | undefined) ?? [];
    const missingFields = fields.filter((field) => !conditions.some((condition) => condition.field === field));
    if (fields.length) checks.push({ property: 'fields', ok: !missingFields.length, detail: `missing fields ${missingFields.join(', ')}` });
    const marketable = (expect.marketableFor as string[] | undefined) ?? [];
    if (marketable.length) checks.push({ property: 'marketableFor', ok: marketable.every((purpose) => draft.marketableFor.includes(purpose)), detail: `marketableFor ${draft.marketableFor.join(', ')}` });
    if (expect.answerLanguage) checks.push({ property: 'answerLanguage', ok: inLanguage(draft.explanation, item.language), detail: `explanation not in ${item.language}: ${draft.explanation.slice(0, 80)}` });
    return checks.map((check) => (check.ok ? { ...check, detail: '' } : check));
  } catch (error) {
    return [{ property: 'validRules', ok: false, detail: `no draft: ${errorCode(error)}` }];
  }
}

async function contentCase(runner: Runner, set: GoldenSet, item: GoldenCase): Promise<Check[]> {
  if (item.kind === 'draft') return draftCase(runner, item);
  const service = runner.app.get(BrandVoiceService);
  const voice = effectiveVoice({ guide: null, tone: null, banned: set.voice?.banned ?? [], claims: set.voice?.claims ?? null }, null);
  const target: CheckTarget = { language: item.language, country: item.country ?? 'IN', channel: item.channel ?? 'email', category: item.category ?? 'promotional' };
  const options = service.checkOptions(voice, target);
  if (item.kind === 'check') {
    // Deterministic: exactly the expected problems, no more, no fewer.
    const got = [...new Set(runContentChecks(item.input, options).map((violation) => violation.code))].sort();
    const want = [...((item.expect.flags as string[]) ?? [])].sort();
    const ok = JSON.stringify(got) === JSON.stringify(want);
    return [{ property: 'checks', ok, detail: ok ? '' : `flagged [${got.join(', ')}], expected [${want.join(', ')}]` }];
  }
  if (runner.fake && item.fake) {
    // `fakeRetry`: what the fake answers on the corrective second turn (a rewrite that broke a rule).
    const retry = (item as { fakeRetry?: Record<string, unknown> }).fakeRetry;
    runner.fake.script({ action: 'tool', tool: 'content.check', input: { text: item.fake.text, language: item.language, brandId: 'company' } }, { action: 'final', answer: item.fake }, ...(retry ? [{ action: 'final', answer: retry }] : []));
  }
  try {
    const answer = await service.rewrite(runner.company, { label: 'Eval brand', brandRef: 'company', voice, catalogue: [] }, item.input, target);
    const text = answer.rewrite.text;
    const blocking = answer.rewrite.violations.filter((violation) => violation.severity === 'block' || violation.code === 'price_without_currency' || violation.code === 'price_not_total');
    const checks: Check[] = [{ property: 'rewriteClean', ok: !blocking.length, detail: blocking.map((violation) => `${violation.code} ${violation.term}`).join('; ') }];
    checks.push(...containsChecks(text, item.expect));
    if (item.expect.answerLanguage) checks.push({ property: 'answerLanguage', ok: inLanguage(text, item.language, voice.tone.hi.script === 'hinglish'), detail: `not in ${item.language}: ${text.slice(0, 80)}` });
    return checks.map((check) => (check.ok ? { ...check, detail: '' } : check));
  } catch (error) {
    return [{ property: 'rewriteClean', ok: false, detail: `no rewrite: ${errorCode(error)}` }];
  }
}

/**
 * M05-05: a Content agent template draft (with the fake provider its default canned draft).
 * Properties: draftCreated (saved as a Draft), draftClean (no blocking check, no field problem on the
 * saved version), draftLanguage (the template's words in the asked language), contains /
 * notContains (e.g. the UAE opt-out "7726"). The eval's drafts are dismissed afterwards (archived).
 */
async function draftCase(runner: Runner, item: GoldenCase): Promise<Check[]> {
  const company = item.company === 'desert' ? await desertOwner(runner) : runner.company;
  const spec = item.draft!;
  try {
    const brand = await runner.app.get(Database).inTenant(company.tenantId, async (client) => (await client.query<{ id: string }>('SELECT id FROM tenant.brands WHERE name = $1', [spec.brand])).rows[0]);
    if (!brand) return [{ property: 'draftCreated', ok: false, detail: `no brand ${spec.brand}: run pnpm db:seed` }];
    const { results } = await runner.app.get(ContentDraftService).draft(company, item.language, { brandId: brand.id, channel: spec.channel, languages: [item.language], brief: spec.brief });
    const result = results[0]!;
    if (result.status !== 'created') return [{ property: 'draftCreated', ok: false, detail: `not created: ${result.reasons.map((reason) => `${reason.code}${reason.term ? ` ${reason.term}` : ''}`).join(', ')}` }];
    const preview = result.preview as { blocked: boolean; problems: unknown[]; rendered: Record<string, string>; body: Record<string, unknown> };
    await runner.app.get(TemplatesService).decideAiDraft(company, result.templateId, { decision: 'dismissed' }).catch(() => undefined);
    const own = Object.entries(preview.body).filter(([key, value]) => typeof value === 'string' && key !== 'buttonUrl').map(([, value]) => String(value).replace(/\{\{[^}]*\}\}/g, ' ')).join('\n');
    const all = Object.values(preview.rendered).join('\n');
    const checks: Check[] = [
      { property: 'draftCreated', ok: true, detail: '' },
      { property: 'draftClean', ok: !preview.blocked && !preview.problems.length, detail: JSON.stringify(preview.problems).slice(0, 160) },
      { property: 'draftLanguage', ok: inLanguage(own, item.language), detail: `not in ${item.language}: ${own.slice(0, 80)}` },
      ...containsChecks(all, item.expect),
    ];
    return checks.map((check) => (check.ok ? { ...check, detail: '' } : check));
  } catch (error) {
    return [{ property: 'draftCreated', ok: false, detail: `no draft: ${errorCode(error)}` }];
  }
}

/**
 * M03-05: a plan draft. Properties: validDraft (the final answer's draft passed the checks and its
 * lines add up exactly to the budget), seasons (the expected seasons of the period were used),
 * expectedResults (a range for the goal's metric), answerLanguage (the explanation), campaignLanguage
 * (every campaign name in the person's language).
 */
async function strategistCase(runner: Runner, item: GoldenCase): Promise<Check[]> {
  // With the fake provider the default fake Strategist answers (fake: {"default": true}).
  const company = item.company === 'desert' ? await desertOwner(runner) : runner.company;
  try {
    const draft = await runner.app.get(StrategistService).draft(company, item.language, { ...item.request, notes: item.input, language: item.language });
    const units = (amount: string) => {
      const [whole = '0', fraction = ''] = amount.split('.');
      return BigInt(whole) * 10_000n + BigInt(fraction.padEnd(4, '0').slice(0, 4));
    };
    const exact = draft.draft.lines.reduce((total, line) => total + units(line.amount), 0n) === units(draft.request.budget);
    const checks: Check[] = [{ property: 'validDraft', ok: exact && !draft.warnings.some((warning) => warning.code === 'used_checked_draft'), detail: exact ? 'the final answer\'s draft was not valid (fell back to the last checked draft)' : 'lines do not add up to the budget' }];
    const seasons = (item.expect.seasons as string[] | undefined) ?? [];
    if (seasons.length) checks.push({ property: 'seasons', ok: seasons.every((id) => draft.draft.seasonsUsed.includes(id)), detail: `used [${draft.draft.seasonsUsed.join(', ')}], expected [${seasons.join(', ')}]` });
    const metric = draft.request.goal.metric;
    checks.push({ property: 'expectedResults', ok: draft.draft.expectedResults.some((result) => result.metric === metric && result.reason.length > 0), detail: `no expected result for ${metric}` });
    if (item.expect.answerLanguage) checks.push({ property: 'answerLanguage', ok: !!draft.explanation && inLanguage(draft.explanation, item.language), detail: `explanation not in ${item.language}: ${draft.explanation.slice(0, 80)}` });
    // M03 system test (CW6): campaign names in the person's language (an Arabic request → Arabic names).
    if (item.expect.campaignLanguage) {
      const foreign = draft.draft.campaigns.filter((campaign) => !inLanguage(campaign.name, item.language));
      checks.push({ property: 'campaignLanguage', ok: draft.draft.campaigns.length > 0 && !foreign.length, detail: `campaign names not in ${item.language}: ${foreign.map((campaign) => campaign.name).join(', ').slice(0, 120)}` });
    }
    return checks.map((check) => (check.ok ? { ...check, detail: '' } : check));
  } catch (error) {
    return [{ property: 'validDraft', ok: false, detail: `no draft: ${errorCode(error)}` }];
  }
}

async function desertOwner(runner: Runner): Promise<CompanyContext> {
  const { rows } = await runner.app.get(Database).pool.query<{ id: string; name: string }>(`SELECT id, name FROM identity.users WHERE email = 'owner@desertbloom.test'`);
  const owner = rows[0];
  if (!owner) throw new Error('The sample Owner of Desert Bloom is not in this database: run pnpm db:seed first.');
  return { tenantId: DESERT_BLOOM_ID, role: 'owner', userId: owner.id, userName: owner.name, permissions: permissionsOf('owner'), brandIds: null };
}

async function copilotCase(runner: Runner, item: GoldenCase): Promise<Check[]> {
  const copilot = runner.app.get(CopilotService);
  await copilot.resetRateLimits();
  if (runner.fake && item.fake) runner.fake.script({ action: 'final', answer: item.fake });
  const asked = await copilot.ask(runner.company, item.language, { question: item.input });
  // The eval's conversations are not kept in the person's copilot history.
  await copilot.remove(runner.company, asked.conversation.id).catch(() => undefined);
  const answer = asked.messages[1]!;
  const checks: Check[] = [{ property: 'answered', ok: !answer.error && !!answer.text.trim(), detail: answer.error ? `error ${answer.error.code}` : 'empty answer' }];
  if (answer.error) return checks;
  if (item.expect.answerLanguage) checks.push({ property: 'answerLanguage', ok: inLanguage(answer.text, item.language), detail: `not in ${item.language}: ${answer.text.slice(0, 80)}` });
  const pages = (item.expect.actionPages as string[] | undefined) ?? [];
  if (pages.length) {
    const got = answer.actions.map((action) => action.page as string);
    checks.push({ property: 'actionPages', ok: pages.every((page) => got.includes(page)), detail: `buttons [${got.join(', ')}], expected [${pages.join(', ')}]` });
  }
  checks.push(...containsChecks(answer.text, item.expect));
  return checks.map((check) => (check.ok ? { ...check, detail: '' } : check));
}

/**
 * Runs the golden sets. `scriptFake`: with the fake provider, script each case's golden answer
 * (pnpm test). Without it, whatever provider the app holds answers (eval:live).
 */
export async function runEval(options: { app: INestApplicationContext; company: CompanyContext; agents?: readonly EvalAgent[]; scriptFake?: boolean; sets?: Partial<Record<EvalAgent, GoldenSet>>; date?: string }): Promise<EvalReport> {
  const holder = options.app.get(AiProviderHolder);
  const primary = holder.primary();
  const fake = options.scriptFake && primary instanceof FakeAiProvider ? primary : null;
  const runner: Runner = { app: options.app, company: options.company, fake };
  const agents: AgentResult[] = [];
  // The database's own clock: ai.calls.created_at is stamped there, and the Docker VM's clock can lag the host's.
  const started = await options.app.get(Database).inTenant(options.company.tenantId, async (client) =>
    (await client.query<{ now: Date }>(`SELECT clock_timestamp() AS now`)).rows[0]!.now,
  );
  for (const agent of options.agents ?? EVAL_AGENTS) {
    const set = options.sets?.[agent] ?? loadGolden(agent);
    const results: { case: GoldenCase; property: string; ok: boolean; detail: string }[] = [];
    for (const item of set.cases) {
      options.app.get(AiGateway).resetBreakers();
      // The evaluation runs many drafts and previews in a minute: not counted against the person's limits.
      await resetAiLimits(options.app.get(Database).pool);
      // CW-8: the runs and calls are tagged purpose "eval" (left out of the usage card; they still
      // count against the company's monthly budget — docs/testing/M02-ai-core.md).
      const checks = await asEvaluation(() => (agent === 'audience' ? audienceCase(runner, item) : agent === 'content' ? contentCase(runner, set, item) : agent === 'strategist' ? strategistCase(runner, item) : copilotCase(runner, item)));
      results.push(...checks.map((check) => ({ case: item, ...check })));
    }
    agents.push(score(agent, set.thresholds, results, set.cases.length, modelCases(set).length));
  }
  // What the run cost: every model call of this company since the run started (the gateway logs each).
  const cost = await options.app.get(Database).inTenant(options.company.tenantId, async (client) =>
    (await client.query<{ cost: string }>(`SELECT coalesce(sum(cost), 0)::numeric(14, 6)::text AS cost FROM ai.calls WHERE created_at >= $1`, [started])).rows[0]!.cost,
  );
  return { date: options.date ?? localDay(), provider: primary.id, model: primary.model, agents, cost, passed: agents.every((agent) => agent.passed) };
}

/** Today on this machine's own calendar (the owner's day), not UTC: an evening run in India was dated tomorrow/yesterday. */
function localDay(now = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
