// M29-07 through the API (fake AI provider): the policy per action type and the kill switch, who may
// read and change them (audited), and the engine on every agent tool call — auto acts, ask raises an
// Inbox request with the reasons, never and the kill switch refuse (also at approval time), approval
// limits of the AI agent role ask, and the answer is kept on the step.
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AGENCY, LOTUS_ID, LOTUS_MANAGER, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { AgentsService } from '../ai/agents.service.js';
import { AiProviderHolder } from '../ai/ai-provider-holder.js';
import { FakeAiProvider } from '../ai/providers.js';
import { ToolRegistry } from '../ai/tool-registry.js';
import { permissionsOf } from '../identity/permissions.js';
import type { RoleKey } from '../identity/roles.js';
import type { CompanyContext } from '../identity/session-context.js';

const tool = (name: string, input: Record<string, unknown> = {}) => ({ action: 'tool', tool: name, input });
const final = () => ({ action: 'final', answer: { summary: 'done' } });

describe('M29-07 policy engine', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let manager: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  let agents: AgentsService;
  let registry: ToolRegistry;
  let fake: FakeAiProvider;
  let ran: string[] = [];

  async function contextFor(email: string): Promise<CompanyContext> {
    const row = await asAdmin(async (client) => (await client.query<{ id: string; name: string; role: RoleKey }>('SELECT u.id, u.name, m.role FROM identity.users u JOIN identity.memberships m ON m.user_id = u.id WHERE u.email = $1 AND m.tenant_id = $2', [email, LOTUS_ID])).rows[0]!);
    return { tenantId: LOTUS_ID, role: row.role, userId: row.id, userName: row.name, permissions: permissionsOf(row.role), brandIds: null };
  }
  const clean = () =>
    asAdmin(async (client) => {
      await client.query(`DELETE FROM agents.policies WHERE tenant_id = $1`, [LOTUS_ID]);
      await client.query(`DELETE FROM agents.settings WHERE tenant_id = $1`, [LOTUS_ID]);
      await client.query(`DELETE FROM ai.agent_settings WHERE tenant_id = $1 AND agent = 'audience'`, [LOTUS_ID]);
      await client.query(`DELETE FROM identity.approval_limits WHERE tenant_id = $1 AND role = 'ai_agent'`, [LOTUS_ID]);
      await client.query(`UPDATE inbox.requests SET status = 'withdrawn' WHERE type = 'agent.action' AND status = 'awaiting_approval' AND tenant_id = $1`, [LOTUS_ID]);
    });

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    agents = app.get(AgentsService);
    registry = app.get(ToolRegistry);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    manager = await signedIn(app, mailer, LOTUS_MANAGER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    for (const [name, actionType] of [['test.policyDraft', 'draft'], ['test.policyDelete', 'delete'], ['test.policySpend', 'spend']] as const) {
      registry.register<{ amount?: string }>({
        name,
        description: 'Test only.',
        agentScope: ['audience'],
        permission: 'segments:edit',
        kind: 'write',
        actionType,
        inputSchema: { type: 'object', properties: { amount: { type: 'string' } }, additionalProperties: false },
        ...(actionType === 'spend' ? { limits: { spend: '100000.00' }, usage: (input: { amount?: string }) => ({ spend: input.amount ?? '0' }) } : {}),
        handler: async () => {
          ran.push(name);
          return { ok: true };
        },
      });
    }
    await clean();
  });

  beforeEach(async () => {
    ran = [];
    fake = new FakeAiProvider();
    app.get(AiProviderHolder).use(fake);
    await clean();
    await asAdmin((client) => client.query(`INSERT INTO ai.agent_settings (tenant_id, agent, enabled, autonomy, daily_actions, daily_sends, daily_spend) VALUES ($1, 'audience', true, 'limits', 50, 0, 100000)`, [LOTUS_ID]));
  });

  afterAll(async () => {
    for (const name of ['test.policyDraft', 'test.policyDelete', 'test.policySpend']) registry.unregister(name);
    await clean();
    app.get(AiProviderHolder).use(new FakeAiProvider());
    await app.close();
  });

  it('who may: agents:use reads the policies, agents:configure (company-wide) changes them; changes are audited', async () => {
    const view = (await marketer.get('/v1/agents/policies').expect(200)).body;
    expect(view).toMatchObject({ canEdit: false, stopped: false, currency: 'INR' });
    expect(view.policies.find((p: { actionType: string }) => p.actionType === 'send')).toMatchObject({ decision: 'ask', isDefault: true, spendLine: false });
    expect(view.policies.find((p: { actionType: string }) => p.actionType === 'segment').tools).toContain('segments.create');
    expect(view.policies.find((p: { actionType: string }) => p.actionType === 'budget_change')).toMatchObject({ spendLine: true, tools: expect.arrayContaining(['ads.setDailyBudget']) });
    await viewer.get('/v1/agents/policies').expect(403);
    await manager.put('/v1/agents/policies/send').send({ decision: 'auto' }).expect(403);
    await marketer.post('/v1/agents/stop').send({ stopped: true }).expect(403);
    await agency.put('/v1/agents/policies/send').send({ decision: 'auto' }).expect(403);

    await owner.put('/v1/agents/policies/nothing').send({ decision: 'auto' }).expect(404);
    expect((await owner.put('/v1/agents/policies/read').send({ decision: 'ask' }).expect(400)).body.error.fields).toMatchObject([{ field: 'decision', code: 'agent_policy_invalid' }]);
    await owner.put('/v1/agents/policies/send').send({ decision: 'auto', autoSpendMax: '10' }).expect(400);
    await owner.put('/v1/agents/policies/spend').send({ decision: 'maybe' }).expect(400);
    const saved = (await owner.put('/v1/agents/policies/spend').send({ decision: 'auto', autoSpendMax: '500' }).expect(200)).body;
    expect(saved.canEdit).toBe(true);
    expect(saved.policies.find((p: { actionType: string }) => p.actionType === 'spend')).toMatchObject({ decision: 'auto', autoSpendMax: '500.00', isDefault: false, updatedBy: expect.any(String) });
    const reset = (await owner.delete('/v1/agents/policies/spend').expect(200)).body;
    expect(reset.policies.find((p: { actionType: string }) => p.actionType === 'spend')).toMatchObject({ decision: 'ask', autoSpendMax: null, isDefault: true });
    const audit = await asAdmin(async (client) => (await client.query(`SELECT action, before, after FROM audit.entries WHERE tenant_id = $1 AND record_type = 'agent_policy' ORDER BY seq`, [LOTUS_ID])).rows);
    expect(audit.slice(-2)).toMatchObject([
      { action: 'update', before: { decision: 'ask' }, after: { decision: 'auto', autoSpendMax: '500.00' } },
      { action: 'update', before: { decision: 'auto' }, after: { decision: 'ask', default: true } },
    ]);
  });

  it('auto acts, ask waits in the Inbox with the reasons, never refuses; the answer is kept on each step', async () => {
    const ctx = await contextFor(LOTUS_OWNER);
    fake.script(tool('test.policyDraft'), tool('test.policyDelete'), tool('test.policySpend', { amount: '50.00' }), final());
    const run = await agents.run({ agent: 'audience', company: ctx, input: 'policy test', dryRun: false });
    const steps = run.steps.filter((step) => step.kind === 'tool');
    expect(steps.map((step) => step.outcomeCode ?? step.outcome)).toEqual(['executed', 'agent_policy_never', 'approval_requested']);
    expect(ran).toEqual(['test.policyDraft']);
    const policies = await asAdmin(async (client) => (await client.query(`SELECT policy FROM ai.run_steps WHERE run_id = $1 AND kind = 'tool' ORDER BY seq`, [run.id])).rows.map((row) => row.policy));
    expect(policies).toMatchObject([
      { decision: 'auto', actionType: 'draft' },
      { decision: 'never', reasons: ['policy_never'], actionType: 'delete' },
      { decision: 'ask', reasons: ['policy_ask', 'approval_limit_spend'], actionType: 'spend' },
    ]);
    const request = (await owner.get(`/v1/inbox/${steps[2]!.inboxRequestId}`).expect(200)).body;
    expect(JSON.stringify(request)).toContain('agent_policy_ask');

    // Spend under the policy's line and within the AI agent role's limit acts on its own.
    await owner.put('/v1/agents/policies/spend').send({ decision: 'auto', autoSpendMax: '100' }).expect(200);
    await asAdmin((client) => client.query(`INSERT INTO identity.approval_limits (tenant_id, role, max_audience, max_spend) VALUES ($1, 'ai_agent', 0, 1000)`, [LOTUS_ID]));
    fake.script(tool('test.policySpend', { amount: '80.00' }), tool('test.policySpend', { amount: '150.00' }), final());
    const second = await agents.run({ agent: 'audience', company: ctx, input: 'spend', dryRun: false });
    expect(second.steps.filter((step) => step.kind === 'tool').map((step) => step.outcome)).toEqual(['executed', 'approval_requested']);
    const reasons = await asAdmin(async (client) => (await client.query(`SELECT policy FROM ai.run_steps WHERE run_id = $1 AND kind = 'tool' ORDER BY seq`, [second.id])).rows[1].policy.reasons);
    expect(reasons).toEqual(['policy_spend_over']);
  });

  it('the kill switch refuses every agent action at once, also an approval decided later; switching back lets them act', async () => {
    const ctx = await contextFor(LOTUS_OWNER);
    await owner.put('/v1/agents/policies/draft').send({ decision: 'ask' }).expect(200);
    fake.script(tool('test.policyDraft'), final());
    const asked = await agents.run({ agent: 'audience', company: ctx, input: 'ask first', dryRun: false });
    const requestId = asked.steps.find((step) => step.kind === 'tool')!.inboxRequestId!;
    expect(requestId).toEqual(expect.any(String));

    const stopped = (await owner.post('/v1/agents/stop').send({ stopped: true }).expect(200)).body;
    expect(stopped).toMatchObject({ stopped: true, stoppedBy: expect.any(String) });
    expect((await marketer.get('/v1/agents/policies').expect(200)).body.stopped).toBe(true);
    expect((await manager.post(`/v1/inbox/${requestId}/approve`).send({}).expect(409)).body.error.code).toBe('agents_stopped');
    fake.script(tool('test.policyDraft'), final());
    const refused = await agents.run({ agent: 'audience', company: ctx, input: 'stopped', dryRun: false });
    expect(refused.steps.find((step) => step.kind === 'tool')).toMatchObject({ outcome: 'refused', outcomeCode: 'agents_stopped' });
    expect(ran).toEqual([]);
    // Features that save drafts themselves stop too.
    await expect(agents.reserveAction(ctx, 'audience', asked.id, 'test.policyDraft', {})).rejects.toMatchObject({ code: 'agents_stopped' });

    await owner.post('/v1/agents/stop').send({ stopped: false }).expect(200);
    await manager.post(`/v1/inbox/${requestId}/approve`).send({}).expect(200);
    expect(ran).toEqual(['test.policyDraft']);
    const audit = await asAdmin(async (client) => (await client.query(`SELECT action FROM audit.entries WHERE tenant_id = $1 AND record_type = 'agent_kill_switch' ORDER BY seq`, [LOTUS_ID])).rows.map((row) => row.action));
    expect(audit.slice(-2)).toEqual(['stop', 'resume']);
  });
});
