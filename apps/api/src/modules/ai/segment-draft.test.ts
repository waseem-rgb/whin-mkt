// M01-07: segment from plain words (the Audience agent's draft), always with the fake provider.
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AGENCY, DESERT_OWNER, LOTUS_ID, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { checkRules, FIELDS } from '../segments/segment-rules.js';
import { describeRules } from '../segments/segment-rules-describe.js';
import { type DraftContext, explainDraft, RULE_EXAMPLES, rulesGuide } from '../segments/segment-rules-guide.js';
import { AiGateway } from './ai-gateway.js';
import { AiProviderHolder } from './ai-provider-holder.js';
import { CopilotService } from './copilot.service.js';
import { FakeAiProvider, LIVE_BAD_DRAFTS } from './providers.js';
import { schemaIssues } from './tool-registry.js';

const CONTEXT: DraftContext = {
  customFields: [
    { key: 'loyalty_tier', label: 'Loyalty tier', type: 'select', options: ['gold', 'silver'] },
    { key: 'birthday', label: 'Birthday', type: 'date', options: [] },
  ],
  references: [{ id: '11111111-1111-4111-8111-111111111111', kind: 'list', name: 'Showroom VIPs' }],
};
const doc = (...rules: Record<string, unknown>[]) => ({ version: 1, root: { op: 'and', rules } });
/** Every word (3+ letters) of the draft prompts this file sends: no contact may be named like one. */
const PROMPT_WORDS = [
  ...new Set(
    ['Everyone with email consent', 'Dubai customers who bought twice but not in 90 days', 'Atlantis boat owners', 'UAE people', 'members of that segment', 'Make a segment of Dubai customers who bought twice']
      .flatMap((prompt) => prompt.toLowerCase().split(/\s+/))
      .filter((word) => word.length >= 3),
  ),
];

describe('M01-07 the rule format for the model (unit)', () => {
  it('the worked examples are valid for the validator itself (no drift) and the guide lists every field', () => {
    for (const example of RULE_EXAMPLES) {
      expect(checkRules(example.rules, { customFields: new Map(), references: new Map() })).toEqual([]);
      expect(explainDraft({ ...example.rules, ...(example.marketableFor && { marketableFor: example.marketableFor }) }, CONTEXT)).toEqual([]);
    }
    const guide = rulesGuide(CONTEXT);
    for (const field of FIELDS) expect(guide).toContain(field);
    expect(guide).toContain('loyalty_tier (select: gold | silver');
    expect(guide).toContain('11111111-1111-4111-8111-111111111111 = list "Showroom VIPs"');
    expect(guide).toContain('"type":"consent"');
    expect(guide).toContain('no "consent.email" field');
  });

  it('the live check’s first wrong draft: names the document shape and the consent condition', () => {
    const issues = explainDraft(LIVE_BAD_DRAFTS[0], CONTEXT);
    expect(issues.find((issue) => issue.path === 'root')).toMatchObject({ received: 'nothing', hint: expect.stringContaining('{"version":1,"root":{"op":"and","rules":[') });
    const consent = issues.find((issue) => issue.path === 'rules.type')!;
    expect(consent.received).toBe('nothing');
    expect(consent.hint).toBe(`'consent.email' is not a field; for consent use {"type":"consent","purpose":"email","status":"given"}`);
  });

  it('the live check’s second wrong draft: the nested rules and their condition are explained with paths', () => {
    const issues = explainDraft(LIVE_BAD_DRAFTS[1], CONTEXT);
    const paths = issues.map((issue) => issue.path);
    expect(paths).toEqual(expect.arrayContaining(['rules', 'root', 'rules.op', 'rules.rules[0].type']));
    expect(issues.find((issue) => issue.path === 'rules.rules[0].type')!.hint).toContain('"type":"consent","purpose":"email","status":"given"');
  });

  it('precise feedback: unknown field with nearest names, wrong operator, wrong value, custom fields, events, lists', () => {
    const issues = explainDraft(
      doc(
        { type: 'field', field: 'cty', operator: 'equals', value: 'Dubai' },
        { type: 'field', field: 'city', operator: '=', value: 'Dubai' },
        { type: 'field', field: 'city', operator: 'equals', value: ['Dubai', 'Sharjah'] },
        { type: 'field', field: 'country', operator: 'in', value: 'AE' },
        { type: 'field', field: 'purchases', operator: 'gte', value: 2 },
        { type: 'custom', key: 'loyalty', operator: 'in', value: ['gold'] },
        { type: 'event', event: 'purchased', did: true, amountAtLeast: 10000 },
        { type: 'consent', purpose: 'email', status: true },
        { type: 'member', of: 'Showroom VIPs', member: true },
      ),
      CONTEXT,
    );
    const at = (path: string) => issues.find((issue) => issue.path === path);
    expect(at('root.rules[0].field')).toMatchObject({ received: '"cty"', hint: expect.stringContaining('nearest fields: city') });
    expect(at('root.rules[1].operator')).toMatchObject({ expected: expect.stringContaining('for city: equals'), hint: 'use "equals"' });
    expect(at('root.rules[2].value')).toMatchObject({ hint: 'for several values use "operator":"in"' });
    expect(at('root.rules[3].value')).toMatchObject({ expected: expect.stringContaining('ISO country codes'), hint: 'use an array of codes, e.g. ["AE"]' });
    expect(at('root.rules[4].field')!.hint).toContain('"type":"event","event":"purchase"');
    expect(at('root.rules[5].key')).toMatchObject({ expected: expect.stringContaining('loyalty_tier, birthday'), hint: 'nearest: loyalty_tier' });
    expect(at('root.rules[6].event')!.hint).toContain('purchase');
    expect(at('root.rules[6].amountAtLeast')!.hint).toBe('send "10000" as a string');
    expect(at('root.rules[7].status')!.hint).toContain('"status":"given"');
    expect(at('root.rules[8].of')!.expected).toContain('Showroom VIPs');
  });

  it('the runtime’s own schema problems carry path, expected and received', () => {
    expect(schemaIssues({ type: 'object', properties: { query: { type: 'string', maxLength: 5 } }, required: ['query'], additionalProperties: false }, { query: 'too long', x: 1 })).toEqual([
      { path: 'input.query', expected: 'a string of at most 5 characters', received: '"too long"' },
      { path: 'input.x', expected: 'no "x"; allowed: query', received: '1' },
    ]);
  });

  it('describes rules in plain words in English, Arabic and Hindi', () => {
    const rules = RULE_EXAMPLES[0]!.rules;
    expect(describeRules(rules, 'en')).toBe('City is “Dubai” and bought at least 2 times and not bought in the last 90 days');
    expect(describeRules(rules, 'ar')).toContain('المدينة هي «Dubai»');
    expect(describeRules(rules, 'hi')).toContain('शहर है “Dubai”');
  });
});

describe('M01-07 POST /v1/segments/draft', () => {
  let app: INestApplication;
  let mailer: RecordingMailer;
  let holder: AiProviderHolder;
  let fake: FakeAiProvider;
  let marketer: request.Agent;
  let owner: request.Agent;
  let viewer: request.Agent;
  let desert: request.Agent;
  let agency: request.Agent;

  beforeAll(async () => {
    mailer = new RecordingMailer();
    app = await createTestApp(mailer);
    holder = app.get(AiProviderHolder);
    await resetSignInLimits();
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    desert = await signedIn(app, mailer, DESERT_OWNER);
    agency = await signedIn(app, mailer, AGENCY);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    fake = new FakeAiProvider();
    holder.use(fake);
    app.get(AiGateway).resetBreakers();
    await app.get(CopilotService).resetRateLimits();
    await asAdmin((client) => client.query(`DELETE FROM ai.company_settings; DELETE FROM ai.agent_settings;`));
    // The prompts below must reach the fake model as typed. A contact whose name is one of their
    // words (e.g. "No Consent", made by another test file earlier in the same database) would be
    // masked as a contact name ("email C***"), and the fake model would no longer recognise the
    // request. Rename such leftovers so the result never depends on which files ran before.
    await asAdmin((client) =>
      client.query(
        `UPDATE contacts.contacts SET first_name = 'Prompt', last_name = 'Safe', display_name = 'Prompt Safe'
          WHERE lower(first_name) = ANY($1::text[]) OR lower(last_name) = ANY($1::text[]) OR lower(display_name) = ANY($1::text[])`,
        [PROMPT_WORDS],
      ),
    );
  });

  it('recovers from the live check’s wrong shape in 3 model steps, with the feedback naming the consent shape', async () => {
    const segments = async () => (await asAdmin((client) => client.query(`SELECT count(*)::int AS n FROM segments.segments`))).rows[0].n as number;
    const before = await segments();
    const draft = (await marketer.post('/v1/segments/draft').send({ prompt: 'Everyone with email consent', language: 'en' }).expect(200)).body;
    expect(draft.rules).toEqual(doc({ type: 'consent', purpose: 'email', status: 'given' }));
    expect(draft).toMatchObject({ marketableFor: ['email'], explanation: 'Everyone who has given email consent.', description: 'Email consent given', reasons: ['You asked for people with email consent.'] });
    expect(Number(draft.confidence)).toBeGreaterThan(0);
    expect(draft.preview).toMatchObject({ count: expect.any(Number), excluded: expect.any(Number) });
    const run = (await owner.get(`/v1/ai/runs/${draft.runId}`).expect(200)).body;
    expect(run.steps.filter((step: { kind: string }) => step.kind === 'model')).toHaveLength(3);
    const [refused, executed] = run.steps.filter((step: { kind: string }) => step.kind === 'tool');
    expect(refused).toMatchObject({ tool: 'segments.draft', outcome: 'refused', outcomeCode: 'tool_input_invalid' });
    expect(JSON.stringify(refused.output.problems)).toContain('for consent use {\\"type\\":\\"consent\\"');
    expect(executed).toMatchObject({ tool: 'segments.draft', outcome: 'executed' });
    expect(executed.output).toMatchObject({ valid: true, description: 'Email consent given' });
    // The draft run is offered only the draft tool, with the format in its description.
    const system = fake.requests[0]!.system;
    expect(fake.requests[0]!.meta?.tools).toEqual(['segments.draft']);
    expect(system).toContain('"explanation"');
    expect(system).toContain('Examples:');
    // Nothing was saved.
    expect(await segments()).toBe(before);
  });

  it('known prompts in English, Arabic and Hindi; explanations and plain words in the person’s language', async () => {
    const en = (await marketer.post('/v1/segments/draft').send({ prompt: 'Dubai customers who bought twice but not in 90 days', language: 'en' }).expect(200)).body;
    expect(en.rules).toEqual(RULE_EXAMPLES[0]!.rules);
    const ar = (await marketer.post('/v1/segments/draft').send({ prompt: 'عملاء دبي الذين اشتروا مرتين', language: 'ar' }).expect(200)).body;
    expect(ar.rules.root.rules).toHaveLength(2);
    expect(ar.explanation).toContain('دبي');
    expect(ar.description).toContain('المدينة');
    const hi = (await marketer.post('/v1/segments/draft').send({ prompt: 'हिंदी बोलने वाले जिनकी WhatsApp सहमति है', language: 'hi' }).expect(200)).body;
    expect(hi.rules).toEqual(RULE_EXAMPLES[1]!.rules);
    expect(hi.marketableFor).toEqual(['whatsapp']);
    expect(hi.description).toBe('भाषा इनमें से एक है “hi” और WhatsApp सहमति दी गई');
  });

  it('caps the model’s confidence: unknown city, no matches, parts not covered', async () => {
    const rules = doc({ type: 'field', field: 'city', operator: 'equals', value: 'Atlantis' });
    fake.script({ action: 'tool', tool: 'segments.draft', input: rules }, { action: 'final', answer: { rules, explanation: 'People in Atlantis.', confidence: 0.97, reasons: ['City'], notCovered: ['owns a boat'] } });
    const draft = (await marketer.post('/v1/segments/draft').send({ prompt: 'Atlantis boat owners' }).expect(200)).body;
    expect(draft.confidence).toBe('0.50');
    expect(draft.warnings.map((warning: { code: string }) => warning.code)).toEqual(['no_matches', 'unknown_city', 'not_covered']);
    expect(draft.warnings[1].params).toEqual({ city: 'Atlantis' });
    expect(draft.notCovered).toEqual(['owns a boat']);
  });

  it('falls back to the last checked draft when the final answer’s rules are wrong; fails clearly when there is none', async () => {
    const rules = doc({ type: 'field', field: 'country', operator: 'in', value: ['AE'] });
    fake.script({ action: 'tool', tool: 'segments.draft', input: rules }, { action: 'final', answer: { rules: { field: 'country' }, confidence: 0.9 } });
    const draft = (await marketer.post('/v1/segments/draft').send({ prompt: 'UAE people' }).expect(200)).body;
    expect(draft.rules).toEqual(rules);
    expect(draft.warnings.map((warning: { code: string }) => warning.code)).toContain('used_checked_draft');
    expect(Number(draft.confidence)).toBeLessThanOrEqual(0.7);

    fake.script({ action: 'final', answer: { explanation: 'no idea' } });
    const failed = await marketer.post('/v1/segments/draft').send({ prompt: 'something' }).expect(422);
    expect(failed.body.error.code).toBe('segment_draft_failed');
    await marketer.post('/v1/segments/draft').send({ prompt: '' }).expect(400);
    await marketer.post('/v1/segments/draft').send({ prompt: 'x'.repeat(501) }).expect(400);
  });

  it('permissions: a Viewer cannot draft; runs even with the Audience agent on "Suggest only"', async () => {
    await viewer.post('/v1/segments/draft').send({ prompt: 'Dubai customers' }).expect(403);
    await owner.patch('/v1/ai/agents/audience').send({ autonomy: 'suggest' }).expect(200);
    await marketer.post('/v1/segments/draft').send({ prompt: 'Dubai customers who bought twice' }).expect(200);
    await owner.patch('/v1/ai/agents/audience').send({ enabled: false }).expect(200);
    expect((await marketer.post('/v1/segments/draft').send({ prompt: 'Dubai customers' }).expect(409)).body.error.code).toBe('agent_off');
  });

  it('budget and residency refusals are passed on with their own codes', async () => {
    await asAdmin((client) => client.query(`INSERT INTO ai.company_settings (tenant_id, monthly_budget) VALUES ($1, 0.01)`, [LOTUS_ID]));
    await asAdmin((client) => client.query(`INSERT INTO ai.calls (tenant_id, agent, purpose, provider, model, cost, outcome) VALUES ($1, 'audience', 'x', 'fake', 'fake-model', 0.02, 'ok')`, [LOTUS_ID]));
    try {
      expect((await marketer.post('/v1/segments/draft').send({ prompt: 'Dubai customers' })).body.error.code).toBe('ai_budget_reached');
    } finally {
      await asAdmin((client) => client.query(`DELETE FROM ai.calls WHERE purpose = 'x'; DELETE FROM ai.company_settings`));
    }
    // WD-228: AI works by default; a company the platform keeps in its region is refused with its own code.
    await asAdmin((client) => client.query(`INSERT INTO ai.company_settings (tenant_id, ai_processing) VALUES ($1, 'in-region-only')`, [LOTUS_ID]));
    holder.use(new FakeAiProvider('us-fake', 'us'));
    const refused = await marketer.post('/v1/segments/draft').send({ prompt: 'Dubai customers' }).expect(403);
    expect(refused.body.error.code).toBe('ai_region_not_allowed');
  });

  it('company isolation and Agency scope: the model sees only the lists and segments this person may use', async () => {
    const brands = (await owner.get('/v1/brands').expect(200)).body.items as { id: string; name: string }[];
    const home = brands.find((brand) => brand.name === 'Lotus Home')!;
    const name = () => `Draft ref ${Math.random().toString(36).slice(2, 8)}`;
    const rules = doc({ type: 'field', field: 'city', operator: 'equals', value: 'Pune' });
    const companyWide = (await owner.post('/v1/segments').send({ name: name(), rules }).expect(201)).body;
    const homeOnly = (await owner.post('/v1/segments').send({ name: name(), brandId: home.id, rules }).expect(201)).body;

    await agency.post('/v1/segments/draft').send({ prompt: 'Dubai customers who bought twice' }).expect(200);
    const agencySystem = fake.requests.at(-1)!.system;
    expect(agencySystem).toContain(homeOnly.id);
    expect(agencySystem).not.toContain(companyWide.id);

    await desert.post('/v1/segments/draft').send({ prompt: 'Dubai customers who bought twice' }).expect(200);
    const desertSystem = fake.requests.at(-1)!.system;
    expect(desertSystem).not.toContain(companyWide.id);
    expect(desertSystem).not.toContain(homeOnly.id);
    // A member reference to another company's segment is refused with the usable ones listed.
    fake.script({ action: 'tool', tool: 'segments.draft', input: doc({ type: 'member', of: companyWide.id, member: true }) }, { action: 'final', answer: {} });
    expect((await desert.post('/v1/segments/draft').send({ prompt: 'members of that segment' }).expect(422)).body.error.code).toBe('segment_draft_failed');
  });

  it('the copilot offers "Make a segment of…" as a button that opens the builder with the words filled in', async () => {
    const asked = await marketer.post('/v1/ai/copilot/ask').send({ question: 'Make a segment of Dubai customers who bought twice' }).expect(200);
    const action = asked.body.messages[1].actions[0];
    expect(action.page).toBe('newSegment');
    expect(action.href).toBe(`/audience/segments/new?describe=${encodeURIComponent('Dubai customers who bought twice').replaceAll('%20', '+')}`);
  });
});
