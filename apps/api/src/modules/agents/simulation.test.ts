// M29-09 through the API (fake AI provider), on Desert Bloom so the kill switch here never meets
// another file's runs: a simulation runs the planner and reviewer as usual, write tools only say
// what they would do with the policy answer each would get; nothing is sent, spent or changed and no
// Inbox request is raised; totals; works while agents are stopped; one click runs it for real from
// fresh data (once); audited as a run.
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DESERT_OWNER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { ToolRegistry } from '../ai/tool-registry.js';
import { type Candidate, AgentLoopService } from './loop.service.js';

const tag = Math.random().toString(36).slice(2, 7);
const RULES = { version: 1, root: { op: 'and', rules: [{ type: 'field', field: 'city', operator: 'equals', value: 'Simulation Town' }] } };

describe('M29-09 simulation and dry run', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let loop: AgentLoopService;
  let registry: ToolRegistry;
  let desertId = '';
  const made: string[] = [];

  const candidates = (): Candidate[] => [
    { key: 'segment', tool: 'segments.create', input: { name: `Sim segment ${tag}`, rules: RULES }, title: 'Make the segment', reason: 'People in Simulation Town.' },
    { key: 'draft', tool: 'test.simDraft', input: { name: `sim ${tag}` }, title: 'Make a draft', reason: 'A draft is safe.' },
    { key: 'send', tool: 'test.simSend', input: { count: 5 }, title: 'Send it', reason: 'Five people asked.' },
    { key: 'spend', tool: 'test.simSpend', input: { amount: '250.00' }, title: 'Spend', reason: 'Boost it.' },
    { key: 'delete', tool: 'test.simDelete', input: {}, title: 'Delete', reason: 'Tidy up.' },
  ];

  const counts = () =>
    asAdmin(async (client) => {
      const segments = (await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM segments.segments WHERE tenant_id = $1 AND name = $2`, [desertId, `Sim segment ${tag}`])).rows[0]!.n;
      const inbox = (await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM inbox.requests WHERE tenant_id = $1 AND type = 'agent.action'`, [desertId])).rows[0]!.n;
      return { segments, inbox, made: made.length };
    });

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    loop = app.get(AgentLoopService);
    registry = app.get(ToolRegistry);
    owner = await signedIn(app, mailer, DESERT_OWNER);
    desertId = await asAdmin(async (client) => (await client.query<{ id: string }>(`SELECT id FROM tenant.companies WHERE display_name ILIKE 'Desert%' LIMIT 1`)).rows[0]!.id);
    registry.register<{ name: string }>({
      name: 'test.simDraft',
      description: 'Test only: makes a draft.',
      agentScope: ['journey'],
      permission: 'campaigns:edit',
      kind: 'write',
      actionType: 'draft',
      inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'], additionalProperties: false },
      preview: (input) => ({ wouldMake: input.name }),
      handler: async (_context, input) => {
        made.push(input.name);
        return { id: input.name };
      },
    });
    registry.register<{ count: number }>({
      name: 'test.simSend',
      description: 'Test only: sends.',
      agentScope: ['journey'],
      permission: 'campaigns:edit',
      kind: 'write',
      actionType: 'send',
      inputSchema: { type: 'object', properties: { count: { type: 'integer' } }, additionalProperties: false },
      limits: { sends: 100 },
      usage: (input) => ({ sends: input.count }),
      preview: (input) => ({ wouldSendTo: input.count }),
      handler: async () => {
        made.push('send');
        return {};
      },
    });
    registry.register<{ amount: string }>({
      name: 'test.simSpend',
      description: 'Test only: spends.',
      agentScope: ['journey'],
      permission: 'campaigns:edit',
      kind: 'write',
      actionType: 'spend',
      inputSchema: { type: 'object', properties: { amount: { type: 'string' } }, additionalProperties: false },
      limits: { spend: '1000.00' },
      usage: (input) => ({ spend: input.amount }),
      handler: async () => {
        made.push('spend');
        return {};
      },
    });
    registry.register({ name: 'test.simDelete', description: 'Test only.', agentScope: ['journey'], permission: 'campaigns:edit', kind: 'write', actionType: 'delete', inputSchema: { type: 'object' }, handler: async () => ({}) });
    loop.register({ agent: 'journey', max: 6, params: (body) => body as Record<string, unknown>, goal: () => 'Simulation check', candidates: async () => candidates(), instructions: '' });
    await asAdmin(async (client) => {
      await client.query(`DELETE FROM ai.agent_settings WHERE tenant_id = $1 AND agent = 'journey'`, [desertId]);
      await client.query(`INSERT INTO ai.agent_settings (tenant_id, agent, enabled, autonomy, daily_actions, daily_sends, daily_spend) VALUES ($1, 'journey', true, 'limits', 50, 100, 1000)`, [desertId]);
    });
  });

  afterAll(async () => {
    for (const name of ['test.simDraft', 'test.simSend', 'test.simSpend', 'test.simDelete']) registry.unregister(name);
    loop.unregister('journey');
    await asAdmin(async (client) => {
      await client.query(`DELETE FROM ai.agent_settings WHERE tenant_id = $1 AND agent = 'journey'`, [desertId]);
      await client.query(`DELETE FROM agents.settings WHERE tenant_id = $1`, [desertId]);
      await client.query(`UPDATE segments.segments SET status = 'archived' WHERE tenant_id = $1 AND name = $2`, [desertId, `Sim segment ${tag}`]);
      await client.query(`UPDATE inbox.requests SET status = 'withdrawn' WHERE type = 'agent.action' AND status = 'awaiting_approval' AND tenant_id = $1`, [desertId]);
    });
    await app.close();
  });

  it('lists the agents that can run, with their forms', async () => {
    const view = (await owner.get('/v1/agents/loops').expect(200)).body;
    expect(view.stopped).toBe(false);
    expect(view.items.find((item: { agent: string }) => item.agent === 'journey')).toMatchObject({ name: 'Journey agent', fields: [], enabled: true, autonomy: 'limits' });
  });

  it('a simulation says what it would do and changes nothing; it runs for real once, from fresh data', async () => {
    const before = await counts();
    const sim = (await owner.post('/v1/agents/journey/runs').send({ simulation: true }).expect(200)).body;
    expect(sim).toMatchObject({ simulation: true, status: 'done', trigger: 'person', canRunForReal: true, realRunId: null });
    const tools = sim.steps.filter((step: { kind: string }) => step.kind === 'tool');
    expect(tools.map((step: { tool: string; outcome: string }) => `${step.tool}:${step.outcome}`)).toEqual([
      'segments.create:dry_run',
      'test.simDraft:dry_run',
      'test.simSend:dry_run',
      'test.simSpend:dry_run',
      'test.simDelete:refused',
    ]);
    expect(tools[1].output).toMatchObject({ decision: 'auto', wouldDo: { wouldMake: `sim ${tag}` } });
    expect(tools[2].output).toMatchObject({ decision: 'ask', sends: 5, wouldDo: { wouldSendTo: 5 } });
    expect(tools[3].output).toMatchObject({ decision: 'ask', spend: '250.00' });
    expect(tools[4]).toMatchObject({ outcomeCode: 'agent_policy_never' });
    expect(sim.review.counts).toMatchObject({ simulated: 4, wouldRun: 2, wouldAsk: 2, refused: 1, sends: 5, spend: '250.00', done: 0, waiting: 0 });
    expect(sim.review.summary).toContain('Simulation only');
    // Nothing sent, spent or changed; no Inbox request; no step counts against the daily caps.
    expect(await counts()).toEqual(before);
    const ledger = await asAdmin(async (client) => (await client.query<{ sends: number; spend: string }>(`SELECT coalesce(sum(sends), 0)::int AS sends, coalesce(sum(spend), 0)::text AS spend FROM ai.run_steps WHERE run_id = $1`, [sim.id])).rows[0]!);
    expect(ledger).toEqual({ sends: 0, spend: '0.00' });
    const audit = await asAdmin(async (client) => (await client.query(`SELECT after FROM audit.entries WHERE tenant_id = $1 AND record_type = 'agent_run' AND record_id = $2 AND action = 'create'`, [desertId, sim.id])).rows);
    expect(audit[0].after).toMatchObject({ simulation: true });

    // One click: the same agent runs for real, planning again from fresh data.
    const real = (await owner.post(`/v1/agents/runs/${sim.id}/run-for-real`).expect(200)).body;
    expect(real).toMatchObject({ simulation: false, trigger: 'simulation', fromSimulation: sim.id, canRunForReal: false });
    expect(real.review.counts).toMatchObject({ done: 2, waiting: 2, refused: 1 });
    const after = await counts();
    expect(after).toMatchObject({ segments: before.segments + 1, inbox: before.inbox + 2, made: 1 });
    expect((await owner.get(`/v1/agents/runs/${sim.id}`).expect(200)).body).toMatchObject({ realRunId: real.id, canRunForReal: false });
    expect((await owner.post(`/v1/agents/runs/${sim.id}/run-for-real`).expect(409)).body.error.code).toBe('agent_run_not_simulation');
    expect((await owner.post(`/v1/agents/runs/${real.id}/run-for-real`).expect(409)).body.error.code).toBe('agent_run_not_simulation');
    await owner.post('/v1/agents/journey/runs').send({ simulation: 'yes' }).expect(400);
  });

  it('with every agent stopped a simulation still shows what would be refused; a real run is refused', async () => {
    await owner.post('/v1/agents/stop').send({ stopped: true }).expect(200);
    try {
      const before = await counts();
      const sim = (await owner.post('/v1/agents/journey/runs').send({ simulation: true }).expect(200)).body;
      const tools = sim.steps.filter((step: { kind: string }) => step.kind === 'tool');
      expect(tools.every((step: { outcome: string; outcomeCode: string }) => step.outcome === 'refused' && step.outcomeCode === 'agents_stopped')).toBe(true);
      expect((await owner.post('/v1/agents/journey/runs').send({}).expect(409)).body.error.code).toBe('agents_stopped');
      expect((await owner.post(`/v1/agents/runs/${sim.id}/run-for-real`).expect(409)).body.error.code).toBe('agents_stopped');
      expect((await owner.get('/v1/agents/loops').expect(200)).body.stopped).toBe(true);
      expect(await counts()).toEqual(before);
    } finally {
      await owner.post('/v1/agents/stop').send({ stopped: false }).expect(200);
    }
  });
});
