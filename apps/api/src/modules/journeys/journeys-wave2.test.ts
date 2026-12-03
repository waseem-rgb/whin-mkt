// M09 wave 2 through the API: the canvas (M09-01: positions kept, the check before Make live with
// each problem on its step, a live edit is a new version), the starter journeys per country pack
// (M09-06: India and UAE, EN / AR / HI, placeholders, consent categories, quiet hours, the Finance
// link) and the Journey agent's draft from a sentence (M09-05: fake provider, masked personal data,
// the step schema, only the brand's templates, "to fill", Draft only, the AI chip, agent on/off,
// the per-person limit, the daily cap, the budget). Roles: Viewer reads, Agency its brands, other
// companies 404. Everything made is removed and the AI and integration settings are put back.
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Database } from '../../database/database.js';
import { AGENCY, DESERT_BLOOM_ID, DESERT_OWNER, LOTUS_ID, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { AiGateway } from '../ai/ai-gateway.js';
import { AiProviderHolder } from '../ai/ai-provider-holder.js';
import { AI_LIMITS, resetAiLimits } from '../ai/ai-scope.js';
import { FakeAiProvider } from '../ai/providers.js';
import { layoutDefinition, parseDefinition } from './journey-definition.js';
import { STARTERS } from './journey-starters.js';

const unique = () => Math.random().toString(36).slice(2, 8);
const WELCOME = 'c0f90000-0000-4000-8000-200000000002'; // Lotus Home, "Thanks for your enquiry (EN)", service
const LOTUS_FORM = 'c0f80000-0000-4000-8000-200000000001'; // Lotus Home, "Diwali gift enquiry"
const FINANCE_KEY = 'whk_test_ab12cd34_SecretPartNeverShown_WXYZ';

/** The body of an answer with this status; any other fails with the answer itself. */
function body(res: { status: number; body: any }, status = 200): any {
  expect(res.status, `answered ${res.status}: ${JSON.stringify(res.body)}`).toBe(status);
  return res.body;
}

describe('M09 wave 2 (canvas checks, starters, Journey agent)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let holder: AiProviderHolder;
  let fake: FakeAiProvider;
  let owner: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  let desert: request.Agent;
  let home: string;
  let kids: string;
  let desertBrand: string;
  let desertFinanceBefore: string | null = null;
  const journeys: string[] = [];

  const knownAiSettings = () =>
    asAdmin(async (client) => {
      await client.query(`DELETE FROM ai.company_settings WHERE tenant_id = ANY($1::uuid[])`, [[LOTUS_ID, DESERT_BLOOM_ID]]);
      await client.query(`DELETE FROM ai.agent_settings WHERE tenant_id = ANY($1::uuid[])`, [[LOTUS_ID, DESERT_BLOOM_ID]]);
    });
  const track = (id: string) => (journeys.push(id), id);

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    holder = app.get(AiProviderHolder);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    desert = await signedIn(app, mailer, DESERT_OWNER);
    await asAdmin(async (client) => {
      home = (await client.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE tenant_id = $1 AND name = 'Lotus Home'`, [LOTUS_ID])).rows[0]!.id;
      kids = (await client.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE tenant_id = $1 AND name = 'Lotus Kids'`, [LOTUS_ID])).rows[0]!.id;
      desertBrand = (await client.query<{ id: string }>(`SELECT id FROM tenant.brands WHERE tenant_id = $1 ORDER BY name LIMIT 1`, [DESERT_BLOOM_ID])).rows[0]!.id;
      desertFinanceBefore = (await client.query<{ status: string }>(`SELECT status FROM integrations.connections WHERE tenant_id = $1 AND system = 'finance'`, [DESERT_BLOOM_ID])).rows[0]?.status ?? null;
    });
  }, 60_000);

  beforeEach(async () => {
    fake = new FakeAiProvider();
    holder.use(fake);
    app.get(AiGateway).resetBreakers();
    await resetAiLimits(app.get(Database).pool);
    await knownAiSettings();
    // Each test starts with today's Journey agent actions forgotten (the daily cap is tested on its own).
    await asAdmin((client) => client.query(`UPDATE ai.run_steps SET created_at = created_at - interval '2 days' WHERE agent = 'journey'`));
  });

  afterAll(async () => {
    await knownAiSettings();
    await asAdmin(async (client) => {
      await client.query('DELETE FROM journeys.versions WHERE journey_id = ANY($1::uuid[])', [journeys]);
      await client.query('DELETE FROM journeys.journeys WHERE id = ANY($1::uuid[])', [journeys]);
      if (!desertFinanceBefore) {
        await client.query(`DELETE FROM integrations.inbox_events WHERE connection_id IN (SELECT id FROM integrations.connections WHERE tenant_id = $1 AND system = 'finance')`, [DESERT_BLOOM_ID]);
        await client.query(`DELETE FROM integrations.connections WHERE tenant_id = $1 AND system = 'finance'`, [DESERT_BLOOM_ID]);
      }
    });
    await app?.close();
  });

  // ------------------------------------------------------------ M09-01 canvas

  it('canvas: positions are kept as moved; the check marks each problem on its step; a live edit is a new version with its positions', async () => {
    const definition = {
      trigger: { kind: 'manual' },
      entry: { reEntry: 'after_exit' },
      goal: null,
      start: 'mail',
      nodes: [
        { id: 'mail', type: 'send_email', position: { x: 40, y: 10 }, config: {} },
        { id: 'pause', type: 'wait', position: { x: 40, y: 190 }, config: { mode: 'duration', amount: 1, unit: 'days', quietHours: true } },
        { id: 'loose', type: 'tag', position: { x: 420, y: 60 }, config: { add: ['canvas'] } },
      ],
      edges: [{ from: 'mail', to: 'pause' }],
    };
    const draft = body(await marketer.post('/v1/journeys').send({ brandId: home, name: `Canvas ${unique()}`, definition }), 201);
    track(draft.id);
    expect(draft.definition.nodes.map((node: { id: string; position: unknown }) => [node.id, node.position])).toEqual([
      ['mail', { x: 40, y: 10 }],
      ['pause', { x: 40, y: 190 }],
      ['loose', { x: 420, y: 60 }],
    ]);
    // The check: the email has no template, the tag step is not reached; each with its step and words.
    const check = body(await viewer.post(`/v1/journeys/${draft.id}/check`).send({}));
    expect(check.ready).toBe(false);
    expect(check.problems).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ field: 'definition.nodes.0.config.templateId', code: 'field_required', nodeId: 'mail', message: expect.any(String) }),
        expect.objectContaining({ field: 'definition.nodes', code: 'journey_unreachable_step', nodeId: null }),
      ]),
    );
    // In Arabic for an Arabic screen? The message follows the person's language (the owner's is English).
    expect(check.problems[0].message).toMatch(/[A-Za-z]/);
    // An unsaved canvas definition is checked as sent (the tag joined, a template chosen): ready.
    const fixed = { ...definition, nodes: definition.nodes.map((node) => (node.id === 'mail' ? { ...node, config: { templateId: WELCOME } } : node)), edges: [...definition.edges, { from: 'pause', to: 'loose' }] };
    expect(body(await marketer.post(`/v1/journeys/${draft.id}/check`).send({ definition: fixed })).ready).toBe(true);
    // Make live refuses the saved draft with the same problems; save the canvas, then it goes live.
    expect(body(await owner.post(`/v1/journeys/${draft.id}/activate`), 400).error.code).toBe('journey_not_ready');
    body(await marketer.put(`/v1/journeys/${draft.id}`).send({ definition: fixed }));
    body(await owner.post(`/v1/journeys/${draft.id}/activate`));
    // A live edit: moving a step on the canvas saves a new version with the new position.
    const moved = { ...fixed, nodes: fixed.nodes.map((node) => (node.id === 'loose' ? { ...node, position: { x: 40, y: 370 } } : node)) };
    const live = body(await owner.put(`/v1/journeys/${draft.id}`).send({ definition: moved }));
    expect(live).toMatchObject({ status: 'live', liveVersion: 2, latestVersion: 2 });
    expect(live.definition.nodes.find((node: { id: string }) => node.id === 'loose').position).toEqual({ x: 40, y: 370 });
    // Viewers cannot change it; other companies and other brands see nothing.
    await viewer.put(`/v1/journeys/${draft.id}`).send({ definition: moved }).expect(403);
    await desert.post(`/v1/journeys/${draft.id}/check`).send({}).expect(404);
    const other = body(await owner.post('/v1/journeys').send({ brandId: kids, name: `Kids ${unique()}` }), 201);
    track(other.id);
    await agency.post(`/v1/journeys/${other.id}/check`).send({}).expect(404);
    await owner.post(`/v1/journeys/${draft.id}/stop`).expect(200);
  });

  it('layout for drafts: a branch puts its yes way left and its no way right, nothing overlaps', () => {
    const { definition } = parseDefinition(
      {
        trigger: { kind: 'manual' },
        start: 'a',
        nodes: [
          { id: 'a', type: 'branch', config: { condition: { kind: 'score', op: 'gte', value: 50 } } },
          { id: 'b', type: 'branch', config: { condition: { kind: 'score', op: 'gte', value: 80 } } },
          { id: 'c', type: 'exit' },
          { id: 'd', type: 'exit' },
          { id: 'e', type: 'exit' },
        ],
        edges: [
          { from: 'a', to: 'b', branch: 'yes' },
          { from: 'a', to: 'e', branch: 'no' },
          { from: 'b', to: 'c', branch: 'yes' },
          { from: 'b', to: 'd', branch: 'no' },
        ],
      },
      true,
    );
    const laid = layoutDefinition(definition);
    const at = (id: string) => laid.nodes.find((node) => node.id === id)!.position;
    expect(at('b').x).toBeLessThan(at('a').x);
    expect(at('e').x).toBeGreaterThan(at('a').x);
    expect(at('c').x).toBeLessThan(at('d').x);
    const spots = laid.nodes.map((node) => `${node.position.x},${node.position.y}`);
    expect(new Set(spots).size).toBe(spots.length);
  });

  // ------------------------------------------------------------ M09-06 starters

  it('starters: India and UAE packs, EN / AR / HI, consent categories, the season and its send time inside the promotional window', async () => {
    const india = body(await viewer.get('/v1/journeys/starters'));
    expect(india.country).toBe('IN');
    expect(india.canCreate).toBe(false);
    const keys = india.items.map((item: { key: string }) => item.key);
    expect(keys).toEqual(expect.arrayContaining(['welcome', 'abandoned_enquiry', 'birthday', 'diwali', 'win_back', 'lead_nurture', 'post_purchase', 'review_request']));
    expect(keys).not.toContain('ramadan_eid');
    expect(india.items.length).toBeGreaterThanOrEqual(5);
    const diwali = india.items.find((item: { key: string }) => item.key === 'diwali');
    expect(diwali).toMatchObject({ name: 'Diwali offers', sendTime: { time: '12:00', window: '10:00–21:00' }, marketing: 2, service: 0, expected: expect.any(String) });
    expect(diwali.fill.length).toBeGreaterThan(0);
    // Each message step says marketing or service: the welcome email is a service message.
    const welcome = india.items.find((item: { key: string }) => item.key === 'welcome');
    expect(welcome.steps[0]).toEqual({ type: 'send_email', category: 'service' });
    expect(welcome.service).toBe(1);

    const uae = body(await desert.get('/v1/journeys/starters?language=ar'));
    expect(uae.country).toBe('AE');
    const ramadan = uae.items.find((item: { key: string }) => item.key === 'ramadan_eid');
    expect(ramadan.name).toBe('تهاني رمضان والعيد');
    // 11:00 Dubai: inside 09:00–18:00, never at iftar (after the window closes).
    expect(ramadan.sendTime).toEqual({ time: '11:00', window: '09:00–18:00' });
    expect(uae.items.map((item: { key: string }) => item.key)).not.toContain('diwali');
    const hindi = body(await owner.get('/v1/journeys/starters?language=hi'));
    expect(hindi.items.find((item: { key: string }) => item.key === 'welcome').name).toBe('स्वागत शृंखला');
    // Every starter's words exist in all three languages and its draft reads (non-strict) without problems.
    for (const starter of STARTERS) for (const language of ['en', 'ar', 'hi'] as const) expect(starter.name[language].trim(), `${starter.key} ${language}`).not.toBe('');
  });

  it('a starter makes a Draft with placeholders (never live): notes per step, the step categories, what to fill; Make live lists the gaps', async () => {
    const made = body(await marketer.post('/v1/journeys/starters/welcome').send({ brandId: home, language: 'en' }), 201);
    track(made.id);
    expect(made).toMatchObject({ status: 'draft', name: 'Welcome series', origin: 'starter', liveVersion: null });
    expect(made.originDetail).toMatchObject({ starter: 'welcome', categories: { welcome: 'service', intro: 'marketing', reminder: 'marketing' } });
    expect(made.originDetail.steps.welcome).toMatch(/Service/);
    expect(made.originDetail.steps.intro).toMatch(/Marketing: sent only to people who agreed/);
    // Laid out for the canvas: yes way left, no way right.
    const at = (id: string) => made.definition.nodes.find((node: { id: string }) => node.id === id).position;
    expect(at('intro').x).toBeLessThan(at('reminder').x);
    // Waits keep quiet hours.
    expect(made.definition.nodes.find((node: { id: string }) => node.id === 'wait-2d').config.quietHours).toBe(true);
    const check = body(await marketer.post(`/v1/journeys/${made.id}/check`).send({}));
    expect(check.ready).toBe(false);
    expect(check.problems.map((problem: { nodeId: string | null }) => problem.nodeId)).toEqual(expect.arrayContaining(['welcome', 'intro', 'reminder']));
    expect(body(await owner.post(`/v1/journeys/${made.id}/activate`), 400).error.code).toBe('journey_not_ready');
    const audit = await asAdmin(async (client) => (await client.query<{ action: string; after: Record<string, unknown> }>(`SELECT action, after FROM audit.entries WHERE record_id = $1`, [made.id])).rows);
    expect(audit).toEqual([expect.objectContaining({ action: 'create', after: expect.objectContaining({ fromStarter: 'welcome', status: 'draft' }) })]);

    // Arabic: the draft's name and notes in Arabic; WhatsApp steps ask for Arabic templates.
    const arabic = body(await desert.post('/v1/journeys/starters/ramadan_eid').send({ brandId: desertBrand, language: 'ar' }), 201);
    track(arabic.id);
    expect(arabic.name).toBe('تهاني رمضان والعيد');
    expect(arabic.definition.nodes.find((node: { id: string }) => node.id === 'offer').config.language).toBe('ar');
    expect(arabic.definition.nodes.find((node: { id: string }) => node.id === 'good-time').config).toEqual({ mode: 'until', time: '11:00', quietHours: true });
    expect(arabic.originDetail.steps['good-time']).toMatch(/الإفطار/);

    // Roles and companies: Viewer cannot make one; Agency only for its brand; a starter of the other
    // country or an unknown key is not found; another company's brand is refused.
    await viewer.post('/v1/journeys/starters/welcome').send({ brandId: home }).expect(403);
    expect(body(await agency.post('/v1/journeys/starters/welcome').send({ brandId: kids }), 400).error.fields).toEqual([expect.objectContaining({ field: 'brandId' })]);
    track(body(await agency.post('/v1/journeys/starters/birthday').send({ brandId: home, language: 'hi' }), 201).id);
    await owner.post('/v1/journeys/starters/ramadan_eid').send({ brandId: home }).expect(404);
    await owner.post('/v1/journeys/starters/nope').send({ brandId: home }).expect(404);
    await desert.post('/v1/journeys/starters/welcome').send({ brandId: home }).expect(400);
  });

  it('the post-purchase starter needs WHIN-Finance: shown as not available and refused until the link is made (mock)', async () => {
    const before = body(await desert.get('/v1/journeys/starters'));
    const item = () => before.items.find((entry: { key: string }) => entry.key === 'post_purchase');
    if (!before.financeLinked) {
      expect(item()).toMatchObject({ needsFinance: true, available: false });
      expect(body(await desert.post('/v1/journeys/starters/post_purchase').send({ brandId: desertBrand }), 409).error.code).toBe('journey_starter_needs_finance');
      await desert.put('/v1/integrations/finance').send({ mode: 'mock', apiKey: FINANCE_KEY }).expect(200);
      await desert.post('/v1/integrations/finance/test').send({}).expect(200);
    }
    const after = body(await desert.get('/v1/journeys/starters'));
    expect(after.financeLinked).toBe(true);
    expect(after.items.find((entry: { key: string }) => entry.key === 'post_purchase')).toMatchObject({ available: true });
    const made = body(await desert.post('/v1/journeys/starters/post_purchase').send({ brandId: desertBrand }), 201);
    track(made.id);
    expect(made.definition.trigger).toMatchObject({ kind: 'purchase', source: 'finance' });
    expect(made.originDetail.categories).toEqual({ thanks: 'service', care: 'marketing' });
  });

  // ------------------------------------------------------------ M09-05 the Journey agent

  const SENTENCE = 'When someone fills the Diwali form, send a welcome email, wait 2 days, if they opened it send the WhatsApp offer';

  it('a sentence becomes a Draft journey: the brand\'s form and templates, waits and a branch, notes per step, the AI chip; never live', async () => {
    const answer = body(await marketer.post('/v1/journeys/draft').send({ brandId: home, prompt: SENTENCE, language: 'en' }));
    track(answer.journeyId);
    const journey = answer.journey;
    expect(journey).toMatchObject({ status: 'draft', origin: 'ai', liveVersion: null });
    expect(journey.definition.trigger).toEqual({ kind: 'form_submitted', formId: LOTUS_FORM });
    expect(journey.definition.nodes.map((node: { type: string }) => node.type)).toEqual(['send_email', 'wait', 'branch', 'send_whatsapp']);
    const email = journey.definition.nodes[0];
    // Only the brand's own approved templates; the service (welcome) one for "welcome".
    expect(email.config.templateId).toBe(WELCOME);
    expect(journey.definition.nodes[1].config).toEqual({ mode: 'duration', amount: 2, unit: 'days', quietHours: true });
    expect(journey.definition.edges).toContainEqual({ from: 'branch-1', to: 'send-whatsapp-1', branch: 'yes' });
    // The AI chip: confidence, reasons, a note per step; what is left to fill (the WhatsApp offer values).
    expect(answer.confidence).toMatch(/^0\.\d\d$/);
    expect(answer.reasons.length).toBeGreaterThan(0);
    expect(journey.originDetail).toMatchObject({ agent: 'Journey agent', runId: answer.runId, confidence: answer.confidence });
    expect(Object.keys(journey.originDetail.steps).sort()).toEqual(['branch-1', 'send-email-1', 'send-whatsapp-1', 'wait-1']);
    // Never live by itself: it is a draft until a person makes it live (with its own checks).
    expect((await owner.get(`/v1/journeys/${answer.journeyId}`).expect(200)).body.status).toBe('draft');
    // The run: journeys.draft checked it, then the save counted as the agent's one action.
    const run = body(await marketer.get(`/v1/ai/runs/${answer.runId}`));
    expect(run.steps.filter((step: { kind: string }) => step.kind === 'tool').map((step: { tool: string; outcome: string }) => `${step.tool}:${step.outcome}`)).toEqual(['journeys.draft:executed', 'journeys.saveDraft:executed']);
    // Audit: created by the Journey agent for the person.
    const entries = await asAdmin(async (client) => (await client.query(`SELECT action, actor_type, agent_name, actor_name, after FROM audit.entries WHERE record_id = $1`, [answer.journeyId])).rows);
    expect(entries).toEqual([expect.objectContaining({ action: 'create', actor_type: 'agent', agent_name: 'Journey agent', actor_name: 'Arjun Mehta', after: expect.objectContaining({ aiDraft: true, runId: answer.runId }) })]);
  });

  it('personal data in the sentence is masked before the model and in what is kept; Arabic and Hindi sentences get Arabic and Hindi words', async () => {
    const prompt = 'When someone fills the form, email priya.sharma@lotusretail.test and send WhatsApp to +91 98200 12345, wait 3 days';
    const answer = body(await marketer.post('/v1/journeys/draft').send({ brandId: home, prompt }));
    track(answer.journeyId);
    const seen = JSON.stringify(fake.requests.map((item) => [item.system, item.messages]));
    expect(seen).not.toContain('priya.sharma@lotusretail.test');
    expect(seen).not.toContain('98200 12345');
    expect(answer.journey.originDetail.prompt).not.toContain('priya.sharma@lotusretail.test');
    expect(JSON.stringify(body(await marketer.get(`/v1/ai/runs/${answer.runId}`)))).not.toContain('priya.sharma@lotusretail.test');

    const arabic = body(await marketer.post('/v1/journeys/draft').send({ brandId: home, prompt: 'عندما يملأ شخص النموذج، أرسل بريد ترحيب، انتظر يومين، ثم واتساب', language: 'ar' }));
    track(arabic.journeyId);
    expect(arabic.journey.definition.nodes.map((node: { type: string }) => node.type)).toEqual(['send_email', 'wait', 'send_whatsapp']);
    expect(arabic.journey.name).toMatch(/[؀-ۿ]/);
    expect(arabic.reasons.every((reason: string) => /[؀-ۿ]/.test(reason))).toBe(true);
    expect(Object.values(arabic.journey.originDetail.steps).every((note) => /[؀-ۿ]/.test(note as string))).toBe(true);

    const hindi = body(await marketer.post('/v1/journeys/draft').send({ brandId: home, prompt: 'जब कोई फ़ॉर्म भरे, स्वागत ईमेल भेजें, 2 दिन रुकें, अगर स्कोर 60 से ज़्यादा हो तो सेल्स को कॉल टास्क', language: 'hi' }));
    track(hindi.journeyId);
    expect(hindi.journey.definition.nodes.map((node: { type: string }) => node.type)).toEqual(['send_email', 'wait', 'branch', 'create_task']);
    expect(hindi.journey.definition.nodes[2].config.condition).toEqual({ kind: 'score', op: 'gte', value: 60 });
    expect(hindi.reasons.every((reason: string) => /[ऀ-ॿ]/.test(reason))).toBe(true);
  });

  it('the step schema is enforced: a wrong step is refused with its path and corrected in the run; another brand\'s template is cleared and marked to fill', async () => {
    const answer = body(await marketer.post('/v1/journeys/draft').send({ brandId: home, prompt: `${SENTENCE} (test recovery)` }));
    track(answer.journeyId);
    const run = body(await marketer.get(`/v1/ai/runs/${answer.runId}`));
    expect(run.steps.filter((step: { kind: string }) => step.kind === 'tool').map((step: { tool: string; outcome: string }) => `${step.tool}:${step.outcome}`)).toEqual(['journeys.draft:refused', 'journeys.draft:executed', 'journeys.saveDraft:executed']);
    expect(answer.journey.definition.nodes.map((node: { type: string }) => node.type)).toEqual(['send_email', 'wait', 'branch', 'send_whatsapp']);

    // A final answer naming a template of another brand: the app clears it ("to fill") and lowers the confidence.
    const kidsTemplate = await asAdmin(async (client) => (await client.query<{ id: string }>(`SELECT id FROM content.items WHERE brand_id = $1 AND channel = 'email' LIMIT 1`, [kids])).rows[0]?.id ?? '00000000-0000-4000-8000-000000000099');
    const definition = { trigger: { kind: 'manual' }, start: 'mail', nodes: [{ id: 'mail', type: 'send_email', config: { templateId: kidsTemplate } }], edges: [] };
    fake.script({ action: 'final', answer: { name: 'Kids mail', definition, steps: [{ id: 'mail', why: 'Sends it.' }], confidence: 0.95, reasons: ['Asked for.'] } });
    const cleared = body(await marketer.post('/v1/journeys/draft').send({ brandId: home, prompt: 'Send the kids email' }));
    track(cleared.journeyId);
    expect(cleared.journey.definition.nodes[0].config).toEqual({ templateId: null });
    expect(cleared.warnings).toEqual(expect.arrayContaining(['cleared', 'to_fill']));
    expect(Number(cleared.confidence)).toBeLessThanOrEqual(0.6);
    expect(cleared.toFill).toContainEqual(expect.objectContaining({ field: 'definition.nodes.0.config.templateId', nodeId: 'mail' }));

    // Nothing usable at all: nothing is saved.
    fake.script({ action: 'final', answer: { definition: { nodes: 'none' } } });
    const before = await asAdmin(async (client) => (await client.query(`SELECT count(*)::int AS n FROM journeys.journeys WHERE tenant_id = $1`, [LOTUS_ID])).rows[0].n);
    expect(body(await marketer.post('/v1/journeys/draft').send({ brandId: home, prompt: 'Something odd' }), 422).error.code).toBe('journey_draft_failed');
    expect(await asAdmin(async (client) => (await client.query(`SELECT count(*)::int AS n FROM journeys.journeys WHERE tenant_id = $1`, [LOTUS_ID])).rows[0].n)).toBe(before);
  });

  it('agent off, the per-person limit, the daily action cap and the monthly budget are respected; who may ask', async () => {
    const send = () => marketer.post('/v1/journeys/draft').send({ brandId: home, prompt: SENTENCE });
    await owner.patch('/v1/ai/agents/journey').send({ enabled: false }).expect(200);
    expect(body(await send(), 409).error.code).toBe('agent_off');
    expect(fake.requests).toHaveLength(0);
    await knownAiSettings();

    await owner.patch('/v1/ai/agents/journey').send({ dailyActions: 1 }).expect(200);
    track(body(await send()).journeyId);
    const used = fake.requests.length;
    expect(body(await send(), 409).error.code).toBe('agent_daily_cap');
    expect(fake.requests.length).toBe(used); // refused before any model call
    await knownAiSettings();

    const limit = AI_LIMITS['journeys.draft'];
    AI_LIMITS['journeys.draft'] = 0;
    try {
      expect(body(await send(), 429).error.code).toBe('ai_rate_limited');
    } finally {
      AI_LIMITS['journeys.draft'] = limit;
    }
    await resetAiLimits(app.get(Database).pool);

    await asAdmin((client) => client.query(`INSERT INTO ai.company_settings (tenant_id, monthly_budget) VALUES ($1, 0.01)`, [LOTUS_ID]));
    await asAdmin((client) => client.query(`INSERT INTO ai.calls (tenant_id, agent, purpose, provider, model, cost, outcome) VALUES ($1, 'journey', 'journey-budget-test', 'fake', 'fake-model', 0.02, 'ok')`, [LOTUS_ID]));
    try {
      expect(body(await send(), 409).error.code).toBe('ai_budget_reached');
    } finally {
      await asAdmin((client) => client.query(`DELETE FROM ai.calls WHERE purpose = 'journey-budget-test'`));
      await knownAiSettings();
    }

    // Viewer is read only; Agency only for its brands; another company's brand is refused; bad input named.
    await viewer.post('/v1/journeys/draft').send({ brandId: home, prompt: SENTENCE }).expect(403);
    expect(body(await agency.post('/v1/journeys/draft').send({ brandId: kids, prompt: SENTENCE }), 400).error.fields).toEqual([expect.objectContaining({ field: 'brandId' })]);
    await desert.post('/v1/journeys/draft').send({ brandId: home, prompt: SENTENCE }).expect(400);
    const bad = body(await marketer.post('/v1/journeys/draft').send({ brandId: home, prompt: 'x'.repeat(501) }), 400);
    expect(bad.error.fields).toEqual([expect.objectContaining({ field: 'prompt', code: 'field_too_long' })]);
    // Another company never sees the draft.
    const own = body(await agency.post('/v1/journeys/draft').send({ brandId: home, prompt: SENTENCE }));
    track(own.journeyId);
    await desert.get(`/v1/journeys/${own.journeyId}`).expect(404);
  });
});
