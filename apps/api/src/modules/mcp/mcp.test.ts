// M17-04 the MCP server through the API: assistant tokens (made, shown once, hashed, scoped,
// expiring, revoked, capped, an Owner's view), the MCP protocol (initialize, tools/list,
// tools/call, notifications, errors), the same permissions and guardrails as the in-app agents
// (the person's role and the agent role, the token's scope, writes to the Inbox for approval,
// the assistant switched off), the audit log "via assistant", rate limits and tenant isolation.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AGENCY, DESERT_OWNER, LOTUS_ID, LOTUS_MANAGER, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, ORIGIN, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { ToolRegistry } from '../ai/tool-registry.js';
import { hashAssistantToken } from './assistant-tokens.service.js';
import { MCP_LIMITS } from './mcp.service.js';

const tag = Math.random().toString(36).slice(2, 8);

describe('MCP server (M17-04)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let manager: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  let desert: request.Agent;
  let id = 0;

  /** One JSON-RPC call with a bearer token. */
  const rpc = (token: string, method: string, params?: Record<string, unknown>) =>
    request(app.getHttpServer())
      .post('/v1/mcp')
      .set('Authorization', `Bearer ${token}`)
      .send({ jsonrpc: '2.0', id: ++id, method, ...(params && { params }) });
  const call = async (token: string, name: string, args: Record<string, unknown> = {}) => {
    const answer = await rpc(token, 'tools/call', { name, arguments: args }).expect(200);
    return answer.body.result as { isError: boolean; structuredContent: Record<string, unknown> & { outcome: string; code?: string; result?: unknown; inboxRequestId?: string } };
  };
  const makeToken = async (agent: request.Agent, body: Record<string, unknown>) => {
    const made = await agent.post('/v1/assistant-tokens').send(body).expect(201);
    return made.body as { token: string; item: { id: string; prefix: string; scope: string; status: string } };
  };
  const clean = () =>
    asAdmin((client) =>
      client.query(`DELETE FROM identity.assistant_tokens; DELETE FROM identity.rate_limits WHERE key LIKE 'v1:mcp%';
        DELETE FROM ai.agent_settings WHERE agent = 'assistant';
        DELETE FROM inbox.request_history WHERE request_id IN (SELECT id FROM inbox.requests WHERE type = 'agent.action' AND title LIKE 'Assistant (via MCP)%');
        DELETE FROM inbox.requests WHERE type = 'agent.action' AND title LIKE 'Assistant (via MCP)%';
        DELETE FROM ai.run_steps WHERE agent = 'assistant'; DELETE FROM ai.runs WHERE agent = 'assistant';`),
    );

  beforeAll(async () => {
    await resetSignInLimits();
    await clean();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    manager = await signedIn(app, mailer, LOTUS_MANAGER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    desert = await signedIn(app, mailer, DESERT_OWNER);
  });

  // Each test starts with no tokens (at most 5 active per person).
  beforeEach(() => asAdmin((client) => client.query(`DELETE FROM identity.assistant_tokens; DELETE FROM identity.rate_limits WHERE key LIKE 'v1:mcp%'`)));

  afterAll(async () => {
    await clean();
    // The campaign activity log is append-only: the test's drafts are archived instead.
    await asAdmin((client) => client.query(`UPDATE campaigns.campaigns SET status = 'archived' WHERE name LIKE $1`, [`%${tag}%`]));
    await asAdmin((client) => client.query(`UPDATE segments.segments SET status = 'archived' WHERE name LIKE $1`, [`%${tag}%`]));
    await app.close();
  });

  it('a person makes a token: shown once, stored only as its hash, scoped and expiring; who may make one', async () => {
    const made = await makeToken(marketer, { name: 'Claude desktop', scope: 'read', days: 30 });
    expect(made.token).toMatch(/^whmkt_[A-Za-z0-9_-]{43}$/);
    expect(made.item).toMatchObject({ prefix: made.token.slice(0, 10), scope: 'read', status: 'active' });
    const stored = await asAdmin(async (client) => (await client.query(`SELECT token_hash, expires_at, created_at FROM identity.assistant_tokens WHERE id = $1`, [made.item.id])).rows[0]);
    expect(stored.token_hash).toBe(hashAssistantToken(made.token));
    expect(JSON.stringify(stored)).not.toContain(made.token);
    expect(Math.round((stored.expires_at.getTime() - stored.created_at.getTime()) / 86_400_000)).toBe(30);
    // The list never shows the token again.
    const list = await marketer.get('/v1/assistant-tokens').expect(200);
    expect(JSON.stringify(list.body)).not.toContain(made.token);
    expect(list.body.can.manage).toBe(false);
    // Checks: the name, the scope, the expiry; Viewers cannot make tokens.
    await marketer.post('/v1/assistant-tokens').send({ name: '', scope: 'admin', days: 365 }).expect(400);
    await viewer.post('/v1/assistant-tokens').send({ name: 'x' }).expect(403);
    // The audit log has the token made, never the token.
    const entry = await asAdmin(async (client) => (await client.query(`SELECT after FROM audit.entries WHERE record_type = 'assistant_token' AND record_id = $1 AND action = 'create'`, [made.item.id])).rows[0]);
    expect(JSON.stringify(entry.after)).not.toContain(made.token);
  });

  it('speaks MCP: initialize, notifications, ping, tools/list (only what the person and the scope allow), errors', async () => {
    const read = await makeToken(marketer, { name: `read ${tag}`, scope: 'read' });
    const init = await rpc(read.token, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } }).expect(200);
    expect(init.body.result).toMatchObject({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'whin-mkt' } });
    // A notification has no answer.
    await request(app.getHttpServer()).post('/v1/mcp').set('Authorization', `Bearer ${read.token}`).send({ jsonrpc: '2.0', method: 'notifications/initialized' }).expect(202);
    expect((await rpc(read.token, 'ping').expect(200)).body.result).toEqual({});
    expect((await rpc(read.token, 'nothing/here').expect(200)).body.error.code).toBe(-32601);
    // A batch is refused (one message per request).
    const batch = await request(app.getHttpServer()).post('/v1/mcp').set('Authorization', `Bearer ${read.token}`).send([{ jsonrpc: '2.0', id: 1, method: 'ping' }]).expect(200);
    expect(batch.body.error.code).toBe(-32600);

    const names = (await rpc(read.token, 'tools/list').expect(200)).body.result.tools.map((tool: { name: string }) => tool.name);
    expect(names).toEqual(expect.arrayContaining(['contacts_search', 'contacts_count', 'segments_list', 'segments_preview', 'campaigns_list', 'analytics_weeklyFigures']));
    // A read-only token never lists a tool that changes anything.
    expect(names).not.toContain('segments_create');
    expect(names).not.toContain('campaigns_draft');
    for (const name of names) expect(name).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);

    const write = await makeToken(marketer, { name: `write ${tag}`, scope: 'write' });
    const writeNames = (await rpc(write.token, 'tools/list').expect(200)).body.result.tools.map((tool: { name: string }) => tool.name);
    expect(writeNames).toEqual(expect.arrayContaining(['segments_create', 'campaigns_draft']));
    // Never the in-app copilot's or other agents' tools.
    expect(writeNames).not.toContain('app_navigate');
    expect(writeNames).not.toContain('ads_setBudget');
  });

  it('no token, a wrong one, a revoked or expired one: 401; another site’s browser page: 403', async () => {
    await request(app.getHttpServer()).post('/v1/mcp').send({ jsonrpc: '2.0', id: 1, method: 'ping' }).expect(401);
    const wrong = await rpc(`whmkt_${'A'.repeat(43)}`, 'ping').expect(401);
    expect(wrong.headers['www-authenticate']).toContain('Bearer');
    expect(wrong.body.error.code).toBe('assistant_token_invalid');
    // A signed-in browser session is not a key here.
    await owner.post('/v1/mcp').send({ jsonrpc: '2.0', id: 1, method: 'ping' }).expect(401);

    const made = await makeToken(marketer, { name: `revoke ${tag}`, scope: 'read' });
    await rpc(made.token, 'ping').expect(200);
    const revoked = await marketer.delete(`/v1/assistant-tokens/${made.item.id}`).expect(200);
    expect(revoked.body.status).toBe('revoked');
    await rpc(made.token, 'ping').expect(401);
    await marketer.delete(`/v1/assistant-tokens/${made.item.id}`).expect(409);

    const expiring = await makeToken(marketer, { name: `expired ${tag}`, scope: 'read' });
    await asAdmin((client) => client.query(`UPDATE identity.assistant_tokens SET created_at = now() - interval '2 days', expires_at = now() - interval '1 second' WHERE id = $1`, [expiring.item.id]));
    await rpc(expiring.token, 'ping').expect(401);

    const ok = await makeToken(marketer, { name: `origin ${tag}`, scope: 'read' });
    await request(app.getHttpServer()).post('/v1/mcp').set('Origin', 'https://evil.example').set('Authorization', `Bearer ${ok.token}`).send({ jsonrpc: '2.0', id: 1, method: 'ping' }).expect(403);
    await request(app.getHttpServer()).post('/v1/mcp').set('Origin', ORIGIN).set('Authorization', `Bearer ${ok.token}`).send({ jsonrpc: '2.0', id: 1, method: 'ping' }).expect(200);
  });

  it('reads with the person’s own permissions; tool calls are audited "via assistant" and in the run log', async () => {
    const made = await makeToken(marketer, { name: `reads ${tag}`, scope: 'read' });
    const count = await call(made.token, 'contacts_count', { country: 'IN', marketableFor: ['email'] });
    expect(count.isError, JSON.stringify(count.structuredContent)).toBe(false);
    expect(count.structuredContent.outcome).toBe('executed');
    expect(count.structuredContent.result).toMatchObject({ total: expect.any(Number), marketable: expect.any(Number) });
    const segments = await call(made.token, 'segments_list');
    expect(segments.structuredContent.outcome).toBe('executed');
    const campaigns = await call(made.token, 'campaigns_list', { status: 'draft' });
    expect(campaigns.structuredContent.result).toMatchObject({ items: expect.any(Array) });
    // A wrong input is refused with the problems, for the assistant to correct itself.
    const wrong = await call(made.token, 'contacts_search', { query: 'a', limit: 500 });
    expect(wrong.isError).toBe(true);
    expect(wrong.structuredContent.code).toBe('tool_input_invalid');

    const audit = await asAdmin(async (client) =>
      (await client.query(`SELECT action, actor_type, actor_name, agent_name, record_label FROM audit.entries WHERE tenant_id = $1 AND agent_name = 'Assistant (via MCP)' AND occurred_at > now() - interval '5 minutes' ORDER BY occurred_at`, [LOTUS_ID])).rows,
    );
    expect(audit.filter((row) => row.action === 'run_tool').map((row) => row.record_label)).toEqual(expect.arrayContaining(['contacts.count', 'segments.list', 'campaigns.list']));
    expect(audit.some((row) => row.action === 'refuse' && row.record_label === 'contacts.search')).toBe(true);
    expect(audit.every((row) => row.actor_type === 'agent')).toBe(true);
    // The run log: one run per call, for the person.
    const runs = await marketer.get('/v1/ai/runs').expect(200);
    expect(runs.body.items.some((run: { agent: string }) => run.agent === 'assistant')).toBe(true);
    // Calls are counted on the token.
    const listed = await marketer.get('/v1/assistant-tokens').expect(200);
    const mine = listed.body.items.find((item: { id: string }) => item.id === made.item.id);
    expect(mine.calls).toBeGreaterThanOrEqual(4);
    expect(mine.lastUsedAt).not.toBeNull();
  });

  it('the scope and the role hold: a read token cannot write; a tool outside the person’s role is refused', async () => {
    const read = await makeToken(marketer, { name: `scope ${tag}`, scope: 'read' });
    const refused = await call(read.token, 'segments_create', { name: `Scope ${tag}`, rules: { version: 1, root: { op: 'and', rules: [{ type: 'field', field: 'country', operator: 'equals', value: 'IN' }] } } });
    expect(refused).toMatchObject({ isError: true, structuredContent: { outcome: 'refused', code: 'tool_not_allowed' } });
    expect(await asAdmin(async (client) => (await client.query(`SELECT count(*)::int AS n FROM segments.segments WHERE name = $1`, [`Scope ${tag}`])).rows[0].n)).toBe(0);
    // An Agency member's contacts stay within their brands (the same services as the screens).
    const agencyToken = await makeToken(agency, { name: `agency ${tag}`, scope: 'read' });
    const agencyFound = await call(agencyToken.token, 'contacts_count', {});
    const ownerToken = await makeToken(owner, { name: `owner ${tag}`, scope: 'read' });
    const ownerFound = await call(ownerToken.token, 'contacts_count', {});
    expect((agencyFound.structuredContent.result as { total: number }).total).toBeLessThan((ownerFound.structuredContent.result as { total: number }).total);
    // A changed role takes effect at once. CW-1: a marketer made a Viewer (no assistants:use) loses the token's access.
    const person = await asAdmin(async (client) => (await client.query(`SELECT user_id FROM identity.assistant_tokens WHERE id = $1`, [read.item.id])).rows[0].user_id);
    const callsBefore = await asAdmin(async (client) => (await client.query(`SELECT calls FROM identity.assistant_tokens WHERE id = $1`, [read.item.id])).rows[0].calls as number);
    await asAdmin((client) => client.query(`UPDATE identity.memberships SET role = 'viewer' WHERE user_id = $1 AND tenant_id = $2`, [person, LOTUS_ID]));
    try {
      await rpc(read.token, 'tools/call', { name: 'contacts_search', arguments: { query: 'a' } }).expect(401);
      await rpc(read.token, 'tools/list').expect(401);
      expect(await asAdmin(async (client) => (await client.query(`SELECT calls FROM identity.assistant_tokens WHERE id = $1`, [read.item.id])).rows[0].calls)).toBe(callsBefore);
    } finally {
      await asAdmin((client) => client.query(`UPDATE identity.memberships SET role = 'marketer' WHERE user_id = $1 AND tenant_id = $2`, [person, LOTUS_ID]));
    }
    // Back to Marketer: the token works again (it was never revoked).
    expect((await call(read.token, 'contacts_search', { query: 'a' })).structuredContent.outcome).toBe('executed');
  });

  it('a segment score rule is refused to every assistant, whoever the person is (WD-222)', async () => {
    const scoreRule = { version: 1, root: { op: 'and', rules: [{ type: 'score', model: 'churn', band: ['high'] }] } };
    // The Owner has scores:view, the assistant (AI agent role) does not: refused all the same.
    const ownerRead = await makeToken(owner, { name: `owner score ${tag}`, scope: 'read' });
    expect(await call(ownerRead.token, 'segments_preview', { rules: scoreRule })).toMatchObject({ isError: true, structuredContent: { outcome: 'refused', code: 'tool_forbidden' } });
    const agencyRead = await makeToken(agency, { name: `agency score ${tag}`, scope: 'read' });
    const agencyRefused = await call(agencyRead.token, 'segments_preview', { rules: scoreRule });
    expect(agencyRefused).toMatchObject({ isError: true, structuredContent: { outcome: 'refused', code: 'tool_forbidden' } });
    expect(JSON.stringify(agencyRefused)).not.toContain('sample');
    // Through "member of" a segment built on scores: refused when it runs.
    const scoreSegment = await asAdmin(async (client) => {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [LOTUS_ID]);
      const { rows } = await client.query<{ id: string }>(`INSERT INTO segments.segments (kind, name, rules, marketable_for) VALUES ('segment', $1, $2, '{email}') RETURNING id`, [`Score MCP ${tag}`, JSON.stringify(scoreRule)]);
      await client.query('COMMIT');
      return rows[0]!.id;
    });
    const viaMember = await call(ownerRead.token, 'segments_preview', { rules: { version: 1, root: { op: 'and', rules: [{ type: 'member', of: scoreSegment, member: true }] } } });
    expect(viaMember).toMatchObject({ isError: true, structuredContent: { outcome: 'refused', code: 'tool_forbidden' } });
    // A write token on "Act within limits": no segment is made, and nothing waits in the Inbox.
    await owner.patch('/v1/ai/agents/assistant').send({ autonomy: 'limits' }).expect(200);
    try {
      const ownerWrite = await makeToken(owner, { name: `owner write score ${tag}`, scope: 'write' });
      const created = await call(ownerWrite.token, 'segments_create', { name: `Score via MCP ${tag}`, rules: scoreRule });
      expect(created).toMatchObject({ isError: true, structuredContent: { outcome: 'refused', code: 'tool_forbidden' } });
      expect(created.structuredContent.inboxRequestId).toBeUndefined();
      expect(await asAdmin(async (client) => (await client.query(`SELECT count(*)::int AS n FROM segments.segments WHERE name = $1`, [`Score via MCP ${tag}`])).rows[0].n)).toBe(0);
      // Other rules still work for the same token.
      const plain = await call(ownerWrite.token, 'segments_create', { name: `Plain via MCP ${tag}`, rules: { version: 1, root: { op: 'and', rules: [{ type: 'field', field: 'country', operator: 'in', value: ['IN'] }] } } });
      expect(plain.structuredContent.outcome).toBe('executed');
    } finally {
      await asAdmin((client) => client.query(`DELETE FROM ai.agent_settings WHERE agent = 'assistant'`));
    }
  });

  it('changes wait in the Inbox ("Act with approval"); approving runs them; "Suggest only" and switched off change nothing', async () => {
    const write = await makeToken(manager, { name: `write ${tag}`, scope: 'write' });
    const name = `Assistant draft ${tag}`;
    const asked = await call(write.token, 'campaigns_draft', { name, objective: 'sales', channels: ['email'], message: 'Diwali offer' });
    expect(asked.structuredContent.outcome).toBe('approval_requested');
    expect(asked.structuredContent.inboxRequestId).toEqual(expect.any(String));
    const countDrafts = () => asAdmin(async (client) => (await client.query(`SELECT count(*)::int AS n FROM campaigns.campaigns WHERE name = $1`, [name])).rows[0].n as number);
    expect(await countDrafts()).toBe(0);
    // The request is the agent's, for the person.
    const inbox = await owner.get(`/v1/inbox/${asked.structuredContent.inboxRequestId}`).expect(200);
    expect(JSON.stringify(inbox.body)).toContain('Assistant (via MCP)');
    await owner.post(`/v1/inbox/${asked.structuredContent.inboxRequestId}/approve`).send({}).expect(200);
    const draft = await asAdmin(async (client) => (await client.query(`SELECT status FROM campaigns.campaigns WHERE name = $1`, [name])).rows[0]);
    expect(draft.status).toBe('draft');

    // "Suggest only": nothing is changed.
    await owner.patch('/v1/ai/agents/assistant').send({ autonomy: 'suggest' }).expect(200);
    const suggested = await call(write.token, 'campaigns_draft', { name: `Suggested ${tag}`, objective: 'sales' });
    expect(suggested.structuredContent.outcome).toBe('suggested');
    // "Act within limits": a draft is made at once (a draft never sends, spends or publishes).
    await owner.patch('/v1/ai/agents/assistant').send({ autonomy: 'limits' }).expect(200);
    const direct = await call(write.token, 'campaigns_draft', { name: `Direct ${tag}`, objective: 'leads' });
    expect(direct.structuredContent.outcome).toBe('executed');
    // Switched off by an Owner: every call is refused.
    await owner.patch('/v1/ai/agents/assistant').send({ enabled: false }).expect(200);
    const off = await call(write.token, 'campaigns_list');
    expect(off).toMatchObject({ isError: true, structuredContent: { outcome: 'refused', code: 'agent_off' } });
    await asAdmin((client) => client.query(`DELETE FROM ai.agent_settings WHERE agent = 'assistant'`));
  });

  it('a tool that sends or spends never acts directly for an assistant, even on "Act within limits"', async () => {
    const registry = app.get(ToolRegistry);
    let ran = 0;
    registry.register<{ count: number }>({
      name: 'test.sendNow',
      description: 'Test only: would send.',
      agentScope: ['assistant'],
      permission: 'sends:send',
      kind: 'write',
      inputSchema: { type: 'object', properties: { count: { type: 'integer', minimum: 1, maximum: 100 } }, required: ['count'], additionalProperties: false },
      limits: { sends: 100 },
      usage: (input) => ({ sends: input.count }),
      handler: async () => {
        ran += 1;
        return { sent: true };
      },
    });
    try {
      await owner.patch('/v1/ai/agents/assistant').send({ autonomy: 'limits', dailySends: 1000 }).expect(200);
      const write = await makeToken(manager, { name: `send ${tag}`, scope: 'write' });
      const asked = await call(write.token, 'test_sendNow', { count: 5 });
      expect(asked.structuredContent.outcome).toBe('approval_requested');
      expect(ran).toBe(0);
    } finally {
      registry.unregister('test.sendNow');
      await asAdmin((client) => client.query(`DELETE FROM ai.agent_settings WHERE agent = 'assistant'`));
    }
  });

  it('tenant isolation: a token only ever sees its own company; an Owner sees and revokes everyone’s tokens', async () => {
    const lotus = await makeToken(marketer, { name: `iso ${tag}`, scope: 'read' });
    const desertToken = await makeToken(desert, { name: `desert ${tag}`, scope: 'read' });
    const lotusCampaigns = (await call(lotus.token, 'campaigns_list')).structuredContent.result as { items: { id: string }[] };
    const desertCampaigns = (await call(desertToken.token, 'campaigns_list')).structuredContent.result as { items: { id: string }[] };
    const lotusIds = new Set(lotusCampaigns.items.map((item) => item.id));
    expect(desertCampaigns.items.some((item) => lotusIds.has(item.id))).toBe(false);
    // The Desert Bloom owner cannot see or revoke a Lotus token.
    const desertList = await desert.get('/v1/assistant-tokens').expect(200);
    expect(desertList.body.items.some((item: { id: string }) => item.id === lotus.item.id)).toBe(false);
    await desert.delete(`/v1/assistant-tokens/${lotus.item.id}`).expect(404);
    // Another Lotus member cannot revoke it; the Lotus Owner sees and revokes it.
    await manager.delete(`/v1/assistant-tokens/${lotus.item.id}`).expect(404);
    const ownerList = await owner.get('/v1/assistant-tokens').expect(200);
    expect(ownerList.body.can.manage).toBe(true);
    expect(ownerList.body.items.some((item: { id: string }) => item.id === lotus.item.id)).toBe(true);
    await owner.delete(`/v1/assistant-tokens/${lotus.item.id}`).expect(200);
    await rpc(lotus.token, 'ping').expect(401);
  });

  it('at most 5 active tokens per person, and calls are rate limited per token', async () => {
    await asAdmin((client) => client.query(`DELETE FROM identity.assistant_tokens`));
    for (let i = 0; i < 5; i += 1) await makeToken(owner, { name: `cap ${i}`, scope: 'read' });
    const over = await owner.post('/v1/assistant-tokens').send({ name: 'one more' }).expect(409);
    expect(over.body.error.code).toBe('assistant_token_limit');

    const token = (await asAdmin(async (client) => (await client.query(`SELECT id FROM identity.assistant_tokens LIMIT 1`)).rows[0].id)) as string;
    // Fill this token's window, then one more call is refused.
    await asAdmin((client) => client.query(`INSERT INTO identity.rate_limits (key, count, last_request) VALUES ($1, $2, $3) ON CONFLICT (key) DO UPDATE SET count = $2, last_request = $3`, [`v1:mcp:${token}`, MCP_LIMITS.perToken, Date.now()]));
    const plain = `whmkt_${'B'.repeat(43)}`;
    await asAdmin((client) => client.query(`UPDATE identity.assistant_tokens SET token_hash = $2 WHERE id = $1`, [token, hashAssistantToken(plain)]));
    await rpc(plain, 'ping').expect(429);
  });
});
