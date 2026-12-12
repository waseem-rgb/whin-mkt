// M29-08 through the API (fake AI provider): the typed tool catalogue and the planner → executor →
// reviewer loop — the plan picks only the code's candidates (never an invented one), each step runs
// through the checked tool call and the policy, every step is logged with phase, reason, policy,
// approver and undo, the review gives a verdict, a model failure falls back on the code's order,
// who sees which runs, and undo (once, by the person, audited).
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { LOTUS_ID, LOTUS_MANAGER, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { AiProviderHolder } from '../ai/ai-provider-holder.js';
import { AiProviderError, FakeAiProvider } from '../ai/providers.js';
import { ToolRegistry } from '../ai/tool-registry.js';
import { ApiError } from '../../errors/api-error.js';
import { type Candidate, AgentLoopService, countOutcomes, readPlan } from './loop.service.js';

const tag = Math.random().toString(36).slice(2, 7);
const RULES = { version: 1, root: { op: 'and', rules: [{ type: 'field', field: 'city', operator: 'equals', value: 'Loop Test Town' }] } };

describe('M29-08 tool registry and agent loop', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let manager: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let loop: AgentLoopService;
  let registry: ToolRegistry;
  let fake: FakeAiProvider;
  const made: string[] = [];
  const undone: string[] = [];

  const candidates = (): Candidate[] => [
    { key: 'segment', tool: 'segments.create', input: { name: `Loop segment ${tag}`, rules: RULES }, title: 'Make the segment', reason: 'People in Loop Test Town.' },
    { key: 'draft', tool: 'test.loopDraft', input: { name: `draft ${tag}` }, title: 'Make a draft', reason: 'A draft is safe.' },
    { key: 'send', tool: 'test.loopSend', input: { count: 3 }, title: 'Send it', reason: 'Customers asked.' },
    { key: 'delete', tool: 'test.loopDelete', input: {}, title: 'Delete old ones', reason: 'Tidy up.' },
  ];

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    loop = app.get(AgentLoopService);
    registry = app.get(ToolRegistry);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    manager = await signedIn(app, mailer, LOTUS_MANAGER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    registry.register<{ name: string }>({
      name: 'test.loopDraft',
      description: 'Test only: makes a draft.',
      agentScope: ['lead'],
      permission: 'campaigns:edit',
      kind: 'write',
      actionType: 'draft',
      inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'], additionalProperties: false },
      preview: (input) => ({ wouldMake: input.name }),
      handler: async (_context, input) => {
        made.push(input.name);
        return { id: `id-${input.name}` };
      },
      undo: async (_context, data) => {
        undone.push((data as { id: string }).id);
        return { undone: true };
      },
    });
    registry.register<{ count: number }>({
      name: 'test.loopSend',
      description: 'Test only: would send.',
      agentScope: ['lead'],
      permission: 'campaigns:edit',
      kind: 'write',
      actionType: 'send',
      inputSchema: { type: 'object', properties: { count: { type: 'integer' } }, additionalProperties: false },
      limits: { sends: 100 },
      usage: (input) => ({ sends: input.count }),
      handler: async () => ({ sent: true }),
    });
    registry.register({ name: 'test.loopDelete', description: 'Test only.', agentScope: ['lead'], permission: 'campaigns:edit', kind: 'write', actionType: 'delete', inputSchema: { type: 'object' }, handler: async () => ({}) });
    loop.register({ agent: 'lead', max: 5, params: (body) => body as Record<string, unknown>, goal: (params) => `Loop check ${String(params.note ?? '')}`, candidates: async () => candidates(), instructions: '' });
  });

  beforeEach(async () => {
    fake = new FakeAiProvider();
    app.get(AiProviderHolder).use(fake);
    made.length = 0;
    undone.length = 0;
    await asAdmin(async (client) => {
      await client.query(`DELETE FROM ai.agent_settings WHERE tenant_id = $1 AND agent = 'lead'`, [LOTUS_ID]);
      await client.query(`INSERT INTO ai.agent_settings (tenant_id, agent, enabled, autonomy, daily_actions, daily_sends, daily_spend) VALUES ($1, 'lead', true, 'limits', 50, 100, 0)`, [LOTUS_ID]);
    });
  });

  afterAll(async () => {
    for (const name of ['test.loopDraft', 'test.loopSend', 'test.loopDelete']) registry.unregister(name);
    loop.unregister('lead');
    await asAdmin(async (client) => {
      await client.query(`DELETE FROM ai.agent_settings WHERE tenant_id = $1 AND agent = 'lead'`, [LOTUS_ID]);
      await client.query(`UPDATE segments.segments SET status = 'archived' WHERE tenant_id = $1 AND name LIKE $2`, [LOTUS_ID, `Loop segment ${tag}%`]);
      await client.query(`UPDATE inbox.requests SET status = 'withdrawn' WHERE type = 'agent.action' AND status = 'awaiting_approval' AND tenant_id = $1`, [LOTUS_ID]);
    });
    app.get(AiProviderHolder).use(new FakeAiProvider());
    await app.close();
  });

  it('the pure parts: a plan keeps only known keys once, up to the most; outcomes are counted', () => {
    const plan = readPlan({ summary: 'x', steps: [{ key: 'draft', why: 'w' }, { key: 'invented' }, { key: 'draft' }, { key: 'send' }, { key: 'segment' }] }, candidates(), 2);
    expect(plan).toEqual({ summary: 'x', steps: [{ key: 'draft', why: 'w' }, { key: 'send', why: 'Customers asked.' }] });
    expect(readPlan({ steps: [] }, candidates(), 2)).toBeNull();
    expect(countOutcomes([{ outcome: 'executed' }, { outcome: 'approval_requested' }, { outcome: 'refused' }, { outcome: 'dry_run', output: { decision: 'ask', sends: 3, spend: '10.5' } }, { outcome: 'dry_run', output: { decision: 'auto', spend: '0.25' } }])).toMatchObject({
      done: 1,
      waiting: 1,
      refused: 1,
      simulated: 2,
      wouldRun: 1,
      wouldAsk: 1,
      sends: 3,
      spend: '10.75',
    });
  });

  it('the tool catalogue lists every tool, typed', async () => {
    const { items } = (await marketer.get('/v1/agents/tools').expect(200)).body;
    expect(items.find((tool: { name: string }) => tool.name === 'segments.create')).toMatchObject({ kind: 'write', actionType: 'segment', permission: 'segments:edit', undoable: true, preview: true, inputSchema: { type: 'object' } });
    expect(items.find((tool: { name: string }) => tool.name === 'contacts.search')).toMatchObject({ kind: 'read', actionType: 'read', undoable: false });
    expect(items.find((tool: { name: string }) => tool.name === 'ads.setDailyBudget')).toMatchObject({ actionType: 'budget_change' });
    await viewer.get('/v1/agents/tools').expect(403);
  });

  it('plans, runs each step through the policy, reviews; every step is logged with its phase and reason', async () => {
    const run = (await owner.post('/v1/agents/lead/runs').send({ params: { note: '101' } }).expect(200)).body;
    expect(run).toMatchObject({ agent: 'lead', simulation: false, status: 'done', goal: 'Loop check 101', trigger: 'person', plan: { source: 'model' }, review: { verdict: 'attention', counts: { done: 2, waiting: 1, refused: 1 } } });
    expect(run.plan.steps.map((step: { key: string }) => step.key)).toEqual(['segment', 'draft', 'send', 'delete']);
    expect(run.steps.map((step: { phase: string; outcome: string }) => `${step.phase}:${step.outcome}`)).toEqual(['plan:ok', 'execute:executed', 'execute:executed', 'execute:approval_requested', 'execute:refused', 'review:ok']);
    const [, segmentStep, draftStep, sendStep, deleteStep] = run.steps;
    expect(segmentStep).toMatchObject({ tool: 'segments.create', reason: 'People in Loop Test Town.', actionType: 'segment', policy: { decision: 'auto' }, undoable: true });
    expect(draftStep).toMatchObject({ tool: 'test.loopDraft', undoable: true });
    expect(sendStep).toMatchObject({ outcome: 'approval_requested', policy: { decision: 'ask', reasons: ['policy_ask', 'approval_limit_audience'] }, inboxRequestId: expect.any(String), undoable: false });
    expect(deleteStep).toMatchObject({ outcomeCode: 'agent_policy_never' });
    expect(made).toEqual([`draft ${tag}`]);
    expect(run.review.summary).toContain('2 actions done');
    const audit = await asAdmin(async (client) => (await client.query(`SELECT action, actor_type, agent_name FROM audit.entries WHERE tenant_id = $1 AND record_type = 'agent_run' AND record_id = $2 AND action = 'create'`, [LOTUS_ID, run.id])).rows);
    expect(audit[0]).toMatchObject({ action: 'create', actor_type: 'agent', agent_name: 'Lead agent' });

    // Approving the send in the Inbox records the approver on the step.
    await manager.post(`/v1/inbox/${sendStep.inboxRequestId}/approve`).send({}).expect(200);
    const after = (await owner.get(`/v1/agents/runs/${run.id}`).expect(200)).body;
    expect(after.steps[3]).toMatchObject({ outcome: 'approved', approvedBy: expect.any(String), approvedAt: expect.any(String) });

    // Undo: the segment is archived and the draft's undo runs, once each; audited as the person.
    const undoneRun = (await owner.post(`/v1/agents/runs/${run.id}/steps/2/undo`).expect(200)).body;
    expect(undoneRun.steps[1]).toMatchObject({ undoable: false, undoneAt: expect.any(String), undoneBy: expect.any(String) });
    const segment = await asAdmin(async (client) => (await client.query(`SELECT status FROM segments.segments WHERE tenant_id = $1 AND name = $2`, [LOTUS_ID, `Loop segment ${tag}`])).rows[0]);
    expect(segment.status).toBe('archived');
    expect((await owner.post(`/v1/agents/runs/${run.id}/steps/2/undo`).expect(409)).body.error.code).toBe('agent_step_not_undoable');
    await owner.post(`/v1/agents/runs/${run.id}/steps/3/undo`).expect(200);
    expect(undone).toEqual([`id-draft ${tag}`]);
    expect((await owner.post(`/v1/agents/runs/${run.id}/steps/4/undo`).expect(409)).body.error.code).toBe('agent_step_not_undoable');
    await owner.post(`/v1/agents/runs/${run.id}/steps/99/undo`).expect(404);
    const undoAudit = await asAdmin(async (client) => (await client.query(`SELECT count(*)::int AS n FROM audit.entries WHERE tenant_id = $1 AND record_type = 'agent_step' AND action = 'undo'`, [LOTUS_ID])).rows[0].n);
    expect(undoAudit).toBeGreaterThanOrEqual(2);

    // Who sees which runs: the owner configures agents and sees every run; the marketer only theirs.
    await marketer.get(`/v1/agents/runs/${run.id}`).expect(404);
    await marketer.post(`/v1/agents/runs/${run.id}/steps/3/undo`).expect(404);
    expect((await marketer.get('/v1/agents/runs').expect(200)).body.items.some((item: { id: string }) => item.id === run.id)).toBe(false);
    expect((await owner.get('/v1/agents/runs?agent=lead').expect(200)).body.items[0]).toMatchObject({ id: run.id, agentName: 'Lead agent' });
    await viewer.post('/v1/agents/lead/runs').send({}).expect(403);
    await owner.post('/v1/agents/strategist/runs').send({}).expect(404);
  });

  it('the planner can only pick the code’s candidates; with no model the plan falls back on the code’s order', async () => {
    fake.script({ summary: 'Picked', steps: [{ key: 'invented', why: 'x' }, { key: 'draft', why: 'Because it is a draft.' }] });
    const picked = (await owner.post('/v1/agents/lead/runs').send({ params: { note: '102' } }).expect(200)).body;
    expect(picked.plan).toMatchObject({ source: 'model', summary: 'Picked', steps: [{ key: 'draft', why: 'Because it is a draft.' }] });
    expect(picked.steps.filter((step: { phase: string }) => step.phase === 'execute')).toHaveLength(1);

    fake.script(new AiProviderError('rejected', false), new AiProviderError('rejected', false));
    const fallback = (await owner.post('/v1/agents/lead/runs').send({ params: { note: '103' } }).expect(200)).body;
    expect(fallback.plan.source).toBe('rules');
    expect(fallback.steps[0]).toMatchObject({ phase: 'plan', outcome: 'fallback' });
    expect(fallback.plan.steps.map((step: { key: string }) => step.key)).toEqual(['segment', 'draft', 'send', 'delete']);
    expect(fallback.review.summary).toEqual(expect.any(String));
    expect(ApiError).toBeDefined();
  });
});
