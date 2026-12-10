// M03-05: the Strategist agent's plan draft — the draft format and its checks (unit), and
// POST /v1/plans/draft → review → "Use this draft" / Dismiss, always with the fake provider.
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DESERT_BLOOM_ID, DESERT_OWNER, LOTUS_ID, LOTUS_MANAGER, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { AiGateway } from '../ai/ai-gateway.js';
import { AiProviderHolder } from '../ai/ai-provider-holder.js';
import { resetAiLimits } from '../ai/ai-scope.js';
import { fakeStrategistStep } from '../ai/fake-strategist.js';
import { FakeAiProvider } from '../ai/providers.js';
import { Database } from '../../database/database.js';
import { type DraftIssue, type DraftRequest, EXAMPLE_REQUEST, EXAMPLE_SEASONS, explainPlanDraft, PLAN_DRAFT_EXAMPLE, seasonsIn } from './plan-draft-rules.js';
import { draftGuide } from './strategist.service.js';

const at = (issues: DraftIssue[], path: string) => issues.find((issue) => issue.path === path);
const context = { request: EXAMPLE_REQUEST, seasons: EXAMPLE_SEASONS };
const clone = () => JSON.parse(JSON.stringify(PLAN_DRAFT_EXAMPLE));

describe('M03-05 the plan draft format and its checks (unit)', () => {
  it('the worked example the model is given passes the checks (no drift) and is in the tool description', () => {
    expect(explainPlanDraft(PLAN_DRAFT_EXAMPLE, context)).toEqual([]);
    expect(draftGuide()).toContain(JSON.stringify(PLAN_DRAFT_EXAMPLE));
  });

  it('campaign names must be in the person\'s language (live eval: an English request got Hindi names)', () => {
    const draft = clone();
    const english = { ...context, language: 'en' as const };
    expect(explainPlanDraft(draft, english)).toEqual([]);
    draft.campaigns[0].name = 'दीपावली ऑफ़र';
    const issues = explainPlanDraft(draft, english);
    expect(issues.some((issue: DraftIssue) => issue.path === 'campaigns[0].name' && /English/.test(issue.expected) && !!issue.hint)).toBe(true);
    // Without a language (e.g. the worked example's own check) nothing changes.
    expect(explainPlanDraft(clone(), context)).toEqual([]);
  });

  it('precise feedback with path, expected, received and a hint', () => {
    const draft = clone();
    draft.lines[0].amount = 12000;
    draft.lines[1].amount = '17000';
    draft.channelMix[0].percent = '55';
    draft.campaigns[1].endsOn = '2027-04-10';
    draft.calendar[0].campaigns = ['Ramadan evenings'];
    draft.seasonsUsed = ['diwali'];
    draft.expectedResults = [{ metric: 'revenue', low: '1000', high: '500', reason: 'x' }];
    draft.extra = 1;
    const issues = explainPlanDraft(draft, context);
    expect(at(issues, 'lines[0].amount')).toMatchObject({ received: '12000', hint: 'send "12000" as a string: money is never a number' });
    expect(at(issues, 'channelMix')).toMatchObject({ expected: 'percents adding up to exactly 100', received: '"105.00"' });
    expect(at(issues, 'campaigns[1].endsOn')!.expected).toContain('from 2027-01-01 to 2027-03-31');
    const calendar = clone();
    calendar.calendar[0].campaigns = ['Ramadan evenings'];
    expect(at(explainPlanDraft(calendar, context), 'calendar[0].campaigns[0]')!.expected).toContain('a campaign running in the week of 2027-01-04');
    expect(at(issues, 'seasonsUsed[0]')).toMatchObject({ received: '"diwali"', hint: 'seasons in this period: dsf, ramadan' });
    expect(at(issues, 'expectedResults[0].high')!.expected).toContain('at least low');
    expect(at(issues, 'expectedResults')!.expected).toContain('"leads"');
    expect(at(issues, 'extra')!.expected).toContain('no "extra"');
  });

  it('M03 system test (CW6): a campaign shorter than 3 days is refused with a hint to build up to its peak', () => {
    const blast = clone();
    blast.campaigns[0] = { ...blast.campaigns[0], startsOn: '2027-01-01', endsOn: '2027-01-01' };
    const issue = at(explainPlanDraft(blast, context), 'campaigns[0].endsOn')!;
    expect(issue.expected).toBe('a campaign of at least 3 days (endsOn on or after 2027-01-03)');
    expect(issue.hint).toContain('one-day sale or holiday is the peak of a longer campaign');
    const two = clone();
    two.campaigns[0] = { ...two.campaigns[0], startsOn: '2027-01-01', endsOn: '2027-01-02' };
    expect(at(explainPlanDraft(two, context), 'campaigns[0].endsOn')).toBeDefined();
    const three = clone();
    three.campaigns[0] = { ...three.campaigns[0], startsOn: '2027-01-01', endsOn: '2027-01-03' };
    expect(at(explainPlanDraft(three, context), 'campaigns[0].endsOn')).toBeUndefined();
  });

  it('sums are exact decimals: a line 1,000 short, or 0.01 over, is named with what to add or take away', () => {
    const short = clone();
    short.lines[1].amount = '17000';
    expect(at(explainPlanDraft(short, context), 'lines')).toMatchObject({ received: '"59000"', hint: 'the lines add up to 59000: add 1000 (e.g. on the last line)' });
    const paise = clone();
    paise.lines[0].amount = '12000.01';
    expect(at(explainPlanDraft(paise, context), 'lines')!.hint).toContain('take away 0.01');
    // INR with paise adding up exactly is fine.
    const inr: DraftRequest = { ...EXAMPLE_REQUEST, budget: '100000.50', currency: 'INR' };
    const ok = { ...clone(), budget: '100000.50', lines: [
      { period: 'Q1', campaignName: 'DSF final weeks', channel: 'ads', amount: '50000.25' },
      { period: 'Q1', campaignName: 'Ramadan evenings', channel: 'whatsapp', amount: '30000.25' },
      { period: 'Q1', campaignName: 'DSF final weeks', channel: 'email', amount: '20000' },
    ] };
    expect(explainPlanDraft(ok, { request: inr, seasons: EXAMPLE_SEASONS })).toEqual([]);
  });

  it('the mix must match the lines within a point, and every channel of the lines is in the mix', () => {
    const draft = clone();
    draft.channelMix = [{ channel: 'ads', percent: '40' }, { channel: 'whatsapp', percent: '40' }, { channel: 'email', percent: '20' }];
    const issues = explainPlanDraft(draft, context);
    expect(at(issues, 'channelMix[0].percent')!.expected).toContain('share of the budget (50.00)');
    draft.channelMix = [{ channel: 'ads', percent: '70' }, { channel: 'whatsapp', percent: '30' }];
    expect(explainPlanDraft(draft, context).some((issue) => issue.expected.includes('missing email'))).toBe(true);
  });

  it('seasons: only those overlapping the period, approximate dates kept as such', () => {
    const holidays = [
      { id: 'diwali', name: { en: 'Diwali' }, kind: 'festival', dates: [{ start: '2026-11-08', approximate: true }, { start: '2027-10-29', approximate: true }] },
      { id: 'republic-day', name: { en: 'Republic Day' }, kind: 'holiday', dates: [{ start: '2027-01-26', approximate: false }] },
    ];
    expect(seasonsIn(holidays, { startsOn: '2027-01-01', endsOn: '2027-03-31' }, 'en')).toEqual([{ id: 'republic-day', name: 'Republic Day', kind: 'holiday', startsOn: '2027-01-26', endsOn: '2027-01-26', approximate: false }]);
    expect(seasonsIn(holidays, { startsOn: '2027-10-01', endsOn: '2027-12-31' }, 'en')).toEqual([expect.objectContaining({ id: 'diwali', startsOn: '2027-10-29', approximate: true })]);
  });
});

describe('M03-05 POST /v1/plans/draft → review → use or dismiss', () => {
  let app: INestApplication;
  let holder: AiProviderHolder;
  let fake: FakeAiProvider;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let manager: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let desert: request.Agent;
  const DESERT = { goal: { metric: 'leads', target: '300' }, budget: '60000', periodType: 'quarter', startsOn: '2027-01-01', endsOn: '2027-03-31' };
  const LOTUS = { goal: { metric: 'leads', target: '500' }, budget: '450000.50', periodType: 'quarter', startsOn: '2027-01-01', endsOn: '2027-03-31' };
  const plans = (tenant: string) => asAdmin(async (client) => (await client.query(`SELECT count(*)::int AS n FROM planning.plans WHERE tenant_id = $1`, [tenant])).rows[0].n as number);
  const sum = (lines: { amount: string }[]) => lines.reduce((total, line) => total + BigInt(Math.round(Number(line.amount) * 100)), 0n);

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    holder = app.get(AiProviderHolder);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    manager = await signedIn(app, mailer, LOTUS_MANAGER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    desert = await signedIn(app, mailer, DESERT_OWNER);
  });
  afterAll(async () => {
    await app?.close();
  });
  beforeEach(async () => {
    fake = new FakeAiProvider();
    holder.use(fake);
    app.get(AiGateway).resetBreakers();
    await resetAiLimits(app.get(Database).pool);
    await asAdmin((client) => client.query(`DELETE FROM ai.company_settings; DELETE FROM ai.agent_settings;`));
  });

  it('Desert Bloom, 300 leads, AED 60,000: a checked draft with DSF and Ramadan, sums exact; nothing created', async () => {
    const before = await plans(DESERT_BLOOM_ID);
    const draft = (await desert.post('/v1/plans/draft').send({ ...DESERT, language: 'en' }).expect(200)).body;
    expect(draft.status).toBe('proposed');
    expect(draft.request).toMatchObject({ budget: '60000', currency: 'AED', country: 'AE', quarters: [{ label: 'Q1' }] });
    expect(sum(draft.draft.lines)).toBe(6_000_000n);
    expect(draft.draft.seasonsUsed).toEqual(expect.arrayContaining(['dsf', 'ramadan']));
    const ramadan = draft.seasons.find((season: { id: string }) => season.id === 'ramadan');
    expect(ramadan).toMatchObject({ approximate: true, used: true });
    expect(draft.draft.expectedResults[0]).toMatchObject({ metric: 'leads', low: '255', high: '330' });
    expect(draft.explanation).toContain('ads');
    expect(Number(draft.confidence)).toBeGreaterThan(0);
    // The run used the three read-only tools, with the format and the worked example in the instructions.
    const run = (await desert.get(`/v1/ai/runs/${draft.runId}`).expect(200)).body;
    expect(run.steps.filter((step: { kind: string }) => step.kind === 'tool').map((step: { tool: string; outcome: string }) => `${step.tool}:${step.outcome}`)).toEqual([
      'planning.history:executed',
      'countryPacks.seasons:executed',
      'planning.draft:executed',
    ]);
    expect(fake.requests[0]!.system).toContain('Example for');
    expect(fake.requests[0]!.meta?.tools).toEqual(['planning.history', 'countryPacks.seasons', 'planning.draft']);
    // Live eval (2 Dec 2026): plan drafts were cut off at 1,500 tokens; the Strategist's steps may answer up to 6,000.
    expect(fake.requests.every((request) => request.maxTokens === 6000)).toBe(true);
    expect(await plans(DESERT_BLOOM_ID)).toBe(before);
  });

  it('Lotus in Arabic, INR with paise: seasons of the period only (no Diwali), exact sum, Arabic explanation', async () => {
    const draft = (await manager.post('/v1/plans/draft').send({ ...LOTUS, language: 'ar' }).expect(200)).body;
    expect(sum(draft.draft.lines)).toBe(45_000_050n);
    const ids = draft.seasons.map((season: { id: string }) => season.id);
    expect(ids).toEqual(expect.arrayContaining(['republic-day', 'holi']));
    expect(ids).not.toContain('diwali');
    expect(draft.explanation).toMatch(/[ء-ي]/);
    expect(draft.reasons.length).toBeGreaterThan(0);
    // Past plans exist for Lotus: planning.history gave numbers (no "no_history" warning).
    expect(draft.warnings.map((warning: { code: string }) => warning.code)).not.toContain('no_history');
  });

  it('recovers from a wrong draft: planning.draft refuses with path/expected/received, the next draft passes', async () => {
    const draft = (await desert.post('/v1/plans/draft').send({ ...DESERT, notes: 'test recovery' }).expect(200)).body;
    const run = (await desert.get(`/v1/ai/runs/${draft.runId}`).expect(200)).body;
    const drafts = run.steps.filter((step: { tool: string }) => step.tool === 'planning.draft');
    expect(drafts.map((step: { outcome: string }) => step.outcome)).toEqual(['refused', 'executed']);
    expect(drafts[0].outcomeCode).toBe('tool_input_invalid');
    const problems = JSON.stringify(drafts[0].output.problems);
    expect(problems).toContain('lines[0].amount');
    expect(problems).toContain('as a string');
    expect(sum(draft.draft.lines)).toBe(6_000_000n);
  });

  it('a wrong final answer falls back to the last checked draft (confidence capped); none at all fails clearly', async () => {
    fake.script(
      (request) => fakeStrategistStep(request, 1, 'en'),
      (request) => fakeStrategistStep(request, 2, 'en'),
      (request) => fakeStrategistStep(request, 3, 'en'),
      { action: 'final', answer: { draft: { name: 'x', lines: [] }, confidence: 0.97, explanation: 'Great plan.' } },
    );
    const draft = (await desert.post('/v1/plans/draft').send(DESERT).expect(200)).body;
    expect(draft.warnings.map((warning: { code: string }) => warning.code)).toContain('used_checked_draft');
    expect(Number(draft.confidence)).toBeLessThanOrEqual(0.7);
    fake.script({ action: 'final', answer: { explanation: 'no idea' } });
    expect((await desert.post('/v1/plans/draft').send(DESERT).expect(422)).body.error.code).toBe('plan_draft_failed');
  });

  it('"Use this draft" creates a Draft plan (goal, exact lines); a second click is refused; Dismiss creates nothing', async () => {
    const draft = (await desert.post('/v1/plans/draft').send(DESERT).expect(200)).body;
    const used = (await desert.post(`/v1/plans/drafts/${draft.id}/use`).expect(200)).body;
    const plan = (await desert.get(`/v1/plans/${used.planId}`).expect(200)).body;
    expect(plan).toMatchObject({ status: 'draft', name: draft.draft.name, startsOn: '2027-01-01', endsOn: '2027-03-31', currency: 'AED' });
    expect(plan.version).toMatchObject({ total: '60000', reconciled: true });
    expect(plan.version.goals).toEqual([expect.objectContaining({ metric: 'leads', target: '300' })]);
    expect(plan.version.lines).toHaveLength(draft.draft.lines.length);
    expect(plan.can.submit).toBe(true);
    expect((await desert.post(`/v1/plans/drafts/${draft.id}/use`).expect(409)).body.error.code).toBe('plan_draft_decided');
    expect((await desert.get(`/v1/plans/drafts/${draft.id}`).expect(200)).body).toMatchObject({ status: 'used', planId: used.planId });

    const other = (await desert.post('/v1/plans/draft').send(DESERT).expect(200)).body;
    const before = await plans(DESERT_BLOOM_ID);
    expect((await desert.post(`/v1/plans/drafts/${other.id}/dismiss`).expect(200)).body.status).toBe('dismissed');
    await desert.post(`/v1/plans/drafts/${other.id}/use`).expect(409);
    expect(await plans(DESERT_BLOOM_ID)).toBe(before);
  });

  it('Replan with AI (WD-229): using a draft with replacePlanId creates the new plan and archives the old Draft', async () => {
    const first = (await desert.post('/v1/plans/draft').send(DESERT).expect(200)).body;
    const old = (await desert.post(`/v1/plans/drafts/${first.id}/use`).expect(200)).body.planId as string;
    const second = (await desert.post('/v1/plans/draft').send({ ...DESERT, budget: '40000' }).expect(200)).body;
    const used = (await desert.post(`/v1/plans/drafts/${second.id}/use`).send({ replacePlanId: old }).expect(200)).body;
    expect(used).toMatchObject({ planId: expect.any(String), replaced: old });
    expect((await desert.get(`/v1/plans/${used.planId}`).expect(200)).body).toMatchObject({ status: 'draft', version: { total: '40000' } });
    expect((await desert.get(`/v1/plans/${old}`).expect(200)).body.status).toBe('archived');
    // Only a Draft is replaced; a bad id is refused before anything is created.
    const third = (await desert.post('/v1/plans/draft').send(DESERT).expect(200)).body;
    expect((await desert.post(`/v1/plans/drafts/${third.id}/use`).send({ replacePlanId: old }).expect(409)).body.error.code).toBe('plan_not_editable');
    await desert.post(`/v1/plans/drafts/${third.id}/use`).send({ replacePlanId: 'nope' }).expect(400);
    expect((await desert.get(`/v1/plans/drafts/${third.id}`).expect(200)).body.status).toBe('proposed');
  });

  it('permissions and company isolation: plan:edit + agents:use to draft; a draft is only its asker’s', async () => {
    await viewer.post('/v1/plans/draft').send(LOTUS).expect(403);
    await marketer.post('/v1/plans/draft').send(LOTUS).expect(403);
    const draft = (await manager.post('/v1/plans/draft').send(LOTUS).expect(200)).body;
    await owner.get(`/v1/plans/drafts/${draft.id}`).expect(404);
    await desert.get(`/v1/plans/drafts/${draft.id}`).expect(404);
    await desert.post(`/v1/plans/drafts/${draft.id}/use`).expect(404);
    const bad = await manager.post('/v1/plans/draft').send({ goal: { metric: 'custom', target: 'x' }, budget: 12.5, periodType: 'quarter', startsOn: '2027-01-01', endsOn: '2027-02-15' }).expect(400);
    expect(bad.body.error.fields.map((field: { field: string }) => field.field)).toEqual(expect.arrayContaining(['goal.metric', 'budget', 'endsOn']));
  });

  it('agent off → refused; the monthly budget and residency refusals pass through with their own codes', async () => {
    await owner.patch('/v1/ai/agents/strategist').send({ enabled: false }).expect(200);
    expect((await manager.post('/v1/plans/draft').send(LOTUS).expect(409)).body.error.code).toBe('agent_off');
    await asAdmin((client) => client.query(`DELETE FROM ai.agent_settings`));
    await asAdmin((client) => client.query(`INSERT INTO ai.company_settings (tenant_id, monthly_budget) VALUES ($1, 0.01)`, [LOTUS_ID]));
    await asAdmin((client) => client.query(`INSERT INTO ai.calls (tenant_id, agent, purpose, provider, model, cost, outcome) VALUES ($1, 'strategist', 'x', 'fake', 'fake-model', 0.02, 'ok')`, [LOTUS_ID]));
    try {
      expect((await manager.post('/v1/plans/draft').send(LOTUS)).body.error.code).toBe('ai_budget_reached');
    } finally {
      await asAdmin((client) => client.query(`DELETE FROM ai.calls WHERE purpose = 'x'; DELETE FROM ai.company_settings`));
    }
    // WD-228: AI works by default; a company the platform keeps in its region is refused with its own code.
    await asAdmin((client) => client.query(`INSERT INTO ai.company_settings (tenant_id, ai_processing) VALUES ($1, 'in-region-only')`, [LOTUS_ID]));
    holder.use(new FakeAiProvider('us-fake', 'us'));
    expect((await manager.post('/v1/plans/draft').send(LOTUS).expect(403)).body.error.code).toBe('ai_region_not_allowed');
  });
});
